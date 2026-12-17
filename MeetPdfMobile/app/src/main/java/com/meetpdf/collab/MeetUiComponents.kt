package com.meetpdf.collab

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material.icons.filled.Cameraswitch
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.ClosedCaption
import androidx.compose.material.icons.filled.Cloud
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Group
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Logout
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PanTool
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material.icons.filled.PictureAsPdf
import androidx.compose.material.icons.filled.ScreenShare
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.StopScreenShare
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.VideocamOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun NativeSignInScreen(
    serverLabel: String,
    googleConfigured: Boolean = false,
    devLoginAllowed: Boolean = true,
    onSignIn: (name: String, email: String) -> Unit,
    onGoogleSignIn: () -> Unit = {},
    onOpenServerSettings: () -> Unit,
    authError: String?,
    isSubmitting: Boolean
) {
    var name by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var localErr by remember { mutableStateOf<String?>(null) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF131314))
            .statusBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.End
        ) {
            IconButton(
                onClick = onOpenServerSettings,
                modifier = Modifier.semantics { contentDescription = "Server Settings" }
            ) {
                Icon(Icons.Default.Settings, contentDescription = "Server Settings", tint = Color(0xFF8AB4F8))
            }
        }

        Box(
            modifier = Modifier
                .size(64.dp)
                .clip(CircleShape)
                .background(Color(0xFF1A73E8)),
            contentAlignment = Alignment.Center
        ) {
            Icon(Icons.Default.Lock, contentDescription = null, tint = Color.White, modifier = Modifier.size(30.dp))
        }

        Spacer(modifier = Modifier.height(16.dp))
        Text("Meet PDF Collab", color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.SemiBold)
        Spacer(modifier = Modifier.height(4.dp))
        Text(
            "Sign in required before creating or joining meetings",
            color = Color(0xFF9AA0A6),
            fontSize = 13.sp
        )
        Spacer(modifier = Modifier.height(6.dp))
        Text(serverLabel, color = Color(0xFF8AB4F8), fontSize = 11.sp)

        Spacer(modifier = Modifier.height(24.dp))

        OutlinedTextField(
            value = name,
            onValueChange = { name = it; localErr = null },
            label = { Text("Your full name") },
            placeholder = { Text("e.g. Alex") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(14.dp),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = Color(0xFF8AB4F8),
                unfocusedBorderColor = Color(0xFF3C4043),
                focusedTextColor = Color.White,
                unfocusedTextColor = Color.White
            )
        )

        Spacer(modifier = Modifier.height(12.dp))

        OutlinedTextField(
            value = email,
            onValueChange = { email = it },
            label = { Text("Gmail / Email (optional)") },
            placeholder = { Text("alex@gmail.com") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(14.dp),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = Color(0xFF8AB4F8),
                unfocusedBorderColor = Color(0xFF3C4043),
                focusedTextColor = Color.White,
                unfocusedTextColor = Color.White
            )
        )

        val err = localErr ?: authError
        if (err != null) {
            Spacer(modifier = Modifier.height(10.dp))
            Text(err, color = Color(0xFFF28B82), fontSize = 12.sp, modifier = Modifier.fillMaxWidth())
        }

        Spacer(modifier = Modifier.height(20.dp))

        if (googleConfigured) {
            Button(
                onClick = onGoogleSignIn,
                enabled = !isSubmitting,
                modifier = Modifier.fillMaxWidth().height(52.dp),
                shape = RoundedCornerShape(26.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = Color.White,
                    contentColor = Color(0xFF202124)
                )
            ) {
                Text(
                    "Continue with Google",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Color(0xFF202124)
                )
            }
        }

        if (devLoginAllowed || !googleConfigured) {
            if (googleConfigured) Spacer(modifier = Modifier.height(12.dp))
            Button(
                onClick = {
                    if (name.trim().isEmpty()) {
                        localErr = "Please enter your name"
                    } else {
                        onSignIn(name.trim(), email.trim())
                    }
                },
                enabled = !isSubmitting,
                modifier = Modifier.fillMaxWidth().height(52.dp),
                shape = RoundedCornerShape(26.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = Color(0xFF1A73E8),
                    contentColor = Color.White
                )
            ) {
                Text(
                    if (isSubmitting) "Signing in..." else "Sign in / Log in",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Medium,
                    color = Color.White
                )
            }
        }
    }
}

@Composable
fun NativeMeetHomeScreen(
    authUser: AuthUser,
    recentRooms: List<String>,
    serverLabel: String,
    onNewMeeting: () -> Unit,
    onJoinRoom: (String) -> Unit,
    onLogout: () -> Unit,
    onOpenServerSettings: () -> Unit
) {
    var codeInput by remember { mutableStateOf("") }
    var codeError by remember { mutableStateOf<String?>(null) }

    Scaffold(
        containerColor = Color(0xFF131314),
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = onNewMeeting,
                containerColor = Color(0xFFA8C7FA),
                contentColor = Color(0xFF062E6F),
                shape = RoundedCornerShape(18.dp),
                icon = { Icon(Icons.Default.Videocam, contentDescription = "New") },
                text = { Text("New", fontWeight = FontWeight.SemiBold, fontSize = 15.sp) }
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .statusBarsPadding()
                .padding(horizontal = 16.dp, vertical = 10.dp)
        ) {
            // Google Meet Android Top Search/Code Pill
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(28.dp))
                    .background(Color(0xFF28292C))
                    .padding(horizontal = 14.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(Icons.Default.Search, contentDescription = null, tint = Color(0xFF9AA0A6), modifier = Modifier.size(20.dp))
                Spacer(modifier = Modifier.width(8.dp))
                androidx.compose.foundation.text.BasicTextField(
                    value = codeInput,
                    onValueChange = { codeInput = it; codeError = null },
                    singleLine = true,
                    textStyle = androidx.compose.ui.text.TextStyle(color = Color.White, fontSize = 14.sp),
                    cursorBrush = androidx.compose.ui.graphics.SolidColor(Color(0xFF8AB4F8)),
                    modifier = Modifier.weight(1f).padding(vertical = 10.dp),
                    decorationBox = { inner ->
                        if (codeInput.isEmpty()) {
                            Text("Search or enter code", color = Color(0xFF9AA0A6), fontSize = 14.sp)
                        }
                        inner()
                    }
                )
                if (codeInput.isNotBlank()) {
                    TextButton(
                        onClick = {
                            val parsed = parseRoomCode(codeInput)
                            if (!isValidRoomCode(parsed)) {
                                codeError = "Enter a valid meeting code (3–64 letters, numbers, - or _)"
                            } else {
                                onJoinRoom(parsed)
                            }
                        }
                    ) {
                        Text("Join", color = Color(0xFF8AB4F8), fontWeight = FontWeight.SemiBold)
                    }
                }
                IconButton(
                    onClick = onOpenServerSettings,
                    modifier = Modifier
                        .size(40.dp)
                        .semantics { contentDescription = "Server Settings" }
                ) {
                    Icon(Icons.Default.Settings, contentDescription = "Server Settings", tint = Color(0xFF9AA0A6), modifier = Modifier.size(19.dp))
                }
                Spacer(modifier = Modifier.width(4.dp))
                Box(
                    modifier = Modifier
                        .size(34.dp)
                        .clip(CircleShape)
                        .background(Color(0xFF1A73E8))
                        .semantics { contentDescription = "Account menu / Sign out" }
                        .clickable { onLogout() },
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        authUser.name.take(1).uppercase(),
                        color = Color.White,
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp
                    )
                }
            }

            if (codeError != null) {
                Text(codeError!!, color = Color(0xFFF28B82), fontSize = 12.sp, modifier = Modifier.padding(start = 12.dp, top = 6.dp))
            }

            Spacer(modifier = Modifier.height(12.dp))

            // Account & Server Status Strip
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(Color(0xFF1E1F22))
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(authUser.name, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                    Text("${authUser.email} • $serverLabel", color = Color(0xFF9AA0A6), fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                IconButton(
                    onClick = onLogout,
                    modifier = Modifier
                        .size(36.dp)
                        .semantics { contentDescription = "Sign out" }
                ) {
                    Icon(Icons.Default.Logout, contentDescription = "Sign out", tint = Color(0xFF9AA0A6), modifier = Modifier.size(18.dp))
                }
            }

            Spacer(modifier = Modifier.height(20.dp))

            Text("Recent & Quick Actions", color = Color(0xFF9AA0A6), fontSize = 12.sp, fontWeight = FontWeight.Medium)
            Spacer(modifier = Modifier.height(10.dp))

            LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(18.dp))
                            .background(Color(0xFF202124))
                            .border(1.dp, Color(0xFF3C4043), RoundedCornerShape(18.dp))
                            .clickable { onNewMeeting() }
                            .padding(16.dp)
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                modifier = Modifier.size(44.dp).clip(CircleShape).background(Color(0xFF1A73E8)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(Icons.Default.Add, contentDescription = null, tint = Color.White)
                            }
                            Spacer(modifier = Modifier.width(14.dp))
                            Column {
                                Text("Create a new meeting", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                                Text("Host control + collaborative PDF drawing", color = Color(0xFF9AA0A6), fontSize = 12.sp)
                            }
                        }
                    }
                }

                items(recentRooms) { room ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(Color(0xFF1E1F22))
                            .clickable { onJoinRoom(room) }
                            .padding(horizontal = 16.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Default.Videocam, contentDescription = null, tint = Color(0xFF8AB4F8), modifier = Modifier.size(20.dp))
                            Spacer(modifier = Modifier.width(12.dp))
                            Column {
                                Text(room, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                                Text("Tap to rejoin", color = Color(0xFF9AA0A6), fontSize = 11.sp)
                            }
                        }
                        Text("Join", color = Color(0xFF8AB4F8), fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}

@Composable
fun NativeServerSettingsScreen(
    builtInUrl: String,
    currentUrl: String,
    onUseBuiltIn: () -> Unit,
    onConnectRemote: (String) -> Unit,
    onBack: () -> Unit
) {
    var urlText by remember { mutableStateOf(if (currentUrl == builtInUrl) "https://" else currentUrl) }
    var errText by remember { mutableStateOf<String?>(null) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF131314))
            .statusBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(20.dp)
    ) {
        IconButton(
            onClick = onBack,
            modifier = Modifier.semantics { contentDescription = "Back" }
        ) {
            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
        }
        Spacer(modifier = Modifier.height(8.dp))
        Text("Meeting Server", color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.SemiBold)
        Spacer(modifier = Modifier.height(6.dp))
        Text(
            "Use the built-in phone server for instant standalone meetings, or connect to a remote HTTPS server to call laptop/other phones.",
            color = Color(0xFF9AA0A6),
            fontSize = 13.sp
        )
        Spacer(modifier = Modifier.height(20.dp))

        Button(
            onClick = onUseBuiltIn,
            modifier = Modifier.fillMaxWidth().height(52.dp),
            shape = RoundedCornerShape(16.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = Color(0xFF188038),
                contentColor = Color.White
            )
        ) {
            Icon(Icons.Default.PhoneAndroid, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
            Spacer(modifier = Modifier.width(8.dp))
            Text("Use Built-in Phone Server", color = Color.White, fontWeight = FontWeight.Medium)
        }

        Spacer(modifier = Modifier.height(20.dp))
        OutlinedTextField(
            value = urlText,
            onValueChange = { urlText = it; errText = null },
            label = { Text("Remote HTTPS Server URL") },
            placeholder = { Text("https://your-meeting.trycloudflare.com") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(14.dp),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = Color(0xFF8AB4F8),
                unfocusedBorderColor = Color(0xFF3C4043),
                focusedTextColor = Color.White,
                unfocusedTextColor = Color.White
            )
        )
        if (errText != null) {
            Spacer(modifier = Modifier.height(8.dp))
            Text(errText!!, color = Color(0xFFF28B82), fontSize = 12.sp)
        }
        Spacer(modifier = Modifier.height(14.dp))
        Button(
            onClick = {
                val trimmed = urlText.trim().trimEnd('/')
                val isLoopbackHttp = trimmed.startsWith("http://localhost") || trimmed.startsWith("http://127.0.0.1")
                if (!trimmed.startsWith("https://") && !isLoopbackHttp) {
                    errText = "Remote server URL must use https:// (cleartext HTTP is restricted to localhost only)"
                    return@Button
                }
                if (trimmed == "https://") {
                    errText = "Enter the full server address"
                    return@Button
                }
                onConnectRemote(trimmed)
            },
            modifier = Modifier.fillMaxWidth().height(50.dp),
            shape = RoundedCornerShape(16.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = Color(0xFF1A73E8),
                contentColor = Color.White
            )
        ) {
            Icon(Icons.Default.Cloud, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
            Spacer(modifier = Modifier.width(8.dp))
            Text("Connect to Remote Server", color = Color.White)
        }
    }
}

@Composable
fun NativeBottomMeetDock(
    audioEnabled: Boolean,
    videoEnabled: Boolean,
    pdfActive: Boolean,
    pendingCount: Int,
    unreadChat: Int,
    onLeave: () -> Unit,
    onToggleVideo: () -> Unit,
    onToggleAudio: () -> Unit,
    onShareOrFocusPdf: () -> Unit,
    onOpenMore: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 14.dp, vertical = 10.dp)
            .clip(RoundedCornerShape(32.dp))
            .background(Color(0xFF28292C))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.SpaceEvenly,
        verticalAlignment = Alignment.CenterVertically
    ) {
        // End Call pill
        Box(
            modifier = Modifier
                .height(46.dp)
                .width(58.dp)
                .clip(RoundedCornerShape(23.dp))
                .background(Color(0xFFEA4335))
                .semantics { contentDescription = "End Call" }
                .clickable { onLeave() },
            contentAlignment = Alignment.Center
        ) {
            Icon(Icons.Default.CallEnd, contentDescription = "End Call", tint = Color.White, modifier = Modifier.size(22.dp))
        }

        // Video toggle
        Box(
            modifier = Modifier
                .size(46.dp)
                .clip(CircleShape)
                .background(if (videoEnabled) Color(0xFF3C4043) else Color.White)
                .semantics { contentDescription = if (videoEnabled) "Turn off camera" else "Turn on camera" }
                .clickable { onToggleVideo() },
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = if (videoEnabled) Icons.Default.Videocam else Icons.Default.VideocamOff,
                contentDescription = "Camera",
                tint = if (videoEnabled) Color.White else Color(0xFF202124),
                modifier = Modifier.size(21.dp)
            )
        }

        // Mic toggle
        Box(
            modifier = Modifier
                .size(46.dp)
                .clip(CircleShape)
                .background(if (audioEnabled) Color(0xFF3C4043) else Color.White)
                .semantics { contentDescription = if (audioEnabled) "Turn off microphone" else "Turn on microphone" }
                .clickable { onToggleAudio() },
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = if (audioEnabled) Icons.Default.Mic else Icons.Default.MicOff,
                contentDescription = "Microphone",
                tint = if (audioEnabled) Color.White else Color(0xFF202124),
                modifier = Modifier.size(21.dp)
            )
        }

        // Share PDF & Pencil right in dock!
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .height(46.dp)
                .clip(RoundedCornerShape(23.dp))
                .background(if (pdfActive) Color(0xFF8AB4F8) else Color(0xFF2F3B4C))
                .semantics { contentDescription = "Share PDF and Draw" }
                .clickable { onShareOrFocusPdf() }
                .padding(horizontal = 14.dp)
        ) {
            Icon(
                imageVector = if (pdfActive) Icons.Default.Edit else Icons.Default.PictureAsPdf,
                contentDescription = "Share PDF",
                tint = if (pdfActive) Color(0xFF202124) else Color(0xFFA8C7FA),
                modifier = Modifier.size(18.dp)
            )
            Spacer(modifier = Modifier.width(6.dp))
            Text(
                text = if (pdfActive) "PDF" else "PDF",
                color = if (pdfActive) Color(0xFF202124) else Color(0xFFA8C7FA),
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold
            )
        }

        // 3-Dot More menu (Screen Share, Chat, People, Hand, Captions, Reactions)
        BadgedBox(
            badge = {
                val total = pendingCount + unreadChat
                if (total > 0) {
                    Badge(containerColor = Color(0xFF8AB4F8), contentColor = Color(0xFF202124)) {
                        Text("$total", fontSize = 10.sp)
                    }
                }
            }
        ) {
            Box(
                modifier = Modifier
                    .size(46.dp)
                    .clip(CircleShape)
                    .background(Color(0xFF3C4043))
                    .semantics { contentDescription = "More call options" }
                    .clickable { onOpenMore() },
                contentAlignment = Alignment.Center
            ) {
                Icon(Icons.Default.MoreVert, contentDescription = "More", tint = Color.White, modifier = Modifier.size(21.dp))
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MoreActionsBottomSheet(
    screenSharing: Boolean,
    handRaised: Boolean,
    captionsEnabled: Boolean,
    participantCount: Int,
    pendingCount: Int,
    unreadChat: Int,
    onDismiss: () -> Unit,
    onToggleScreenShare: () -> Unit,
    onPickPdf: () -> Unit,
    onOpenChat: () -> Unit,
    onOpenPeople: () -> Unit,
    onToggleHand: () -> Unit,
    onToggleCaptions: () -> Unit,
    onSendReaction: (String) -> Unit
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = Color(0xFF202124),
        contentColor = Color.White
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            // Reaction row
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(18.dp))
                    .background(Color(0xFF28292C))
                    .padding(vertical = 10.dp),
                horizontalArrangement = Arrangement.SpaceEvenly
            ) {
                listOf("👍", "❤️", "😂", "🎉", "👏", "😮").forEach { emoji ->
                    Text(
                        text = emoji,
                        fontSize = 24.sp,
                        modifier = Modifier
                            .clip(CircleShape)
                            .clickable {
                                onSendReaction(emoji)
                                onDismiss()
                            }
                            .padding(6.dp)
                    )
                }
            }

            // Grid of Meet controls
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                SheetActionTile(
                    icon = if (screenSharing) Icons.Default.StopScreenShare else Icons.Default.ScreenShare,
                    label = if (screenSharing) "Stop screen" else "Share screen",
                    active = screenSharing,
                    modifier = Modifier.weight(1f)
                ) {
                    onDismiss()
                    onToggleScreenShare()
                }
                SheetActionTile(
                    icon = Icons.Default.PictureAsPdf,
                    label = "Share PDF",
                    active = false,
                    modifier = Modifier.weight(1f)
                ) {
                    onDismiss()
                    onPickPdf()
                }
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                SheetActionTile(
                    icon = Icons.Default.Chat,
                    label = if (unreadChat > 0) "Chat ($unreadChat)" else "In-call chat",
                    active = unreadChat > 0,
                    modifier = Modifier.weight(1f)
                ) {
                    onDismiss()
                    onOpenChat()
                }
                SheetActionTile(
                    icon = Icons.Default.Group,
                    label = if (pendingCount > 0) "People ($participantCount) • $pendingCount waiting" else "People ($participantCount)",
                    active = pendingCount > 0,
                    modifier = Modifier.weight(1f)
                ) {
                    onDismiss()
                    onOpenPeople()
                }
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                SheetActionTile(
                    icon = Icons.Default.PanTool,
                    label = if (handRaised) "Lower hand" else "Raise hand",
                    active = handRaised,
                    modifier = Modifier.weight(1f)
                ) {
                    onToggleHand()
                    onDismiss()
                }
                SheetActionTile(
                    icon = Icons.Default.ClosedCaption,
                    label = if (captionsEnabled) "Captions On" else "Live captions",
                    active = captionsEnabled,
                    modifier = Modifier.weight(1f)
                ) {
                    onToggleCaptions()
                    onDismiss()
                }
            }

            Spacer(modifier = Modifier.height(16.dp))
        }
    }
}

@Composable
private fun SheetActionTile(
    icon: ImageVector,
    label: String,
    active: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = modifier
            .clip(RoundedCornerShape(16.dp))
            .background(if (active) Color(0xFF8AB4F8) else Color(0xFF28292C))
            .clickable { onClick() }
            .padding(horizontal = 14.dp, vertical = 14.dp)
    ) {
        Icon(
            imageVector = icon,
            contentDescription = label,
            tint = if (active) Color(0xFF202124) else Color.White,
            modifier = Modifier.size(20.dp)
        )
        Spacer(modifier = Modifier.width(10.dp))
        Text(
            text = label,
            color = if (active) Color(0xFF202124) else Color.White,
            fontSize = 13.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatBottomSheet(
    messages: List<ChatMessage>,
    localUserId: String,
    onSend: (String) -> Unit,
    onDismiss: () -> Unit
) {
    var draft by remember { mutableStateOf("") }
    val fmt = remember { SimpleDateFormat("hh:mm a", Locale.getDefault()) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = Color(0xFF202124),
        contentColor = Color.White
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .height(440.dp)
                .padding(horizontal = 16.dp)
        ) {
            Text("In-call messages", fontSize = 18.sp, fontWeight = FontWeight.Medium)
            Text("Messages are visible to admitted participants", color = Color(0xFF9AA0A6), fontSize = 11.sp)
            Spacer(modifier = Modifier.height(10.dp))
            HorizontalDivider(color = Color(0xFF3C4043))

            LazyColumn(
                modifier = Modifier.weight(1f).padding(vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (messages.isEmpty()) {
                    item {
                        Text(
                            "No messages yet. Say hello!",
                            color = Color(0xFF9AA0A6),
                            fontSize = 13.sp,
                            modifier = Modifier.padding(top = 24.dp)
                        )
                    }
                } else {
                    items(messages, key = { it.id }) { m ->
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(Color(0xFF28292C))
                                .padding(10.dp)
                        ) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(
                                    if (m.senderId == localUserId) "You" else m.senderName,
                                    color = Color(0xFF8AB4F8),
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                                Text(fmt.format(Date(m.timestamp)), color = Color(0xFF9AA0A6), fontSize = 10.sp)
                            }
                            Spacer(modifier = Modifier.height(3.dp))
                            Text(m.text, color = Color.White, fontSize = 14.sp)
                        }
                    }
                }
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 16.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = draft,
                    onValueChange = { draft = it },
                    placeholder = { Text("Send a message") },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(24.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = Color(0xFF8AB4F8),
                        unfocusedBorderColor = Color(0xFF3C4043),
                        focusedTextColor = Color.White,
                        unfocusedTextColor = Color.White
                    )
                )
                Spacer(modifier = Modifier.width(8.dp))
                IconButton(
                    onClick = {
                        val t = draft.trim()
                        if (t.isNotEmpty()) {
                            onSend(t)
                            draft = ""
                        }
                    },
                    modifier = Modifier
                        .size(46.dp)
                        .clip(CircleShape)
                        .background(Color(0xFF8AB4F8))
                ) {
                    Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Send", tint = Color(0xFF202124))
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PeopleBottomSheet(
    participants: List<ParticipantState>,
    localUserId: String,
    isHost: Boolean,
    pendingRequests: List<JoinRequest>,
    onCopyInvite: () -> Unit,
    onAdmitDeny: (String, String) -> Unit,
    onDismiss: () -> Unit
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = Color(0xFF202124),
        contentColor = Color.White
    ) {
        LazyColumn(
            modifier = Modifier
                .fillMaxWidth()
                .height(440.dp)
                .padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            item {
                Text("People (${participants.size})", fontSize = 18.sp, fontWeight = FontWeight.Medium)
            }

            if (isHost) {
                item {
                    Button(
                        onClick = onCopyInvite,
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2F3B4C))
                    ) {
                        Icon(Icons.Default.PersonAdd, contentDescription = null, tint = Color(0xFF8AB4F8), modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Add people (copy invite link)", color = Color(0xFFA8C7FA))
                    }
                }
            }

            if (isHost && pendingRequests.isNotEmpty()) {
                item {
                    Text("Waiting to join (${pendingRequests.size})", color = Color(0xFFFDE047), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
                items(pendingRequests, key = { it.participantId }) { req ->
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .background(Color(0xFF28292C))
                            .padding(12.dp)
                    ) {
                        Text(req.name, color = Color.White, fontWeight = FontWeight.Medium, fontSize = 14.sp)
                        Text(req.email, color = Color(0xFF9AA0A6), fontSize = 11.sp)
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                            horizontalArrangement = Arrangement.End
                        ) {
                            TextButton(onClick = { onAdmitDeny(req.participantId, "deny") }) {
                                Text("Deny", color = Color(0xFFF28B82))
                            }
                            Button(
                                onClick = { onAdmitDeny(req.participantId, "admit") },
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF8AB4F8))
                            ) {
                                Text("Admit", color = Color(0xFF202124))
                            }
                        }
                    }
                }
            }

            items(participants, key = { it.id }) { p ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(Color(0xFF28292C))
                        .padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                        Text(
                            if (p.id == localUserId) "${p.name} (You)" else p.name,
                            color = Color.White,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Medium
                        )
                        if (p.isHost) {
                            Spacer(modifier = Modifier.width(6.dp))
                            Icon(Icons.Default.Star, contentDescription = "Host", tint = Color(0xFFFDE047), modifier = Modifier.size(14.dp))
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(
                            if (p.audioEnabled) Icons.Default.Mic else Icons.Default.MicOff,
                            contentDescription = null,
                            tint = if (p.audioEnabled) Color.White else Color(0xFFEA4335),
                            modifier = Modifier.size(18.dp)
                        )
                        Icon(
                            if (p.videoEnabled) Icons.Default.Videocam else Icons.Default.VideocamOff,
                            contentDescription = null,
                            tint = if (p.videoEnabled) Color.White else Color(0xFF9AA0A6),
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
            }

            item { Spacer(modifier = Modifier.height(16.dp)) }
        }
    }
}

fun parseRoomCode(raw: String): String {
    val trimmed = raw.trim()
    if (trimmed.contains("/room/")) {
        return trimmed.substringAfter("/room/").substringBefore("?").trimEnd('/')
    }
    return trimmed
}

fun isValidRoomCode(code: String): Boolean = Regex("^[a-zA-Z0-9_-]{3,64}$").matches(code)
