package com.meetpdf.collab

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioManager
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Cameraswitch
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.FileOpen
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.PhoneInTalk
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.VideocamOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.VideoTrack
import java.util.UUID
import kotlin.math.roundToInt

private const val PREFS_APP = "meet_pdf_prefs"
private const val KEY_REMOTE_URL = "remote_server_url"
private const val KEY_RECENT_ROOMS = "recent_rooms"

private enum class AppScreen {
    SIGN_IN,
    HOME,
    SERVER_SETTINGS,
    PRE_JOIN,
    WAITING,
    DENIED,
    IN_CALL,
    LEFT_CALL
}

class MainActivity : ComponentActivity() {

    private var localServer: LocalMeetServer? = null
    private var localPort: Int = 0
    private lateinit var apiClient: MeetApiClient
    private lateinit var rtcManager: NativeWebRtcManager

    private var onPdfPickedCallback: ((String, ByteArray) -> Unit)? = null
    private var onScreenSharePermissionCallback: ((Intent?) -> Unit)? = null

    private var speechRecognizer: SpeechRecognizer? = null
    private var speechListening = false
    private var onSpeechLineCallback: ((String) -> Unit)? = null
    private var authDeepLinkTick by mutableIntStateOf(0)
    private var deepLinkAuthError by mutableStateOf<String?>(null)
    private var permissionTick by mutableIntStateOf(0)

    private val pdfPickerLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        val cb = onPdfPickedCallback
        onPdfPickedCallback = null
        if (uri != null && cb != null) {
            try {
                val fileName = resolveFileName(uri)
                val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() }
                if (bytes != null) cb(fileName, bytes)
            } catch (e: Exception) {
                Toast.makeText(this, "Could not read PDF: ${e.message}", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private val screenCaptureLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { res ->
        val cb = onScreenSharePermissionCallback
        onScreenSharePermissionCallback = null
        if (res.resultCode == Activity.RESULT_OK && res.data != null) {
            ContextCompat.startForegroundService(this, Intent(this, ScreenCaptureService::class.java))
            cb?.invoke(res.data)
        } else {
            cb?.invoke(null)
        }
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        permissionTick++
    }

    private fun handleAuthDeepLink(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme == "meetpdf" && data.host == "auth") {
            val token = data.getQueryParameter("token")
            val err = data.getQueryParameter("error")
            if (!token.isNullOrBlank()) {
                apiClient.setAuthCookie(token)
                deepLinkAuthError = null
                authDeepLinkTick++
            } else if (!err.isNullOrBlank()) {
                deepLinkAuthError = "Google sign-in failed: $err"
                authDeepLinkTick++
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleAuthDeepLink(intent)
    }

    private fun hasPerm(p: String): Boolean =
        ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

    private fun resolveFileName(uri: Uri): String {
        contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (idx >= 0 && cursor.moveToFirst()) {
                return cursor.getString(idx) ?: "document.pdf"
            }
        }
        return uri.lastPathSegment?.substringAfterLast('/') ?: "document.pdf"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        localServer = LocalMeetServer(applicationContext).also {
            localPort = it.start()
        }
        val builtInUrl = "http://localhost:$localPort"
        val prefs = getSharedPreferences(PREFS_APP, Context.MODE_PRIVATE)
        val savedRemote = prefs.getString(KEY_REMOTE_URL, "") ?: ""
        val initialBaseUrl = if (savedRemote.isNotBlank()) savedRemote else builtInUrl

        apiClient = MeetApiClient(applicationContext, initialBaseUrl)
        handleAuthDeepLink(intent)

        setContent {
            MaterialTheme(
                colorScheme = darkColorScheme(
                    primary = Color(0xFF1A73E8),
                    background = Color(0xFF131314),
                    surface = Color(0xFF202124)
                )
            ) {
                Surface(modifier = Modifier.fillMaxSize(), color = Color(0xFF131314)) {
                    MeetCollabRootApp(builtInUrl, initialBaseUrl, prefs)
                }
            }
        }
    }

    @Composable
    private fun MeetCollabRootApp(
        builtInUrl: String,
        initialServerUrl: String,
        prefs: android.content.SharedPreferences
    ) {
        val context = LocalContext.current
        val scope = rememberCoroutineScope()

        var serverUrl by remember { mutableStateOf(initialServerUrl) }
        val serverLabel = if (serverUrl == builtInUrl) "Built-in Phone Server" else serverUrl

        var currentScreen by remember { mutableStateOf(AppScreen.SIGN_IN) }
        var previousScreenBeforeSettings by remember { mutableStateOf(AppScreen.HOME) }
        var checkingAuth by remember { mutableStateOf(apiClient.hasAuthCookie()) }
        var authUser by remember { mutableStateOf<AuthUser?>(null) }
        var googleConfigured by remember { mutableStateOf(false) }
        var devLoginAllowed by remember { mutableStateOf(true) }
        var authError by remember { mutableStateOf<String?>(null) }
        var signingIn by remember { mutableStateOf(false) }
        var permissionsRequestedOnce by remember { mutableStateOf(false) }

        val recentRooms = remember {
            mutableStateListOf<String>().apply {
                val raw = prefs.getString(KEY_RECENT_ROOMS, "") ?: ""
                raw.split(",").filter { it.isNotBlank() }.forEach { add(it) }
            }
        }

        // Meeting state
        var activeRoomId by remember { mutableStateOf("") }
        var participantId by remember { mutableStateOf("user-" + UUID.randomUUID().toString().take(12)) }
        var sessionToken by remember { mutableStateOf("") }
        var isHost by remember { mutableStateOf(false) }
        var needsApproval by remember { mutableStateOf(false) }
        var requestToken by remember { mutableStateOf("") }
        var joinError by remember { mutableStateOf<String?>(null) }
        var joining by remember { mutableStateOf(false) }

        var audioEnabled by remember { mutableStateOf(true) }
        var videoEnabled by remember { mutableStateOf(true) }
        var isFrontCamera by remember { mutableStateOf(true) }
        var speakerOn by remember { mutableStateOf(true) }
        var screenSharing by remember { mutableStateOf(false) }
        var handRaised by remember { mutableStateOf(false) }
        var captionsEnabled by remember { mutableStateOf(false) }

        val peers = remember { mutableStateMapOf<String, ParticipantState>() }
        val remoteVideoTracks = remember { mutableStateMapOf<String, VideoTrack?>() }
        val remoteScreenTracks = remember { mutableStateMapOf<String, VideoTrack?>() }
        val pendingRequests = remember { mutableStateListOf<JoinRequest>() }
        val chatMessages = remember { mutableStateListOf<ChatMessage>() }
        var unreadChat by remember { mutableIntStateOf(0) }
        val reactions = remember { mutableStateListOf<ReactionBurst>() }
        val captions = remember { mutableStateListOf<CaptionLine>() }

        var activePdfDoc by remember { mutableStateOf<PdfDocumentMeta?>(null) }
        val pdfStrokes = remember { mutableStateListOf<PdfStroke>() }
        val liveStrokes = remember { mutableStateMapOf<String, PdfStroke>() }
        val remoteCursors = remember { mutableStateMapOf<String, RemoteCursor>() }
        var pdfMinimized by remember { mutableStateOf(false) }
        var isUploadingPdf by remember { mutableStateOf(false) }

        var sseCloser by remember { mutableStateOf<(() -> Unit)?>(null) }
        var showMoreSheet by remember { mutableStateOf(false) }
        var showChatSheet by remember { mutableStateOf(false) }
        var showPeopleSheet by remember { mutableStateOf(false) }
        var mediaTick by remember { mutableIntStateOf(0) }

        // Initialize WebRTC Manager once
        val rtc = remember {
            NativeWebRtcManager(
                context = applicationContext,
                onSendSignal = { _, sigJson ->
                    val tok = sessionToken
                    val rid = activeRoomId
                    val pid = participantId
                    if (tok.isNotBlank() && rid.isNotBlank()) {
                        scope.launch { apiClient.sendSync(rid, tok, pid, signal = sigJson) }
                    }
                },
                onLocalParticipantId = { participantId },
                onRemoteVideoTrack = { peerId, isScr, track ->
                    runOnUiThread {
                        if (isScr) {
                            if (track == null) remoteScreenTracks.remove(peerId)
                            else remoteScreenTracks[peerId] = track
                        } else {
                            if (track == null) remoteVideoTracks.remove(peerId)
                            else remoteVideoTracks[peerId] = track
                        }
                    }
                }
            ).also { rtcManager = it }
        }

        DisposableEffect(Unit) {
            onDispose {
                sseCloser?.invoke()
                rtc.releaseAll()
            }
        }

        // Check Auth on start, serverUrl change, or Google OAuth deep-link callback
        LaunchedEffect(serverUrl, authDeepLinkTick) {
            val hadCookie = apiClient.hasAuthCookie()
            if (hadCookie) checkingAuth = true
            apiClient.baseUrl = serverUrl
            try {
                val me = apiClient.fetchMe()
                googleConfigured = me.googleConfigured
                devLoginAllowed = me.devLoginAllowed
                authUser = me.user
                if (currentScreen != AppScreen.SERVER_SETTINGS) {
                    currentScreen = if (me.user != null) AppScreen.HOME else AppScreen.SIGN_IN
                }
            } catch (_: Exception) {
                authUser = null
                if (currentScreen != AppScreen.SERVER_SETTINGS) {
                    currentScreen = AppScreen.SIGN_IN
                }
            } finally {
                checkingAuth = false
            }
        }

        LaunchedEffect(deepLinkAuthError) {
            if (deepLinkAuthError != null) {
                authError = deepLinkAuthError
            }
        }

        // Manage Speaker / Communication audio routing
        LaunchedEffect(speakerOn, currentScreen) {
            try {
                val audioMgr = getSystemService(Context.AUDIO_SERVICE) as AudioManager
                audioMgr.mode = if (currentScreen == AppScreen.IN_CALL) {
                    AudioManager.MODE_IN_COMMUNICATION
                } else {
                    AudioManager.MODE_NORMAL
                }
                @Suppress("DEPRECATION")
                audioMgr.isSpeakerphoneOn = speakerOn
            } catch (_: Exception) {
            }
        }

        // Start local camera/mic when entering PRE_JOIN or after permissions change
        LaunchedEffect(currentScreen, permissionTick) {
            if (currentScreen == AppScreen.PRE_JOIN) {
                if (!permissionsRequestedOnce) {
                    permissionsRequestedOnce = true
                    val missing = mutableListOf<String>()
                    if (!hasPerm(Manifest.permission.CAMERA)) missing.add(Manifest.permission.CAMERA)
                    if (!hasPerm(Manifest.permission.RECORD_AUDIO)) missing.add(Manifest.permission.RECORD_AUDIO)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                        !hasPerm(Manifest.permission.POST_NOTIFICATIONS)
                    ) {
                        missing.add(Manifest.permission.POST_NOTIFICATIONS)
                    }
                    if (missing.isNotEmpty()) {
                        permissionLauncher.launch(missing.toTypedArray())
                    }
                }
                val camGranted = hasPerm(Manifest.permission.CAMERA)
                val micGranted = hasPerm(Manifest.permission.RECORD_AUDIO)
                withContext(Dispatchers.IO) {
                    rtc.startLocalMedia(audioEnabled && micGranted, videoEnabled && camGranted)
                }
                isFrontCamera = rtc.isFrontCamera
                mediaTick++
            }
        }

        // Poll waiting room when WAITING
        LaunchedEffect(currentScreen, requestToken) {
            if (currentScreen != AppScreen.WAITING || requestToken.isBlank()) return@LaunchedEffect
            while (currentScreen == AppScreen.WAITING) {
                delay(1500)
                val poll = apiClient.pollAdmission(activeRoomId, participantId, requestToken)
                if (poll is RoomEntryResult.Admitted) {
                    sessionToken = poll.sessionToken
                    isHost = poll.isHost
                    // Start SSE + enter call
                    break
                } else if (poll is RoomEntryResult.Denied) {
                    currentScreen = AppScreen.DENIED
                    break
                }
            }
        }

        // Prune stale remote cursors every 1s
        LaunchedEffect(remoteCursors.size) {
            if (remoteCursors.isEmpty()) return@LaunchedEffect
            while (remoteCursors.isNotEmpty()) {
                delay(1000)
                val cutoff = System.currentTimeMillis() - 4000L
                val expired = remoteCursors.entries.filter { it.value.updatedAt < cutoff }.map { it.key }
                expired.forEach { remoteCursors.remove(it) }
            }
        }

        // Captions speech loop
        LaunchedEffect(captionsEnabled, currentScreen) {
            if (currentScreen == AppScreen.IN_CALL && captionsEnabled) {
                onSpeechLineCallback = { text ->
                    val user = authUser
                    if (user != null) {
                        val line = CaptionLine(UUID.randomUUID().toString(), participantId, user.name, text, System.currentTimeMillis())
                        captions.add(line)
                        val msg = JSONObject()
                            .put("type", "caption")
                            .put(
                                "caption",
                                JSONObject()
                                    .put("id", line.id)
                                    .put("senderId", line.senderId)
                                    .put("senderName", line.senderName)
                                    .put("text", line.text)
                                    .put("timestamp", line.timestamp)
                            )
                        scope.launch { apiClient.sendSync(activeRoomId, sessionToken, participantId, broadcast = msg) }
                    }
                }
                startSpeechRecognition()
            } else {
                stopSpeechRecognition()
                onSpeechLineCallback = null
            }
        }

        fun recordRecentRoom(code: String) {
            recentRooms.remove(code)
            recentRooms.add(0, code)
            while (recentRooms.size > 6) recentRooms.removeAt(recentRooms.lastIndex)
            prefs.edit().putString(KEY_RECENT_ROOMS, recentRooms.joinToString(",")).apply()
        }

        fun copyInviteLink(roomId: String) {
            val link = "${serverUrl.trimEnd('/')}/room/$roomId"
            val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("Meeting Link", link))
            Toast.makeText(context, "Invite link copied: $link", Toast.LENGTH_SHORT).show()
        }

        fun handleIncomingBroadcastJson(msg: JSONObject) {
            when (msg.optString("type")) {
                "pdf-opened" -> {
                    val d = msg.optJSONObject("doc") ?: return
                    val parsed = MeetApiClient.parsePdfDoc(d)
                    if (activePdfDoc?.docId != parsed.docId) pdfStrokes.clear()
                    activePdfDoc = parsed
                    liveStrokes.clear()
                    pdfMinimized = false
                }
                "pdf-closed" -> {
                    activePdfDoc = null
                    pdfStrokes.clear()
                    liveStrokes.clear()
                    remoteCursors.clear()
                    pdfMinimized = false
                }
                "pdf-page" -> {
                    val docId = msg.optString("docId")
                    val page = msg.optInt("page", 1)
                    if (activePdfDoc?.docId == docId) {
                        activePdfDoc = activePdfDoc?.copy(currentPage = page)
                    }
                }
                "stroke-live" -> {
                    val s = msg.optJSONObject("stroke")?.let { MeetApiClient.parseStroke(it) } ?: return
                    liveStrokes[s.id] = s
                }
                "stroke-commit" -> {
                    val s = msg.optJSONObject("stroke")?.let { MeetApiClient.parseStroke(it) } ?: return
                    liveStrokes.remove(s.id)
                    if (activePdfDoc?.docId == s.docId && pdfStrokes.none { it.id == s.id }) {
                        pdfStrokes.add(s)
                    }
                }
                "stroke-remove" -> {
                    val ids = msg.optJSONArray("strokeIds") ?: return
                    val set = (0 until ids.length()).map { ids.optString(it) }.toSet()
                    pdfStrokes.removeAll { set.contains(it.id) }
                }
                "page-clear" -> {
                    val docId = msg.optString("docId")
                    val page = msg.optInt("page", -1)
                    if (activePdfDoc?.docId == docId) {
                        pdfStrokes.removeAll { it.page == page }
                    }
                }
                "chat" -> {
                    val m = msg.optJSONObject("message")?.let { MeetApiClient.parseChatMessage(it) } ?: return
                    if (chatMessages.none { it.id == m.id }) {
                        chatMessages.add(m)
                        if (!showChatSheet) unreadChat++
                    }
                }
                "reaction" -> {
                    val rObj = msg.optJSONObject("reaction") ?: return
                    val rb = ReactionBurst(
                        rObj.optString("id", UUID.randomUUID().toString()),
                        rObj.optString("senderId"),
                        rObj.optString("senderName", "Guest"),
                        rObj.optString("emoji", "👍"),
                        System.currentTimeMillis()
                    )
                    reactions.add(rb)
                    scope.launch {
                        delay(3000)
                        reactions.removeAll { it.id == rb.id }
                    }
                }
                "hand-raise" -> {
                    val pid = msg.optString("participantId")
                    val raised = msg.optBoolean("handRaised", false)
                    peers[pid]?.let { peers[pid] = it.copy(handRaised = raised) }
                }
                "caption" -> {
                    val cObj = msg.optJSONObject("caption") ?: return
                    val cl = CaptionLine(
                        cObj.optString("id", UUID.randomUUID().toString()),
                        cObj.optString("senderId"),
                        cObj.optString("senderName", "Guest"),
                        cObj.optString("text"),
                        System.currentTimeMillis()
                    )
                    captions.add(cl)
                    scope.launch {
                        delay(6000)
                        captions.removeAll { it.id == cl.id }
                    }
                }
                "cursor" -> {
                    val pid = msg.optString("participantId")
                    if (pid != participantId) {
                        remoteCursors[pid] = RemoteCursor(
                            pid,
                            msg.optString("participantName", "Guest"),
                            msg.optInt("page", 1),
                            msg.optDouble("x", 0.0).toFloat(),
                            msg.optDouble("y", 0.0).toFloat(),
                            msg.optString("color", "#ef4444"),
                            System.currentTimeMillis()
                        )
                    }
                }
            }
        }

        fun enterActiveRoom(roomId: String, pid: String, tok: String, hostFlag: Boolean) {
            sessionToken = tok
            isHost = hostFlag
            peers.clear()
            chatMessages.clear()
            pdfStrokes.clear()
            pendingRequests.clear()
            activePdfDoc = null
            unreadChat = 0
            recordRecentRoom(roomId)

            sseCloser?.invoke()
            sseCloser = apiClient.openSseStream(
                roomId = roomId,
                participantId = pid,
                sessionToken = tok,
                audio = audioEnabled,
                video = videoEnabled,
                onEvent = { eventJson ->
                    runOnUiThread {
                        when (eventJson.optString("kind")) {
                            "init" -> {
                                val snap = MeetApiClient.parseSnapshot(eventJson)
                                peers.clear()
                                for (p in snap.peers) {
                                    if (p.id != pid) {
                                        peers[p.id] = p
                                        if (pid < p.id) rtc.createOfferForPeer(p.id)
                                    }
                                }
                                activePdfDoc = snap.doc
                                pdfStrokes.clear()
                                pdfStrokes.addAll(snap.strokes)
                                chatMessages.clear()
                                chatMessages.addAll(snap.chat)
                                pendingRequests.clear()
                                pendingRequests.addAll(snap.pendingRequests)
                            }
                            "join-request" -> {
                                eventJson.optJSONObject("request")?.let {
                                    val req = MeetApiClient.parseJoinRequest(it)
                                    if (pendingRequests.none { r -> r.participantId == req.participantId }) {
                                        pendingRequests.add(req)
                                    }
                                }
                            }
                            "join-request-resolved" -> {
                                val target = eventJson.optString("participantId")
                                pendingRequests.removeAll { it.participantId == target }
                            }
                            "signal" -> {
                                val sig = eventJson.optJSONObject("payload") ?: return@runOnUiThread
                                when (sig.optString("type")) {
                                    "peer-joined" -> {
                                        val p = sig.optJSONObject("participant")?.let { MeetApiClient.parseParticipant(it) }
                                            ?: return@runOnUiThread
                                        if (p.id != pid) {
                                            peers[p.id] = p
                                            if (pid < p.id) rtc.createOfferForPeer(p.id)
                                        }
                                    }
                                    "peer-left" -> {
                                        val leftId = sig.optString("participantId")
                                        peers.remove(leftId)
                                        rtc.removePeer(leftId)
                                    }
                                    "peer-state" -> {
                                        val p = sig.optJSONObject("participant")?.let { MeetApiClient.parseParticipant(it) }
                                            ?: return@runOnUiThread
                                        if (p.id != pid) {
                                            peers[p.id] = p
                                            if (!p.screenSharing) remoteScreenTracks.remove(p.id)
                                        }
                                    }
                                    "rtc-offer" -> rtc.handleOffer(sig.optString("fromId"), sig.getJSONObject("sdp"))
                                    "rtc-answer" -> rtc.handleAnswer(sig.optString("fromId"), sig.getJSONObject("sdp"))
                                    "rtc-ice" -> rtc.handleIceCandidate(sig.optString("fromId"), sig.getJSONObject("candidate"))
                                }
                            }
                            "broadcast" -> {
                                eventJson.optJSONObject("payload")?.let { handleIncomingBroadcastJson(it) }
                            }
                        }
                    }
                },
                onDisconnected = {}
            )

            currentScreen = AppScreen.IN_CALL
            joining = false
        }

        // Handle waiting-room approval transition
        LaunchedEffect(sessionToken, currentScreen) {
            if (currentScreen == AppScreen.WAITING && sessionToken.isNotBlank()) {
                enterActiveRoom(activeRoomId, participantId, sessionToken, isHost)
            }
        }

        fun openRoomPreJoin(code: String) {
            activeRoomId = code
            joinError = null
            requestToken = ""
            sessionToken = ""
            currentScreen = AppScreen.PRE_JOIN
            scope.launch {
                val preview = apiClient.previewRoom(code)
                if (preview != null) {
                    isHost = preview.isHost
                    needsApproval = preview.needsApproval
                    if (preview.denied) currentScreen = AppScreen.DENIED
                }
            }
        }

        fun leaveMeeting() {
            sseCloser?.invoke()
            sseCloser = null
            rtc.closeConnectionsOnly()
            stopService(Intent(context, ScreenCaptureService::class.java))
            screenSharing = false
            peers.clear()
            remoteVideoTracks.clear()
            remoteScreenTracks.clear()
            pendingRequests.clear()
            showMoreSheet = false
            showChatSheet = false
            showPeopleSheet = false
            currentScreen = AppScreen.LEFT_CALL
        }

        fun sendBroadcastJson(obj: JSONObject) {
            handleIncomingBroadcastJson(obj)
            scope.launch {
                apiClient.sendSync(activeRoomId, sessionToken, participantId, broadcast = obj)
            }
        }

        fun syncLocalPeerState() {
            val user = authUser ?: return
            val pObj = JSONObject()
                .put("id", participantId)
                .put("name", user.name)
                .put("audioEnabled", audioEnabled)
                .put("videoEnabled", videoEnabled)
                .put("screenSharing", screenSharing)
                .put("handRaised", handRaised)
            val sig = JSONObject().put("type", "peer-state").put("participant", pObj)
            scope.launch {
                apiClient.sendSync(activeRoomId, sessionToken, participantId, signal = sig)
            }
        }

        fun pickAndUploadPdf() {
            onPdfPickedCallback = { fileName, bytes ->
                scope.launch {
                    isUploadingPdf = true
                    val res = apiClient.uploadPdf(activeRoomId, sessionToken, fileName, bytes)
                    res.onSuccess { (docId, cleanName) ->
                        // Count pages natively with PdfRenderer
                        val pageCount = withContext(Dispatchers.IO) {
                            try {
                                val f = java.io.File(context.cacheDir, "meet_pdfs/$docId.pdf").apply {
                                    parentFile?.mkdirs()
                                    writeBytes(bytes)
                                }
                                android.os.ParcelFileDescriptor.open(f, android.os.ParcelFileDescriptor.MODE_READ_ONLY).use { pfd ->
                                    android.graphics.pdf.PdfRenderer(pfd).use { r -> r.pageCount.coerceAtLeast(1) }
                                }
                            } catch (_: Exception) {
                                1
                            }
                        }
                        val user = authUser
                        val docObj = JSONObject()
                            .put("docId", docId)
                            .put("fileName", cleanName)
                            .put("pageCount", pageCount)
                            .put("currentPage", 1)
                            .put("uploadedById", participantId)
                            .put("uploadedByName", user?.name ?: "Host")
                            .put("uploadedAt", System.currentTimeMillis())
                        sendBroadcastJson(JSONObject().put("type", "pdf-opened").put("doc", docObj))
                    }.onFailure { err ->
                        Toast.makeText(context, err.message ?: "PDF upload failed", Toast.LENGTH_SHORT).show()
                    }
                    isUploadingPdf = false
                }
            }
            pdfPickerLauncher.launch(arrayOf("application/pdf"))
        }

        // System Back behavior
        BackHandler(enabled = currentScreen != AppScreen.HOME && currentScreen != AppScreen.SIGN_IN) {
            when (currentScreen) {
                AppScreen.SERVER_SETTINGS -> currentScreen = previousScreenBeforeSettings
                AppScreen.PRE_JOIN, AppScreen.WAITING, AppScreen.DENIED, AppScreen.LEFT_CALL -> {
                    currentScreen = AppScreen.HOME
                }
                AppScreen.IN_CALL -> leaveMeeting()
                else -> {}
            }
        }

        if (checkingAuth) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = Color(0xFF8AB4F8))
            }
            return
        }

        when (currentScreen) {
            AppScreen.SIGN_IN -> {
                NativeSignInScreen(
                    serverLabel = serverLabel,
                    googleConfigured = googleConfigured,
                    devLoginAllowed = devLoginAllowed,
                    authError = authError,
                    isSubmitting = signingIn,
                    onOpenServerSettings = {
                        previousScreenBeforeSettings = AppScreen.SIGN_IN
                        currentScreen = AppScreen.SERVER_SETTINGS
                    },
                    onGoogleSignIn = {
                        val oauthUrl = "${serverUrl.trimEnd('/')}/api/auth/google?mobile=1"
                        runCatching {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(oauthUrl)))
                        }.onFailure {
                            authError = "Could not open browser for Google Sign-In"
                        }
                    },
                    onSignIn = { name, email ->
                        signingIn = true
                        authError = null
                        scope.launch {
                            val res = apiClient.loginLocal(name, email)
                            res.onSuccess { u ->
                                authUser = u
                                currentScreen = AppScreen.HOME
                            }.onFailure { e ->
                                authError = e.message ?: "Sign in failed"
                            }
                            signingIn = false
                        }
                    }
                )
            }

            AppScreen.SERVER_SETTINGS -> {
                NativeServerSettingsScreen(
                    builtInUrl = builtInUrl,
                    currentUrl = serverUrl,
                    onUseBuiltIn = {
                        prefs.edit().remove(KEY_REMOTE_URL).apply()
                        serverUrl = builtInUrl
                        currentScreen = if (authUser != null) AppScreen.HOME else AppScreen.SIGN_IN
                    },
                    onConnectRemote = { url ->
                        prefs.edit().putString(KEY_REMOTE_URL, url).apply()
                        serverUrl = url
                        currentScreen = if (authUser != null) AppScreen.HOME else AppScreen.SIGN_IN
                    },
                    onBack = { currentScreen = previousScreenBeforeSettings }
                )
            }

            AppScreen.HOME -> {
                val user = authUser ?: return
                NativeMeetHomeScreen(
                    authUser = user,
                    recentRooms = recentRooms,
                    serverLabel = serverLabel,
                    onNewMeeting = { openRoomPreJoin(generateRoomCode()) },
                    onJoinRoom = { code -> openRoomPreJoin(code) },
                    onLogout = {
                        scope.launch {
                            apiClient.logout()
                            authUser = null
                            currentScreen = AppScreen.SIGN_IN
                        }
                    },
                    onOpenServerSettings = {
                        previousScreenBeforeSettings = AppScreen.HOME
                        currentScreen = AppScreen.SERVER_SETTINGS
                    }
                )
            }

            AppScreen.PRE_JOIN -> {
                val user = authUser ?: return
                val hasCamPerm = remember(permissionTick, mediaTick) { hasPerm(Manifest.permission.CAMERA) }
                val hasMicPerm = remember(permissionTick, mediaTick) { hasPerm(Manifest.permission.RECORD_AUDIO) }
                val effVideoEnabled = videoEnabled && hasCamPerm
                val effAudioEnabled = audioEnabled && hasMicPerm
                val previewParticipant = ParticipantState(
                    id = participantId,
                    name = user.name,
                    isHost = isHost,
                    isLocal = true,
                    audioEnabled = effAudioEnabled,
                    videoEnabled = effVideoEnabled
                )
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xFF131314))
                        .statusBarsPadding()
                        .padding(16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    // Pre-Join Top Bar (Back + Room Code + Switch Camera + Speaker)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            IconButton(
                                onClick = { currentScreen = AppScreen.HOME },
                                modifier = Modifier.semantics { contentDescription = "Back to home" }
                            ) {
                                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
                            }
                            Text(activeRoomId, color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.Medium)
                        }
                        Row {
                            IconButton(
                                onClick = { speakerOn = !speakerOn },
                                modifier = Modifier.semantics { contentDescription = if (speakerOn) "Speaker on" else "Earpiece audio" }
                            ) {
                                Icon(
                                    if (speakerOn) Icons.Default.VolumeUp else Icons.Default.PhoneInTalk,
                                    contentDescription = "Audio Output",
                                    tint = Color.White
                                )
                            }
                            IconButton(
                                onClick = { rtc.switchCamera { front -> isFrontCamera = front } },
                                modifier = Modifier.semantics { contentDescription = "Switch camera" }
                            ) {
                                Icon(Icons.Default.Cameraswitch, contentDescription = "Switch Camera", tint = Color.White)
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(12.dp))

                    // Camera Preview Card
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .weight(1f)
                    ) {
                        MeetVideoTile(
                            participant = previewParticipant,
                            videoTrack = if (mediaTick >= 0 && hasCamPerm) rtc.localVideoTrack else null,
                            eglContext = rtc.eglBase.eglBaseContext,
                            mirror = isFrontCamera,
                            modifier = Modifier.fillMaxSize()
                        )

                        if (!hasCamPerm || !hasMicPerm) {
                            Box(
                                modifier = Modifier
                                    .align(Alignment.TopCenter)
                                    .padding(12.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(Color(0xDD202124))
                                    .clickable {
                                        permissionLauncher.launch(
                                            arrayOf(
                                                Manifest.permission.CAMERA,
                                                Manifest.permission.RECORD_AUDIO
                                            )
                                        )
                                    }
                                    .padding(horizontal = 12.dp, vertical = 8.dp)
                            ) {
                                Text(
                                    text = "Camera/Mic permission denied — Tap here to allow",
                                    color = Color(0xFFF28B82),
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium
                                )
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(14.dp))

                    // Separate Cam & Mic toggle row (zero overlap with participant name badge)
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(18.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .size(50.dp)
                                .clip(CircleShape)
                                .background(if (effVideoEnabled) Color(0xFF3C4043) else Color(0xFFEA4335))
                                .semantics { contentDescription = if (effVideoEnabled) "Turn off camera" else "Turn on camera" }
                                .clickable {
                                    if (!hasCamPerm) {
                                        permissionLauncher.launch(arrayOf(Manifest.permission.CAMERA))
                                    } else {
                                        videoEnabled = !videoEnabled
                                        rtc.setVideoEnabled(videoEnabled)
                                    }
                                },
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                if (effVideoEnabled) Icons.Default.Videocam else Icons.Default.VideocamOff,
                                contentDescription = "Camera",
                                tint = Color.White
                            )
                        }
                        Box(
                            modifier = Modifier
                                .size(50.dp)
                                .clip(CircleShape)
                                .background(if (effAudioEnabled) Color(0xFF3C4043) else Color(0xFFEA4335))
                                .semantics { contentDescription = if (effAudioEnabled) "Turn off microphone" else "Turn on microphone" }
                                .clickable {
                                    if (!hasMicPerm) {
                                        permissionLauncher.launch(arrayOf(Manifest.permission.RECORD_AUDIO))
                                    } else {
                                        audioEnabled = !audioEnabled
                                        rtc.setAudioEnabled(audioEnabled)
                                    }
                                },
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                if (effAudioEnabled) Icons.Default.Mic else Icons.Default.MicOff,
                                contentDescription = "Mic",
                                tint = Color.White
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(16.dp))

                    Text(
                        text = if (needsApproval) "The meeting creator must admit you." else "You're joining as Host (${user.name}).",
                        color = Color(0xFF9AA0A6),
                        fontSize = 13.sp
                    )
                    if (joinError != null) {
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(joinError!!, color = Color(0xFFF28B82), fontSize = 12.sp)
                    }

                    Spacer(modifier = Modifier.height(14.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        OutlinedButton(
                            onClick = { copyInviteLink(activeRoomId) },
                            modifier = Modifier.weight(1f).height(50.dp),
                            shape = RoundedCornerShape(25.dp)
                        ) {
                            Icon(Icons.Default.ContentCopy, contentDescription = null, tint = Color(0xFF8AB4F8), modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Share", color = Color(0xFF8AB4F8))
                        }
                        Button(
                            onClick = {
                                joining = true
                                joinError = null
                                scope.launch {
                                    var pid = participantId
                                    var res = apiClient.requestRoomEntry(activeRoomId, pid)
                                    if (res is RoomEntryResult.Conflict) {
                                        pid = "user-" + UUID.randomUUID().toString().take(12)
                                        participantId = pid
                                        res = apiClient.requestRoomEntry(activeRoomId, pid)
                                    }
                                    when (res) {
                                        is RoomEntryResult.Admitted -> {
                                            enterActiveRoom(activeRoomId, pid, res.sessionToken, res.isHost)
                                        }
                                        is RoomEntryResult.Pending -> {
                                            requestToken = res.requestToken
                                            joining = false
                                            currentScreen = AppScreen.WAITING
                                        }
                                        is RoomEntryResult.Denied -> {
                                            joining = false
                                            currentScreen = AppScreen.DENIED
                                        }
                                        is RoomEntryResult.Conflict -> {
                                            joining = false
                                            joinError = res.message
                                        }
                                        is RoomEntryResult.Error -> {
                                            joining = false
                                            joinError = res.message
                                        }
                                    }
                                }
                            },
                            enabled = !joining,
                            modifier = Modifier.weight(1.4f).height(50.dp),
                            shape = RoundedCornerShape(25.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = Color(0xFF1A73E8),
                                contentColor = Color.White
                            )
                        ) {
                            Text(
                                if (joining) "Connecting..." else if (needsApproval) "Ask to join" else "Join",
                                fontSize = 15.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = Color.White
                            )
                        }
                    }
                }
            }

            AppScreen.WAITING -> {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xFF131314))
                        .statusBarsPadding()
                        .padding(24.dp),
                    verticalArrangement = Arrangement.Center,
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Icon(Icons.Default.Schedule, contentDescription = null, tint = Color(0xFF8AB4F8), modifier = Modifier.size(48.dp))
                    Spacer(modifier = Modifier.height(16.dp))
                    Text("Asking to be let in...", color = Color.White, fontSize = 22.sp)
                    Spacer(modifier = Modifier.height(8.dp))
                    Text("You'll join $activeRoomId once the creator admits you.", color = Color(0xFF9AA0A6), fontSize = 13.sp)
                    Spacer(modifier = Modifier.height(24.dp))
                    OutlinedButton(
                        onClick = {
                            requestToken = ""
                            currentScreen = AppScreen.HOME
                        },
                        shape = RoundedCornerShape(24.dp)
                    ) {
                        Text("Cancel & Back", color = Color(0xFF8AB4F8))
                    }
                }
            }

            AppScreen.DENIED -> {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xFF131314))
                        .padding(24.dp),
                    verticalArrangement = Arrangement.Center,
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Icon(Icons.Default.Shield, contentDescription = null, tint = Color(0xFFF28B82), modifier = Modifier.size(48.dp))
                    Spacer(modifier = Modifier.height(16.dp))
                    Text("Entry denied", color = Color.White, fontSize = 22.sp)
                    Spacer(modifier = Modifier.height(8.dp))
                    Text("The meeting creator denied entry to this call.", color = Color(0xFF9AA0A6), fontSize = 13.sp)
                    Spacer(modifier = Modifier.height(24.dp))
                    Button(
                        onClick = { currentScreen = AppScreen.HOME },
                        shape = RoundedCornerShape(24.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = Color(0xFF1A73E8),
                            contentColor = Color.White
                        )
                    ) {
                        Text("Return to home screen", color = Color.White)
                    }
                }
            }

            AppScreen.LEFT_CALL -> {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xFF131314))
                        .padding(24.dp),
                    verticalArrangement = Arrangement.Center,
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text("You left the meeting", color = Color.White, fontSize = 24.sp)
                    Spacer(modifier = Modifier.height(22.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        OutlinedButton(
                            onClick = { openRoomPreJoin(activeRoomId) },
                            shape = RoundedCornerShape(24.dp)
                        ) {
                            Text("Rejoin", color = Color(0xFF8AB4F8))
                        }
                        Button(
                            onClick = { currentScreen = AppScreen.HOME },
                            shape = RoundedCornerShape(24.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = Color(0xFF1A73E8),
                                contentColor = Color.White
                            )
                        ) {
                            Text("Return to home screen", color = Color.White)
                        }
                    }
                }
            }

            AppScreen.IN_CALL -> {
                val user = authUser ?: return
                val localPart = ParticipantState(
                    id = participantId,
                    userId = user.sub,
                    name = user.name,
                    isHost = isHost,
                    isLocal = true,
                    audioEnabled = audioEnabled,
                    videoEnabled = videoEnabled,
                    screenSharing = screenSharing,
                    handRaised = handRaised
                )
                val remoteList = peers.values.toList()
                val allParticipants = listOf(localPart) + remoteList

                val activeScreenPair: Pair<ParticipantState, VideoTrack>? = remember(
                    screenSharing,
                    rtc.localScreenTrack,
                    remoteScreenTracks.toMap(),
                    peers.toMap()
                ) {
                    val localScr = rtc.localScreenTrack
                    if (screenSharing && localScr != null) {
                        localPart to localScr
                    } else {
                        remoteScreenTracks.entries.firstNotNullOfOrNull { (pid, tr) ->
                            val p = peers[pid]
                            if (p != null && tr != null) p to tr else null
                        }
                    }
                }

                var pipOffsetX by remember { mutableFloatStateOf(0f) }
                var pipOffsetY by remember { mutableFloatStateOf(0f) }

                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xFF131314))
                        .statusBarsPadding()
                ) {
                    // Top Google Meet Call Header
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .clip(RoundedCornerShape(16.dp))
                                .clickable { copyInviteLink(activeRoomId) }
                                .padding(horizontal = 8.dp, vertical = 4.dp)
                        ) {
                            Text(activeRoomId, color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                            Spacer(modifier = Modifier.width(6.dp))
                            Icon(Icons.Default.ContentCopy, contentDescription = "Copy", tint = Color(0xFF9AA0A6), modifier = Modifier.size(14.dp))
                        }

                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (isUploadingPdf) {
                                CircularProgressIndicator(color = Color(0xFF8AB4F8), modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                                Spacer(modifier = Modifier.width(8.dp))
                            }
                            IconButton(
                                onClick = { speakerOn = !speakerOn },
                                modifier = Modifier
                                    .size(36.dp)
                                    .semantics { contentDescription = if (speakerOn) "Speaker on" else "Earpiece audio" }
                            ) {
                                Icon(
                                    if (speakerOn) Icons.Default.VolumeUp else Icons.Default.PhoneInTalk,
                                    contentDescription = "Speaker",
                                    tint = Color.White,
                                    modifier = Modifier.size(20.dp)
                                )
                            }
                            IconButton(
                                onClick = { rtc.switchCamera { front -> isFrontCamera = front } },
                                modifier = Modifier
                                    .size(36.dp)
                                    .semantics { contentDescription = "Flip Camera" }
                            ) {
                                Icon(Icons.Default.Cameraswitch, contentDescription = "Flip Camera", tint = Color.White, modifier = Modifier.size(20.dp))
                            }
                        }
                    }

                    // Minimized PDF banner
                    if (activePdfDoc != null && pdfMinimized) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(Color(0xFF1E3A5F))
                                .padding(horizontal = 14.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                Icon(Icons.Default.FileOpen, contentDescription = null, tint = Color(0xFFA8C7FA), modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(activePdfDoc!!.fileName, color = Color.White, fontSize = 12.sp)
                            }
                            TextButton(onClick = { pdfMinimized = false }) {
                                Text("Open PDF", color = Color(0xFFA8C7FA), fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }

                    // Main Stage Area
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth()
                            .padding(horizontal = 10.dp)
                    ) {
                        val doc = activePdfDoc
                        if (doc != null && !pdfMinimized) {
                            NativePdfStage(
                                roomId = activeRoomId,
                                sessionToken = sessionToken,
                                apiClient = apiClient,
                                doc = doc,
                                strokes = pdfStrokes,
                                liveStrokes = liveStrokes,
                                remoteCursors = remoteCursors,
                                localUserId = participantId,
                                localUserName = user.name,
                                onPageChange = { p ->
                                    sendBroadcastJson(
                                        JSONObject()
                                            .put("type", "pdf-page")
                                            .put("docId", doc.docId)
                                            .put("page", p)
                                            .put("byId", participantId)
                                            .put("byName", user.name)
                                    )
                                },
                                onStrokeLive = { s ->
                                    val msg = JSONObject()
                                        .put("type", "stroke-live")
                                        .put("docId", doc.docId)
                                        .put("stroke", MeetApiClient.strokeToJson(s))
                                    scope.launch {
                                        apiClient.sendSync(activeRoomId, sessionToken, participantId, broadcast = msg)
                                    }
                                },
                                onStrokeCommit = { s ->
                                    sendBroadcastJson(
                                        JSONObject()
                                            .put("type", "stroke-commit")
                                            .put("docId", doc.docId)
                                            .put("stroke", MeetApiClient.strokeToJson(s))
                                    )
                                },
                                onStrokeRemove = { ids ->
                                    val arr = JSONArray(ids)
                                    sendBroadcastJson(
                                        JSONObject()
                                            .put("type", "stroke-remove")
                                            .put("docId", doc.docId)
                                            .put("strokeIds", arr)
                                    )
                                },
                                onPageClear = { p ->
                                    sendBroadcastJson(
                                        JSONObject()
                                            .put("type", "page-clear")
                                            .put("docId", doc.docId)
                                            .put("page", p)
                                            .put("byId", participantId)
                                            .put("byName", user.name)
                                    )
                                },
                                onPickNewPdf = { pickAndUploadPdf() },
                                onClosePdf = {
                                    sendBroadcastJson(
                                        JSONObject()
                                            .put("type", "pdf-closed")
                                            .put("byId", participantId)
                                            .put("byName", user.name)
                                    )
                                }
                            )
                        } else if (activeScreenPair != null) {
                            MeetVideoTile(
                                participant = activeScreenPair.first,
                                videoTrack = activeScreenPair.second,
                                eglContext = rtc.eglBase.eglBaseContext,
                                isScreenShare = true,
                                modifier = Modifier.fillMaxSize()
                            )
                        } else if (remoteList.isEmpty()) {
                            // Solo view: full-bleed self video like Google Meet Android
                            MeetVideoTile(
                                participant = localPart,
                                videoTrack = rtc.localVideoTrack,
                                eglContext = rtc.eglBase.eglBaseContext,
                                mirror = isFrontCamera,
                                modifier = Modifier.fillMaxSize()
                            )
                        } else {
                            // Multi-party grid of remote participants
                            LazyVerticalGrid(
                                columns = GridCells.Fixed(if (remoteList.size == 1) 1 else 2),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.fillMaxSize()
                            ) {
                                items(remoteList, key = { it.id }) { peer ->
                                    MeetVideoTile(
                                        participant = peer,
                                        videoTrack = remoteVideoTracks[peer.id],
                                        eglContext = rtc.eglBase.eglBaseContext,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .aspectRatio(if (remoteList.size == 1) 0.72f else 0.85f)
                                    )
                                }
                            }
                        }

                        // Draggable Picture-in-Picture (PiP) self-view whenever PDF/Screen/Remote is on stage
                        if ((doc != null && !pdfMinimized) || activeScreenPair != null || remoteList.isNotEmpty()) {
                            MeetVideoTile(
                                participant = localPart,
                                videoTrack = rtc.localVideoTrack,
                                eglContext = rtc.eglBase.eglBaseContext,
                                mirror = isFrontCamera,
                                compact = true,
                                modifier = Modifier
                                    .align(Alignment.BottomEnd)
                                    .padding(10.dp)
                                    .offset { IntOffset(pipOffsetX.roundToInt(), pipOffsetY.roundToInt()) }
                                    .size(width = 96.dp, height = 136.dp)
                                    .pointerInput(Unit) {
                                        detectDragGestures { change, dragAmount ->
                                            change.consume()
                                            pipOffsetX += dragAmount.x
                                            pipOffsetY += dragAmount.y
                                        }
                                    }
                            )
                        }

                        // Host Floating Admission Popup
                        if (isHost && pendingRequests.isNotEmpty()) {
                            val req = pendingRequests.first()
                            Column(
                                modifier = Modifier
                                    .align(Alignment.TopCenter)
                                    .fillMaxWidth()
                                    .padding(top = 6.dp)
                                    .clip(RoundedCornerShape(18.dp))
                                    .background(Color(0xFF28292C))
                                    .border(1.dp, Color(0xFF8AB4F8), RoundedCornerShape(18.dp))
                                    .padding(14.dp)
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Default.PersonAdd, contentDescription = null, tint = Color(0xFF8AB4F8), modifier = Modifier.size(18.dp))
                                    Spacer(modifier = Modifier.width(8.dp))
                                    Text("Someone wants to join", color = Color(0xFF8AB4F8), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                }
                                Spacer(modifier = Modifier.height(6.dp))
                                Text("${req.name} (${req.email})", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                                    TextButton(onClick = {
                                        pendingRequests.removeAll { it.participantId == req.participantId }
                                        scope.launch { apiClient.admitOrDeny(activeRoomId, sessionToken, req.participantId, "deny") }
                                    }) {
                                        Text("Deny", color = Color(0xFFF28B82))
                                    }
                                    Button(
                                        onClick = {
                                            pendingRequests.removeAll { it.participantId == req.participantId }
                                            scope.launch { apiClient.admitOrDeny(activeRoomId, sessionToken, req.participantId, "admit") }
                                        },
                                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF8AB4F8))
                                    ) {
                                        Text("Admit", color = Color(0xFF202124))
                                    }
                                }
                            }
                        }

                        // Floating Reactions
                        Column(
                            modifier = Modifier.align(Alignment.BottomStart).padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            reactions.forEach { r ->
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(20.dp))
                                        .background(Color(0xAA000000))
                                        .padding(horizontal = 10.dp, vertical = 4.dp)
                                ) {
                                    Text(r.emoji, fontSize = 22.sp)
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text(r.senderName, color = Color.White, fontSize = 11.sp)
                                }
                            }
                        }

                        // Live Captions Overlay
                        if (captionsEnabled && captions.isNotEmpty()) {
                            Column(
                                modifier = Modifier
                                    .align(Alignment.BottomCenter)
                                    .fillMaxWidth()
                                    .padding(bottom = 12.dp)
                                    .clip(RoundedCornerShape(14.dp))
                                    .background(Color(0xCC000000))
                                    .padding(10.dp)
                            ) {
                                captions.takeLast(2).forEach { c ->
                                    Text("${c.senderName}: ${c.text}", color = Color.White, fontSize = 12.sp)
                                }
                            }
                        }
                    }

                    // Google Meet Android Bottom Control Dock
                    NativeBottomMeetDock(
                        audioEnabled = audioEnabled,
                        videoEnabled = videoEnabled,
                        pdfActive = activePdfDoc != null,
                        pendingCount = if (isHost) pendingRequests.size else 0,
                        unreadChat = unreadChat,
                        onLeave = { leaveMeeting() },
                        onToggleVideo = {
                            videoEnabled = !videoEnabled
                            rtc.setVideoEnabled(videoEnabled)
                            syncLocalPeerState()
                        },
                        onToggleAudio = {
                            audioEnabled = !audioEnabled
                            rtc.setAudioEnabled(audioEnabled)
                            syncLocalPeerState()
                        },
                        onShareOrFocusPdf = {
                            if (activePdfDoc != null) {
                                pdfMinimized = !pdfMinimized
                            } else {
                                pickAndUploadPdf()
                            }
                        },
                        onOpenMore = { showMoreSheet = true }
                    )
                }

                if (showMoreSheet) {
                    MoreActionsBottomSheet(
                        screenSharing = screenSharing,
                        handRaised = handRaised,
                        captionsEnabled = captionsEnabled,
                        participantCount = allParticipants.size,
                        pendingCount = if (isHost) pendingRequests.size else 0,
                        unreadChat = unreadChat,
                        onDismiss = { showMoreSheet = false },
                        onToggleScreenShare = {
                            if (screenSharing) {
                                rtc.stopScreenShare()
                                stopService(Intent(context, ScreenCaptureService::class.java))
                                screenSharing = false
                                syncLocalPeerState()
                            } else {
                                val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                                onScreenSharePermissionCallback = { data ->
                                    if (data != null) {
                                        rtc.startScreenShare(
                                            data,
                                            onStarted = {
                                                runOnUiThread {
                                                    screenSharing = true
                                                    syncLocalPeerState()
                                                }
                                            },
                                            onStopped = {
                                                runOnUiThread {
                                                    stopService(Intent(context, ScreenCaptureService::class.java))
                                                    screenSharing = false
                                                    syncLocalPeerState()
                                                }
                                            }
                                        )
                                    }
                                }
                                screenCaptureLauncher.launch(mgr.createScreenCaptureIntent())
                            }
                        },
                        onPickPdf = { pickAndUploadPdf() },
                        onOpenChat = {
                            unreadChat = 0
                            showChatSheet = true
                        },
                        onOpenPeople = { showPeopleSheet = true },
                        onToggleHand = {
                            handRaised = !handRaised
                            sendBroadcastJson(
                                JSONObject()
                                    .put("type", "hand-raise")
                                    .put("participantId", participantId)
                                    .put("handRaised", handRaised)
                            )
                            syncLocalPeerState()
                        },
                        onToggleCaptions = { captionsEnabled = !captionsEnabled },
                        onSendReaction = { emoji ->
                            val rObj = JSONObject()
                                .put("id", UUID.randomUUID().toString())
                                .put("senderId", participantId)
                                .put("senderName", user.name)
                                .put("emoji", emoji)
                                .put("timestamp", System.currentTimeMillis())
                            sendBroadcastJson(JSONObject().put("type", "reaction").put("reaction", rObj))
                        }
                    )
                }

                if (showChatSheet) {
                    ChatBottomSheet(
                        messages = chatMessages,
                        localUserId = participantId,
                        onSend = { text ->
                            val mObj = JSONObject()
                                .put("id", UUID.randomUUID().toString())
                                .put("senderId", participantId)
                                .put("senderName", user.name)
                                .put("text", text)
                                .put("timestamp", System.currentTimeMillis())
                            sendBroadcastJson(JSONObject().put("type", "chat").put("message", mObj))
                        },
                        onDismiss = { showChatSheet = false }
                    )
                }

                if (showPeopleSheet) {
                    PeopleBottomSheet(
                        participants = allParticipants,
                        localUserId = participantId,
                        isHost = isHost,
                        pendingRequests = pendingRequests,
                        onCopyInvite = { copyInviteLink(activeRoomId) },
                        onAdmitDeny = { pid, action ->
                            pendingRequests.removeAll { it.participantId == pid }
                            scope.launch { apiClient.admitOrDeny(activeRoomId, sessionToken, pid, action) }
                        },
                        onDismiss = { showPeopleSheet = false }
                    )
                }
            }
        }
    }

    @Composable
    private fun keyTrigger(tick: Int) {
        if (tick < 0) Text("")
    }

    private fun generateRoomCode(): String {
        val chars = "abcdefghijkmnpqrstuvwxyz23456789"
        fun seg(n: Int) = (1..n).map { chars.random() }.joinToString("")
        return "${seg(3)}-${seg(4)}-${seg(3)}"
    }

    private fun startSpeechRecognition() {
        runOnUiThread {
            if (!hasPerm(Manifest.permission.RECORD_AUDIO)) return@runOnUiThread
            if (!SpeechRecognizer.isRecognitionAvailable(this)) return@runOnUiThread
            speechListening = true
            if (speechRecognizer == null) {
                speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this)
                speechRecognizer?.setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) {}
                    override fun onBeginningOfSpeech() {}
                    override fun onRmsChanged(rmsdB: Float) {}
                    override fun onBufferReceived(buffer: ByteArray?) {}
                    override fun onEndOfSpeech() {}
                    override fun onError(error: Int) {
                        if (speechListening) cycleSpeech()
                    }
                    override fun onResults(results: Bundle?) {
                        val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            ?.firstOrNull()?.trim().orEmpty()
                        if (text.isNotEmpty()) onSpeechLineCallback?.invoke(text)
                        if (speechListening) cycleSpeech()
                    }
                    override fun onPartialResults(partialResults: Bundle?) {}
                    override fun onEvent(eventType: Int, params: Bundle?) {}
                })
            }
            cycleSpeech()
        }
    }

    private fun cycleSpeech() {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
        }
        try {
            speechRecognizer?.startListening(intent)
        } catch (_: Exception) {
        }
    }

    private fun stopSpeechRecognition() {
        runOnUiThread {
            speechListening = false
            try { speechRecognizer?.stopListening() } catch (_: Exception) {}
        }
    }

    override fun onDestroy() {
        speechListening = false
        try { speechRecognizer?.destroy() } catch (_: Exception) {}
        stopService(Intent(this, ScreenCaptureService::class.java))
        localServer?.stop()
        localServer = null
        super.onDestroy()
    }
}
