package com.meetpdf.collab

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

class LocalMeetServer(private val context: Context) {

    private var serverSocket: ServerSocket? = null
    private val executor = Executors.newCachedThreadPool()
    private val rng = SecureRandom()
    private val authSecret: ByteArray by lazy { loadOrCreateAuthSecret() }

    private fun loadOrCreateAuthSecret(): ByteArray {
        val stored = SecureCookieStore.getString(context, "local_server_hmac_secret")
        if (!stored.isNullOrBlank()) {
            try {
                val decoded = android.util.Base64.decode(stored, android.util.Base64.NO_WRAP)
                if (decoded.size == 32) return decoded
            } catch (_: Exception) {
            }
        }
        val fresh = ByteArray(32).also { rng.nextBytes(it) }
        SecureCookieStore.putString(
            context,
            "local_server_hmac_secret",
            android.util.Base64.encodeToString(fresh, android.util.Base64.NO_WRAP)
        )
        return fresh
    }

    private fun cleanupOldPdfs() {
        try {
            val cutoff = System.currentTimeMillis() - 24L * 60L * 60L * 1000L
            val files = pdfDir.listFiles()?.sortedByDescending { it.lastModified() } ?: return
            files.forEachIndexed { idx, file ->
                if (idx >= 20 || file.lastModified() < cutoff) {
                    runCatching { file.delete() }
                }
            }
        } catch (_: Exception) {
        }
    }

    @Volatile
    var port: Int = 0
        private set

    @Volatile
    private var running = false

    private val pdfDir: File by lazy {
        File(context.filesDir, "pdfs").apply { mkdirs() }
    }

    private data class AuthUser(
        val sub: String,
        val email: String,
        val name: String,
        val provider: String = "dev"
    ) {
        fun toJson(): JSONObject = JSONObject().apply {
            put("sub", sub)
            put("email", email)
            put("name", name)
            put("provider", provider)
        }
    }

    private data class SessionRecord(
        val roomId: String,
        val participantId: String,
        val userId: String,
        val userName: String
    )

    private data class PendingRequest(
        val participantId: String,
        val userId: String,
        val name: String,
        val email: String,
        val requestedAt: Long,
        val requestToken: String,
        @Volatile var status: String = "pending",
        @Volatile var sessionToken: String? = null
    ) {
        fun toPublicJson(): JSONObject = JSONObject().apply {
            put("participantId", participantId)
            put("userId", userId)
            put("name", name)
            put("email", email)
            put("requestedAt", requestedAt)
        }
    }

    private class SseClient(
        val participantId: String,
        val userId: String,
        val socket: Socket,
        private val out: OutputStream
    ) {
        @Synchronized
        fun send(eventJson: String): Boolean {
            return try {
                val frame = "data: $eventJson\n\n".toByteArray(StandardCharsets.UTF_8)
                out.write(frame)
                out.flush()
                true
            } catch (_: Exception) {
                false
            }
        }

        @Synchronized
        fun sendKeepalive(): Boolean {
            return try {
                out.write(": keepalive\n\n".toByteArray(StandardCharsets.UTF_8))
                out.flush()
                true
            } catch (_: Exception) {
                false
            }
        }
    }

    private class RoomData {
        var hostUserId: String? = null
        val admittedUsers = ConcurrentHashMap.newKeySet<String>()
        val deniedUsers = ConcurrentHashMap.newKeySet<String>()
        val pendingRequests = ConcurrentHashMap<String, PendingRequest>()
        val peers = ConcurrentHashMap<String, JSONObject>()
        val subscribers = ConcurrentHashMap<String, SseClient>()
        var activeDoc: JSONObject? = null
        val strokes = mutableListOf<JSONObject>()
        val chat = mutableListOf<JSONObject>()
        val docIds = ConcurrentHashMap.newKeySet<String>()
    }

    private val rooms = ConcurrentHashMap<String, RoomData>()
    private val sessions = ConcurrentHashMap<String, SessionRecord>()
    private val pdfOwners = ConcurrentHashMap<String, String>() // docId -> roomId

    fun start(): Int {
        if (running && port > 0) return port
        val ss = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        serverSocket = ss
        port = ss.localPort
        running = true
        executor.execute { cleanupOldPdfs() }

        executor.execute {
            while (running) {
                try {
                    val client = ss.accept()
                    executor.execute { handleClient(client) }
                } catch (_: Exception) {
                    if (!running) break
                }
            }
        }
        return port
    }

    fun stop() {
        running = false
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        serverSocket = null
        executor.shutdownNow()
    }

    private fun handleClient(socket: Socket) {
        var keepOpenForSse = false
        try {
            socket.soTimeout = 30_000
            val input = BufferedInputStream(socket.getInputStream())
            val out = socket.getOutputStream()

            val requestLine = readLine(input) ?: return
            val parts = requestLine.split(" ")
            if (parts.size < 2) return
            val method = parts[0].uppercase()
            val rawTarget = parts[1]

            val headers = mutableMapOf<String, String>()
            while (true) {
                val line = readLine(input) ?: break
                if (line.isEmpty()) break
                val idx = line.indexOf(':')
                if (idx > 0) {
                    headers[line.substring(0, idx).trim().lowercase()] =
                        line.substring(idx + 1).trim()
                }
            }

            val contentLength = headers["content-length"]?.toIntOrNull() ?: 0
            val bodyBytes = if (contentLength > 0 && contentLength <= 55 * 1024 * 1024) {
                readExactBytes(input, contentLength)
            } else {
                ByteArray(0)
            }

            val qIdx = rawTarget.indexOf('?')
            val path = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
            val queryStr = if (qIdx >= 0) rawTarget.substring(qIdx + 1) else ""
            val query = parseQuery(queryStr)

            if (path == "/api/rooms" || path.startsWith("/api/rooms/") && path.endsWith("/events")) {
                val roomId = path.removePrefix("/api/rooms/").removeSuffix("/events")
                if (method == "GET") {
                    keepOpenForSse = handleSseEvents(socket, out, roomId, query)
                    return
                }
            }

            routeRequest(method, path, query, headers, bodyBytes, out)
        } catch (_: Exception) {
            // Connection closed or malformed request
        } finally {
            if (!keepOpenForSse) {
                try {
                    socket.close()
                } catch (_: Exception) {
                }
            }
        }
    }

    private fun routeRequest(
        method: String,
        path: String,
        query: Map<String, String>,
        headers: Map<String, String>,
        bodyBytes: ByteArray,
        out: OutputStream
    ) {
        when {
            path == "/api/health" -> {
                sendJson(out, 200, JSONObject().put("ok", true).put("app", "meet-pdf-collab"))
            }
            path == "/api/auth/me" && method == "GET" -> {
                val user = getAuthUser(headers)
                sendJson(
                    out,
                    200,
                    JSONObject()
                        .put("user", user?.toJson() ?: JSONObject.NULL)
                        .put("googleConfigured", false)
                        .put("devLoginAllowed", true)
                )
            }
            path == "/api/auth/dev" && method == "POST" -> {
                val json = parseJson(bodyBytes)
                val cleanName = json?.optString("name", "")?.trim()?.take(64).orEmpty()
                    .ifBlank { "Phone User" }
                val rawEmail = json?.optString("email", "")?.trim()?.take(120).orEmpty()
                val email = if (rawEmail.contains("@")) {
                    rawEmail
                } else {
                    val slug = cleanName.lowercase().replace(Regex("[^a-z0-9]"), "").ifBlank { "user" }
                    "$slug@local.dev"
                }
                val sub = "dev:" + sha256Hex(email).take(16)
                val user = AuthUser(sub = sub, email = email, name = cleanName)
                val cookieVal = signAuthUser(user)
                sendJson(
                    out,
                    200,
                    JSONObject().put("user", user.toJson()),
                    extraHeaders = listOf(
                        "Set-Cookie: meet_auth=$cookieVal; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800"
                    )
                )
            }
            path == "/api/auth/logout" && method == "POST" -> {
                sendJson(
                    out,
                    200,
                    JSONObject().put("ok", true),
                    extraHeaders = listOf(
                        "Set-Cookie: meet_auth=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
                    )
                )
            }
            path == "/api/livekit/token" && method == "POST" -> {
                val json = parseJson(bodyBytes)
                val roomId = json?.optString("roomId", "")?.trim().orEmpty()
                val pid = json?.optString("participantId", "")?.trim().orEmpty()
                val tok = headers["x-meet-session"]?.trim() ?: json?.optString("sessionToken", "")?.trim()
                if (!isValidId(roomId) || !isValidId(pid) || verifySession(tok, roomId, pid) == null) {
                    sendJson(out, 401, JSONObject().put("error", "Unauthorized"))
                    return
                }
                sendJson(out, 200, JSONObject().put("mode", "local-p2p").put("configured", false))
            }
            path == "/api/pdf" && method == "POST" -> {
                handlePdfUpload(headers, bodyBytes, out)
            }
            path.startsWith("/api/pdf/") && method == "GET" -> {
                val docId = path.removePrefix("/api/pdf/").trim()
                handlePdfDownload(docId, headers, query, out)
            }
            path.startsWith("/api/rooms/") -> {
                handleRoomApi(method, path, query, headers, bodyBytes, out)
            }
            else -> {
                serveStaticAsset(path, out)
            }
        }
    }

    private fun handleRoomApi(
        method: String,
        path: String,
        query: Map<String, String>,
        headers: Map<String, String>,
        bodyBytes: ByteArray,
        out: OutputStream
    ) {
        val rest = path.removePrefix("/api/rooms/")
        val slash = rest.indexOf('/')
        if (slash <= 0) {
            sendJson(out, 404, JSONObject().put("error", "Not found"))
            return
        }
        val roomId = URLDecoder.decode(rest.substring(0, slash), "UTF-8")
        val action = rest.substring(slash)
        if (!isValidId(roomId)) {
            sendJson(out, 400, JSONObject().put("error", "Invalid roomId"))
            return
        }

        when (action) {
            "/session" -> {
                val user = getAuthUser(headers)
                if (user == null) {
                    sendJson(out, 401, JSONObject().put("error", "Authentication required"))
                    return
                }
                if (method == "GET") {
                    val pid = query["participantId"]?.trim()
                    val rtok = query["requestToken"]?.trim()
                    if (!pid.isNullOrEmpty() && !rtok.isNullOrEmpty()) {
                        val room = rooms[roomId]
                        val req = room?.pendingRequests?.get(pid)
                        if (req == null || !MessageDigest.isEqual(
                                req.requestToken.toByteArray(),
                                rtok.toByteArray()
                            )
                        ) {
                            sendJson(out, 404, JSONObject().put("error", "Not found"))
                            return
                        }
                        if (req.status == "admitted" && req.sessionToken != null) {
                            room.pendingRequests.remove(pid)
                            sendJson(
                                out,
                                200,
                                JSONObject()
                                    .put("status", "admitted")
                                    .put("sessionToken", req.sessionToken)
                                    .put("isHost", room.hostUserId == req.userId)
                            )
                        } else if (req.status == "denied") {
                            room.pendingRequests.remove(pid)
                            sendJson(out, 200, JSONObject().put("status", "denied"))
                        } else {
                            sendJson(out, 200, JSONObject().put("status", "pending"))
                        }
                        return
                    }

                    val room = rooms[roomId]
                    val isHost = room == null || room.hostUserId == null || room.hostUserId == user.sub
                    val denied = room?.deniedUsers?.contains(user.sub) == true
                    val needsApproval = !isHost && !denied && room?.admittedUsers?.contains(user.sub) != true
                    sendJson(
                        out,
                        200,
                        JSONObject()
                            .put("isHost", isHost)
                            .put("needsApproval", needsApproval)
                            .put("denied", denied)
                    )
                } else if (method == "POST") {
                    val json = parseJson(bodyBytes)
                    val pid = json?.optString("participantId", "")?.trim().orEmpty()
                    if (!isValidId(pid)) {
                        sendJson(out, 400, JSONObject().put("error", "Invalid participantId"))
                        return
                    }
                    val room = rooms.computeIfAbsent(roomId) { RoomData() }
                    if (room.subscribers.containsKey(pid)) {
                        sendJson(out, 409, JSONObject().put("error", "Participant already active"))
                        return
                    }
                    if (room.hostUserId == null) {
                        room.hostUserId = user.sub
                        room.admittedUsers.add(user.sub)
                    }
                    if (room.hostUserId == user.sub || room.admittedUsers.contains(user.sub)) {
                        val tok = issueSession(roomId, pid, user)
                        sendJson(
                            out,
                            200,
                            JSONObject()
                                .put("status", "admitted")
                                .put("sessionToken", tok)
                                .put("isHost", room.hostUserId == user.sub)
                        )
                    } else if (room.deniedUsers.contains(user.sub)) {
                        sendJson(out, 200, JSONObject().put("status", "denied"))
                    } else {
                        val reqTok = randomHex(24)
                        val req = PendingRequest(
                            participantId = pid,
                            userId = user.sub,
                            name = user.name,
                            email = user.email,
                            requestedAt = System.currentTimeMillis(),
                            requestToken = reqTok
                        )
                        room.pendingRequests[pid] = req
                        val evt = JSONObject()
                            .put("kind", "join-request")
                            .put("request", req.toPublicJson())
                            .toString()
                        notifyHost(room, evt)
                        sendJson(
                            out,
                            200,
                            JSONObject().put("status", "pending").put("requestToken", reqTok)
                        )
                    }
                }
            }
            "/admit" -> {
                val user = getAuthUser(headers)
                val sess = verifySession(headers["x-meet-session"], roomId)
                if (user == null || sess == null || sess.userId != user.sub) {
                    sendJson(out, 401, JSONObject().put("error", "Unauthorized"))
                    return
                }
                val room = rooms[roomId]
                if (room == null || room.hostUserId != user.sub) {
                    sendJson(out, 403, JSONObject().put("error", "Only host can admit"))
                    return
                }
                val json = parseJson(bodyBytes)
                val targetPid = json?.optString("participantId", "")?.trim().orEmpty()
                val act = json?.optString("action", "")?.trim().orEmpty()
                val req = room.pendingRequests[targetPid]
                if (req == null || (act != "admit" && act != "deny")) {
                    sendJson(out, 400, JSONObject().put("error", "Invalid request"))
                    return
                }
                if (act == "admit") {
                    room.admittedUsers.add(req.userId)
                    req.status = "admitted"
                    req.sessionToken = issueSession(
                        roomId,
                        targetPid,
                        AuthUser(req.userId, req.email, req.name)
                    )
                } else {
                    room.deniedUsers.add(req.userId)
                    req.status = "denied"
                }
                notifyHost(
                    room,
                    JSONObject()
                        .put("kind", "join-request-resolved")
                        .put("participantId", targetPid)
                        .toString()
                )
                sendJson(out, 200, JSONObject().put("ok", true))
            }
            "/sync" -> {
                val sess = verifySession(headers["x-meet-session"], roomId)
                if (sess == null) {
                    sendJson(out, 401, JSONObject().put("error", "Unauthorized"))
                    return
                }
                val room = rooms.computeIfAbsent(roomId) { RoomData() }
                if (method == "GET") {
                    sendJson(out, 200, buildSnapshotJson(room, sess.userId))
                    return
                }
                if (method == "POST") {
                    val json = parseJson(bodyBytes) ?: run {
                        sendJson(out, 400, JSONObject().put("error", "Invalid JSON"))
                        return
                    }
                    val senderId = json.optString("senderId", "").trim()
                    if (senderId != sess.participantId) {
                        sendJson(out, 401, JSONObject().put("error", "Unauthorized sender"))
                        return
                    }
                    val sig = json.optJSONObject("signal")
                    if (sig != null) {
                        handleSignal(room, senderId, sig)
                    }
                    val bc = json.optJSONObject("broadcast")
                    if (bc != null) {
                        val fanout = !json.has("fanout") || json.optBoolean("fanout", true)
                        handleBroadcast(roomId, room, senderId, bc, fanout)
                    }
                    sendJson(out, 200, JSONObject().put("ok", true))
                }
            }
            else -> sendJson(out, 404, JSONObject().put("error", "Not found"))
        }
    }

    private fun handleSseEvents(
        socket: Socket,
        out: OutputStream,
        rawRoomId: String,
        query: Map<String, String>
    ): Boolean {
        val roomId = URLDecoder.decode(rawRoomId, "UTF-8")
        val pid = query["participantId"]?.trim().orEmpty()
        val token = query["sessionToken"]?.trim().orEmpty()
        val sess = verifySession(token, roomId, pid)
        if (!isValidId(roomId) || !isValidId(pid) || sess == null) {
            sendText(out, 401, "Unauthorized")
            return false
        }

        val audio = query["audio"] != "false"
        val video = query["video"] != "false"

        val headers = (
            "HTTP/1.1 200 OK\r\n" +
                "Content-Type: text/event-stream; charset=utf-8\r\n" +
                "Cache-Control: no-cache, no-transform\r\n" +
                "Connection: keep-alive\r\n\r\n"
            ).toByteArray(StandardCharsets.UTF_8)
        out.write(headers)
        out.flush()

        val room = rooms.computeIfAbsent(roomId) { RoomData() }
        val participant = JSONObject().apply {
            put("id", pid)
            put("userId", sess.userId)
            put("name", sess.userName)
            put("isHost", room.hostUserId == sess.userId)
            put("audioEnabled", audio)
            put("videoEnabled", video)
            put("screenSharing", false)
            put("handRaised", false)
        }

        room.peers[pid] = participant
        val sseClient = SseClient(pid, sess.userId, socket, out)
        room.subscribers[pid] = sseClient

        val initObj = buildSnapshotJson(room, sess.userId).apply {
            put("kind", "init")
        }
        sseClient.send(initObj.toString())

        val joinedEvt = JSONObject().apply {
            put("kind", "signal")
            put(
                "payload",
                JSONObject().put("type", "peer-joined").put("participant", participant)
            )
        }.toString()
        broadcastToOthers(room, pid, joinedEvt)

        executor.execute {
            try {
                while (running && !socket.isClosed && room.subscribers[pid] === sseClient) {
                    Thread.sleep(15_000)
                    if (!sseClient.sendKeepalive()) break
                }
            } catch (_: Exception) {
            } finally {
                room.peers.remove(pid)
                room.subscribers.remove(pid)
                val leftEvt = JSONObject().apply {
                    put("kind", "signal")
                    put(
                        "payload",
                        JSONObject().put("type", "peer-left").put("participantId", pid)
                    )
                }.toString()
                broadcastToOthers(room, pid, leftEvt)
                try {
                    socket.close()
                } catch (_: Exception) {
                }
            }
        }
        return true
    }

    private fun handlePdfUpload(
        headers: Map<String, String>,
        bodyBytes: ByteArray,
        out: OutputStream
    ) {
        val roomId = headers["x-meet-room"]?.trim().orEmpty()
        val sess = verifySession(headers["x-meet-session"], roomId)
        if (!isValidId(roomId) || sess == null) {
            sendJson(out, 401, JSONObject().put("error", "Unauthorized"))
            return
        }

        val contentType = headers["content-type"].orEmpty()
        val boundaryMatch = Regex("boundary=([^;\\s]+)").find(contentType)
        val boundary = boundaryMatch?.groupValues?.get(1)?.trim('"')
        if (boundary.isNullOrEmpty()) {
            sendJson(out, 400, JSONObject().put("error", "Invalid multipart upload"))
            return
        }

        val extracted = extractMultipartFile(bodyBytes, boundary)
        if (extracted == null) {
            sendJson(out, 400, JSONObject().put("error", "Missing PDF file"))
            return
        }
        val (rawFileName, pdfBytes) = extracted
        if (pdfBytes.size < 4 || String(pdfBytes, 0, 4, StandardCharsets.US_ASCII) != "%PDF") {
            sendJson(out, 400, JSONObject().put("error", "Not a valid PDF file"))
            return
        }

        val docId = UUID.randomUUID().toString()
        File(pdfDir, "$docId.pdf").writeBytes(pdfBytes)
        val room = rooms.computeIfAbsent(roomId) { RoomData() }
        room.docIds.add(docId)
        pdfOwners[docId] = roomId

        val safeName = rawFileName.replace(Regex("[\\\\/\\r\\n<>:\"|?*]"), "_").ifBlank { "document.pdf" }
        sendJson(
            out,
            200,
            JSONObject()
                .put("docId", docId)
                .put("fileName", safeName)
                .put("size", pdfBytes.size)
        )
    }

    private fun handlePdfDownload(
        docId: String,
        headers: Map<String, String>,
        query: Map<String, String>,
        out: OutputStream
    ) {
        val roomId = headers["x-meet-room"]?.trim() ?: query["roomId"]?.trim().orEmpty()
        val sess = verifySession(headers["x-meet-session"], roomId)
        if (!isValidId(docId) || !isValidId(roomId) || sess == null || pdfOwners[docId] != roomId) {
            sendJson(out, 401, JSONObject().put("error", "Unauthorized"))
            return
        }
        val file = File(pdfDir, "$docId.pdf")
        if (!file.exists()) {
            sendJson(out, 404, JSONObject().put("error", "PDF not found"))
            return
        }
        val bytes = file.readBytes()
        val respHeaders = (
            "HTTP/1.1 200 OK\r\n" +
                "Content-Type: application/pdf\r\n" +
                "Content-Length: ${bytes.size}\r\n" +
                "Cache-Control: private, no-store\r\n" +
                "X-Content-Type-Options: nosniff\r\n" +
                "Connection: close\r\n\r\n"
            ).toByteArray(StandardCharsets.UTF_8)
        out.write(respHeaders)
        out.write(bytes)
        out.flush()
    }

    private fun handleSignal(room: RoomData, senderId: String, sig: JSONObject) {
        val type = sig.optString("type", "")
        if (type == "peer-state") {
            val p = sig.optJSONObject("participant") ?: return
            if (p.optString("id") != senderId) return
            val prev = room.peers[senderId]
            p.put("userId", prev?.optString("userId"))
            p.put("isHost", prev?.optBoolean("isHost", false) ?: false)
            room.peers[senderId] = p
            broadcastToOthers(
                room,
                senderId,
                JSONObject()
                    .put("kind", "signal")
                    .put("payload", JSONObject().put("type", "peer-state").put("participant", p))
                    .toString()
            )
        } else if (type == "rtc-offer" || type == "rtc-answer" || type == "rtc-ice") {
            if (sig.optString("fromId") != senderId) return
            val targetId = sig.optString("targetId", "")
            room.subscribers[targetId]?.send(
                JSONObject().put("kind", "signal").put("payload", sig).toString()
            )
        }
    }

    private fun handleBroadcast(
        roomId: String,
        room: RoomData,
        senderId: String,
        msg: JSONObject,
        fanout: Boolean
    ) {
        when (msg.optString("type", "")) {
            "pdf-opened" -> {
                val doc = msg.optJSONObject("doc") ?: return
                val docId = doc.optString("docId", "")
                if (pdfOwners[docId] != roomId) return
                synchronized(room) {
                    if (room.activeDoc?.optString("docId") != docId) {
                        room.strokes.clear()
                    }
                    room.activeDoc = doc
                }
            }
            "pdf-closed" -> {
                synchronized(room) {
                    room.activeDoc = null
                    room.strokes.clear()
                }
            }
            "pdf-page" -> {
                val docId = msg.optString("docId", "")
                val page = msg.optInt("page", 1)
                synchronized(room) {
                    if (room.activeDoc?.optString("docId") == docId) {
                        room.activeDoc?.put("currentPage", page)
                    }
                }
            }
            "stroke-commit" -> {
                val docId = msg.optString("docId", "")
                val stroke = msg.optJSONObject("stroke") ?: return
                if (stroke.optString("authorId") != senderId) return
                synchronized(room) {
                    if (room.activeDoc?.optString("docId") == docId && room.strokes.size < 5000) {
                        room.strokes.add(stroke)
                    }
                }
            }
            "stroke-remove" -> {
                val docId = msg.optString("docId", "")
                val ids = msg.optJSONArray("strokeIds") ?: return
                val removeSet = mutableSetOf<String>()
                for (i in 0 until ids.length()) removeSet.add(ids.optString(i))
                synchronized(room) {
                    if (room.activeDoc?.optString("docId") == docId) {
                        room.strokes.removeAll { removeSet.contains(it.optString("id")) }
                    }
                }
            }
            "page-clear" -> {
                val docId = msg.optString("docId", "")
                val page = msg.optInt("page", -1)
                synchronized(room) {
                    if (room.activeDoc?.optString("docId") == docId) {
                        room.strokes.removeAll { it.optInt("page", -1) == page }
                    }
                }
            }
            "chat" -> {
                val chatMsg = msg.optJSONObject("message") ?: return
                chatMsg.put("senderId", senderId)
                synchronized(room) {
                    room.chat.add(chatMsg)
                    if (room.chat.size > 200) {
                        room.chat.removeAt(0)
                    }
                }
            }
            "hand-raise" -> {
                val raised = msg.optBoolean("handRaised", false)
                room.peers[senderId]?.put("handRaised", raised)
            }
        }

        if (fanout) {
            broadcastToOthers(
                room,
                senderId,
                JSONObject().put("kind", "broadcast").put("payload", msg).toString()
            )
        }
    }

    private fun buildSnapshotJson(room: RoomData, requesterUserId: String): JSONObject {
        val peersArr = JSONArray()
        for (p in room.peers.values) peersArr.put(p)

        val strokesArr = JSONArray()
        val chatArr = JSONArray()
        val docObj: Any
        synchronized(room) {
            docObj = room.activeDoc ?: JSONObject.NULL
            for (s in room.strokes) strokesArr.put(s)
            for (c in room.chat) chatArr.put(c)
        }

        val res = JSONObject()
            .put("peers", peersArr)
            .put("pdfState", JSONObject().put("doc", docObj).put("strokes", strokesArr))
            .put("chat", chatArr)
            .put("hostUserId", room.hostUserId ?: JSONObject.NULL)

        if (room.hostUserId == requesterUserId) {
            val reqArr = JSONArray()
            for (r in room.pendingRequests.values) {
                if (r.status == "pending") reqArr.put(r.toPublicJson())
            }
            res.put("pendingRequests", reqArr)
        }
        return res
    }

    private fun broadcastToOthers(room: RoomData, senderId: String, jsonEvent: String) {
        for ((pid, sub) in room.subscribers.entries) {
            if (pid == senderId) continue
            sub.send(jsonEvent)
        }
    }

    private fun notifyHost(room: RoomData, jsonEvent: String) {
        val hostId = room.hostUserId ?: return
        for (sub in room.subscribers.values) {
            if (sub.userId == hostId) sub.send(jsonEvent)
        }
    }

    private fun serveStaticAsset(rawPath: String, out: OutputStream) {
        val clean = rawPath.trimStart('/')
        val candidates = mutableListOf<String>()
        if (clean.isEmpty()) {
            candidates.add("web/index.html")
        } else if (clean.startsWith("room/") && !clean.contains(".")) {
            candidates.add("web/room/index.html")
            candidates.add("web/room.html")
        } else {
            val noTrail = clean.trimEnd('/')
            candidates.add("web/$clean")
            if (clean.endsWith("/")) candidates.add("web/${noTrail}/index.html")
            if (!noTrail.contains(".")) candidates.add("web/$noTrail/index.html")
        }

        for (assetPath in candidates) {
            try {
                context.assets.open(assetPath).use { stream ->
                    val bytes = stream.readBytes()
                    val mime = guessMimeType(assetPath)
                    val hdr = (
                        "HTTP/1.1 200 OK\r\n" +
                            "Content-Type: $mime\r\n" +
                            "Content-Length: ${bytes.size}\r\n" +
                            "Cache-Control: no-cache\r\n" +
                            "Connection: close\r\n\r\n"
                        ).toByteArray(StandardCharsets.UTF_8)
                    out.write(hdr)
                    out.write(bytes)
                    out.flush()
                    return
                }
            } catch (_: Exception) {
                // Try next candidate
            }
        }
        sendText(out, 404, "Not found")
    }

    private fun guessMimeType(path: String): String {
        val p = path.lowercase()
        return when {
            p.endsWith(".html") -> "text/html; charset=utf-8"
            p.endsWith(".js") || p.endsWith(".mjs") -> "application/javascript; charset=utf-8"
            p.endsWith(".css") -> "text/css; charset=utf-8"
            p.endsWith(".json") -> "application/json; charset=utf-8"
            p.endsWith(".svg") -> "image/svg+xml"
            p.endsWith(".png") -> "image/png"
            p.endsWith(".ico") -> "image/x-icon"
            p.endsWith(".woff2") -> "font/woff2"
            p.endsWith(".wasm") -> "application/wasm"
            p.endsWith(".txt") -> "text/plain; charset=utf-8"
            else -> "application/octet-stream"
        }
    }

    private fun issueSession(roomId: String, pid: String, user: AuthUser): String {
        val tok = randomHex(32)
        sessions[tok] = SessionRecord(roomId, pid, user.sub, user.name)
        return tok
    }

    private fun verifySession(token: String?, roomId: String, expectedPid: String? = null): SessionRecord? {
        if (token.isNullOrBlank()) return null
        val rec = sessions[token] ?: return null
        if (rec.roomId != roomId) return null
        if (expectedPid != null && rec.participantId != expectedPid) return null
        return rec
    }

    private fun getAuthUser(headers: Map<String, String>): AuthUser? {
        val cookieHdr = headers["cookie"] ?: return null
        for (part in cookieHdr.split(';')) {
            val eq = part.indexOf('=')
            if (eq > 0 && part.substring(0, eq).trim() == "meet_auth") {
                return verifyAuthCookie(part.substring(eq + 1).trim())
            }
        }
        return null
    }

    private fun signAuthUser(user: AuthUser): String {
        val payload = user.toJson().put("exp", System.currentTimeMillis() + 7L * 86400_000L).toString()
        val encoded = android.util.Base64.encodeToString(
            payload.toByteArray(StandardCharsets.UTF_8),
            android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING
        )
        val sig = hmacSha256UrlSafe(encoded)
        return "$encoded.$sig"
    }

    private fun verifyAuthCookie(raw: String): AuthUser? {
        val dot = raw.indexOf('.')
        if (dot <= 0) return null
        val encoded = raw.substring(0, dot)
        val sig = raw.substring(dot + 1)
        val expected = hmacSha256UrlSafe(encoded)
        if (!MessageDigest.isEqual(sig.toByteArray(), expected.toByteArray())) return null
        return try {
            val json = JSONObject(
                String(
                    android.util.Base64.decode(encoded, android.util.Base64.URL_SAFE),
                    StandardCharsets.UTF_8
                )
            )
            if (System.currentTimeMillis() > json.optLong("exp", 0L)) return null
            AuthUser(
                sub = json.getString("sub"),
                email = json.getString("email"),
                name = json.getString("name"),
                provider = json.optString("provider", "dev")
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun hmacSha256UrlSafe(data: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(authSecret, "HmacSHA256"))
        val raw = mac.doFinal(data.toByteArray(StandardCharsets.UTF_8))
        return android.util.Base64.encodeToString(
            raw,
            android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING
        )
    }

    private fun isValidId(id: String): Boolean = id.matches(Regex("^[a-zA-Z0-9_-]{3,80}$"))

    private fun randomHex(bytes: Int): String {
        val buf = ByteArray(bytes)
        rng.nextBytes(buf)
        return buf.joinToString("") { "%02x".format(it) }
    }

    private fun sha256Hex(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(StandardCharsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun parseJson(bytes: ByteArray): JSONObject? {
        return try {
            JSONObject(String(bytes, StandardCharsets.UTF_8))
        } catch (_: Exception) {
            null
        }
    }

    private fun parseQuery(query: String): Map<String, String> {
        val map = mutableMapOf<String, String>()
        if (query.isEmpty()) return map
        for (pair in query.split('&')) {
            val eq = pair.indexOf('=')
            if (eq > 0) {
                val k = URLDecoder.decode(pair.substring(0, eq), "UTF-8")
                val v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8")
                map[k] = v
            }
        }
        return map
    }

    private fun readLine(input: InputStream): String? {
        val baos = ByteArrayOutputStream()
        var prev = -1
        while (true) {
            val b = input.read()
            if (b == -1) return if (baos.size() == 0) null else baos.toString("UTF-8")
            if (b == '\n'.code) {
                val bytes = baos.toByteArray()
                val len = if (prev == '\r'.code && bytes.isNotEmpty()) bytes.size - 1 else bytes.size
                return String(bytes, 0, len, StandardCharsets.UTF_8)
            }
            baos.write(b)
            prev = b
        }
    }

    private fun readExactBytes(input: InputStream, count: Int): ByteArray {
        val buf = ByteArray(count)
        var off = 0
        while (off < count) {
            val n = input.read(buf, off, count - off)
            if (n <= 0) break
            off += n
        }
        return if (off == count) buf else buf.copyOf(off)
    }

    private fun extractMultipartFile(body: ByteArray, boundary: String): Pair<String, ByteArray>? {
        val boundaryBytes = "--$boundary".toByteArray(StandardCharsets.US_ASCII)
        val headerEndMarker = "\r\n\r\n".toByteArray(StandardCharsets.US_ASCII)

        var pos = indexOfBytes(body, boundaryBytes, 0)
        while (pos >= 0) {
            val partStart = pos + boundaryBytes.size
            if (partStart + 2 <= body.size && body[partStart] == '-'.code.toByte() && body[partStart + 1] == '-'.code.toByte()) {
                break
            }
            val hdrStart = if (partStart + 2 <= body.size && body[partStart] == '\r'.code.toByte()) partStart + 2 else partStart
            val hdrEnd = indexOfBytes(body, headerEndMarker, hdrStart)
            if (hdrEnd < 0) break

            val hdrStr = String(body, hdrStart, hdrEnd - hdrStart, StandardCharsets.UTF_8)
            val dataStart = hdrEnd + 4
            val nextBoundary = indexOfBytes(body, boundaryBytes, dataStart)
            if (nextBoundary < 0) break

            val dataEnd = if (nextBoundary >= 2 && body[nextBoundary - 2] == '\r'.code.toByte()) {
                nextBoundary - 2
            } else {
                nextBoundary
            }

            if (hdrStr.contains("name=\"file\"") || hdrStr.contains("filename=")) {
                val fnMatch = Regex("filename=\"([^\"]+)\"").find(hdrStr)
                val fileName = fnMatch?.groupValues?.get(1) ?: "document.pdf"
                return fileName to body.copyOfRange(dataStart, dataEnd)
            }
            pos = nextBoundary
        }
        return null
    }

    private fun indexOfBytes(haystack: ByteArray, needle: ByteArray, fromIndex: Int): Int {
        if (needle.isEmpty() || fromIndex + needle.size > haystack.size) return -1
        outer@ for (i in fromIndex..haystack.size - needle.size) {
            for (j in needle.indices) {
                if (haystack[i + j] != needle[j]) continue@outer
            }
            return i
        }
        return -1
    }

    private fun sendJson(
        out: OutputStream,
        status: Int,
        json: JSONObject,
        extraHeaders: List<String> = emptyList()
    ) {
        val bytes = json.toString().toByteArray(StandardCharsets.UTF_8)
        val extra = if (extraHeaders.isEmpty()) "" else extraHeaders.joinToString("\r\n") + "\r\n"
        val hdr = (
            "HTTP/1.1 $status OK\r\n" +
                "Content-Type: application/json; charset=utf-8\r\n" +
                "Content-Length: ${bytes.size}\r\n" +
                "Cache-Control: no-store\r\n" +
                extra +
                "Connection: close\r\n\r\n"
            ).toByteArray(StandardCharsets.UTF_8)
        out.write(hdr)
        out.write(bytes)
        out.flush()
    }

    private fun sendText(out: OutputStream, status: Int, text: String) {
        val bytes = text.toByteArray(StandardCharsets.UTF_8)
        val hdr = (
            "HTTP/1.1 $status OK\r\n" +
                "Content-Type: text/plain; charset=utf-8\r\n" +
                "Content-Length: ${bytes.size}\r\n" +
                "Connection: close\r\n\r\n"
            ).toByteArray(StandardCharsets.UTF_8)
        out.write(hdr)
        out.write(bytes)
        out.flush()
    }
}
