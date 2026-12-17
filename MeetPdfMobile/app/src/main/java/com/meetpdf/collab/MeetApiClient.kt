package com.meetpdf.collab

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.UUID

sealed class RoomEntryResult {
    data class Admitted(val sessionToken: String, val isHost: Boolean) : RoomEntryResult()
    data class Pending(val requestToken: String) : RoomEntryResult()
    data object Denied : RoomEntryResult()
    data class Conflict(val message: String) : RoomEntryResult()
    data class Error(val message: String) : RoomEntryResult()
}

data class AuthStatusResponse(
    val user: AuthUser?,
    val googleConfigured: Boolean,
    val devLoginAllowed: Boolean
)

data class RoomAccessPreview(
    val isHost: Boolean,
    val needsApproval: Boolean,
    val denied: Boolean
)

data class SseSnapshot(
    val peers: List<ParticipantState>,
    val doc: PdfDocumentMeta?,
    val strokes: List<PdfStroke>,
    val chat: List<ChatMessage>,
    val pendingRequests: List<JoinRequest>
)

class MeetApiClient(
    private val context: Context,
    @Volatile var baseUrl: String
) {
    private val cookieKey = "meet_auth_enc"

    @Volatile
    private var authCookie: String? = SecureCookieStore.getString(context, cookieKey)

    fun hasAuthCookie(): Boolean = !authCookie.isNullOrBlank()

    fun setAuthCookie(token: String) {
        authCookie = token
        SecureCookieStore.putString(context, cookieKey, token)
    }

    fun clearAuthCookie() {
        authCookie = null
        SecureCookieStore.putString(context, cookieKey, null)
    }

    private fun saveCookieIfPresent(conn: HttpURLConnection) {
        val setCookies = conn.headerFields["Set-Cookie"] ?: conn.headerFields["set-cookie"] ?: return
        for (raw in setCookies) {
            val parts = raw.split(";")
            val kv = parts.firstOrNull()?.trim() ?: continue
            if (kv.startsWith("meet_auth=")) {
                val valStr = kv.removePrefix("meet_auth=")
                if (valStr.isBlank()) {
                    clearAuthCookie()
                } else {
                    setAuthCookie(valStr)
                }
            }
        }
    }

    private fun openConn(
        path: String,
        method: String = "GET",
        extraHeaders: Map<String, String> = emptyMap(),
        timeoutMs: Int = 15_000
    ): HttpURLConnection {
        val url = URL(baseUrl.trimEnd('/') + path)
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = timeoutMs
            readTimeout = timeoutMs
            useCaches = false
            authCookie?.let { setRequestProperty("Cookie", "meet_auth=$it") }
            for ((k, v) in extraHeaders) {
                setRequestProperty(k, v)
            }
        }
        return conn
    }

    suspend fun fetchMe(): AuthStatusResponse = withContext(Dispatchers.IO) {
        val conn = openConn("/api/auth/me", "GET")
        try {
            val code = conn.responseCode
            val body = readBody(conn, code >= 400)
            val json = JSONObject(body)
            val userObj = json.optJSONObject("user")
            AuthStatusResponse(
                user = userObj?.let { parseAuthUser(it) },
                googleConfigured = json.optBoolean("googleConfigured", false),
                devLoginAllowed = json.optBoolean("devLoginAllowed", true)
            )
        } finally {
            conn.disconnect()
        }
    }

    suspend fun loginLocal(name: String, email: String): Result<AuthUser> = withContext(Dispatchers.IO) {
        val conn = openConn(
            "/api/auth/dev",
            "POST",
            mapOf("Content-Type" to "application/json")
        )
        try {
            conn.doOutput = true
            val payload = JSONObject().put("name", name).put("email", email).toString()
            conn.outputStream.use { it.write(payload.toByteArray(StandardCharsets.UTF_8)) }
            val code = conn.responseCode
            saveCookieIfPresent(conn)
            val body = readBody(conn, code >= 400)
            val json = JSONObject(body)
            if (code in 200..299) {
                Result.success(parseAuthUser(json.getJSONObject("user")))
            } else {
                Result.failure(Exception(json.optString("error", "Sign-in failed")))
            }
        } catch (e: Exception) {
            Result.failure(e)
        } finally {
            conn.disconnect()
        }
    }

    suspend fun logout() = withContext(Dispatchers.IO) {
        val conn = openConn("/api/auth/logout", "POST")
        try {
            conn.responseCode
            clearAuthCookie()
        } catch (_: Exception) {
            clearAuthCookie()
        } finally {
            conn.disconnect()
        }
    }

    suspend fun previewRoom(roomId: String): RoomAccessPreview? = withContext(Dispatchers.IO) {
        val conn = openConn("/api/rooms/${enc(roomId)}/session", "GET")
        try {
            val code = conn.responseCode
            if (code !in 200..299) return@withContext null
            val json = JSONObject(readBody(conn, false))
            RoomAccessPreview(
                isHost = json.optBoolean("isHost", false),
                needsApproval = json.optBoolean("needsApproval", false),
                denied = json.optBoolean("denied", false)
            )
        } catch (_: Exception) {
            null
        } finally {
            conn.disconnect()
        }
    }

    suspend fun requestRoomEntry(roomId: String, participantId: String): RoomEntryResult =
        withContext(Dispatchers.IO) {
            val conn = openConn(
                "/api/rooms/${enc(roomId)}/session",
                "POST",
                mapOf("Content-Type" to "application/json")
            )
            try {
                conn.doOutput = true
                val payload = JSONObject().put("participantId", participantId).toString()
                conn.outputStream.use { it.write(payload.toByteArray(StandardCharsets.UTF_8)) }
                val code = conn.responseCode
                val json = JSONObject(readBody(conn, code >= 400))
                if (code == 409) {
                    return@withContext RoomEntryResult.Conflict(json.optString("error", "Conflict"))
                }
                if (code !in 200..299) {
                    return@withContext RoomEntryResult.Error(json.optString("error", "Join failed"))
                }
                when (json.optString("status")) {
                    "admitted" -> RoomEntryResult.Admitted(
                        sessionToken = json.getString("sessionToken"),
                        isHost = json.optBoolean("isHost", false)
                    )
                    "pending" -> RoomEntryResult.Pending(json.getString("requestToken"))
                    "denied" -> RoomEntryResult.Denied
                    else -> RoomEntryResult.Error("Unknown status")
                }
            } catch (e: Exception) {
                RoomEntryResult.Error(e.message ?: "Network error")
            } finally {
                conn.disconnect()
            }
        }

    suspend fun pollAdmission(
        roomId: String,
        participantId: String,
        requestToken: String
    ): RoomEntryResult? = withContext(Dispatchers.IO) {
        val conn = openConn(
            "/api/rooms/${enc(roomId)}/session?participantId=${enc(participantId)}&requestToken=${enc(requestToken)}",
            "GET"
        )
        try {
            val code = conn.responseCode
            if (code !in 200..299) return@withContext null
            val json = JSONObject(readBody(conn, false))
            when (json.optString("status")) {
                "admitted" -> RoomEntryResult.Admitted(
                    sessionToken = json.getString("sessionToken"),
                    isHost = json.optBoolean("isHost", false)
                )
                "denied" -> RoomEntryResult.Denied
                else -> RoomEntryResult.Pending(requestToken)
            }
        } catch (_: Exception) {
            null
        } finally {
            conn.disconnect()
        }
    }

    suspend fun admitOrDeny(
        roomId: String,
        sessionToken: String,
        targetParticipantId: String,
        action: String
    ) = withContext(Dispatchers.IO) {
        val conn = openConn(
            "/api/rooms/${enc(roomId)}/admit",
            "POST",
            mapOf(
                "Content-Type" to "application/json",
                "x-meet-session" to sessionToken
            )
        )
        try {
            conn.doOutput = true
            val payload = JSONObject()
                .put("participantId", targetParticipantId)
                .put("action", action)
                .toString()
            conn.outputStream.use { it.write(payload.toByteArray(StandardCharsets.UTF_8)) }
            conn.responseCode
        } catch (_: Exception) {
        } finally {
            conn.disconnect()
        }
    }

    suspend fun uploadPdf(
        roomId: String,
        sessionToken: String,
        fileName: String,
        pdfBytes: ByteArray
    ): Result<Pair<String, String>> = withContext(Dispatchers.IO) {
        val boundary = "MeetBoundary-${UUID.randomUUID()}"
        val conn = openConn(
            "/api/pdf",
            "POST",
            mapOf(
                "Content-Type" to "multipart/form-data; boundary=$boundary",
                "x-meet-room" to roomId,
                "x-meet-session" to sessionToken
            ),
            timeoutMs = 30_000
        )
        try {
            conn.doOutput = true
            val baos = ByteArrayOutputStream()
            val safeName = fileName.replace("\"", "_")
            baos.write("--$boundary\r\n".toByteArray(StandardCharsets.US_ASCII))
            baos.write(
                "Content-Disposition: form-data; name=\"file\"; filename=\"$safeName\"\r\nContent-Type: application/pdf\r\n\r\n"
                    .toByteArray(StandardCharsets.UTF_8)
            )
            baos.write(pdfBytes)
            baos.write("\r\n--$boundary--\r\n".toByteArray(StandardCharsets.US_ASCII))

            conn.outputStream.use { it.write(baos.toByteArray()) }
            val code = conn.responseCode
            val body = readBody(conn, code >= 400)
            val json = JSONObject(body)
            if (code in 200..299) {
                Result.success(json.getString("docId") to json.getString("fileName"))
            } else {
                Result.failure(Exception(json.optString("error", "Upload failed")))
            }
        } catch (e: Exception) {
            Result.failure(e)
        } finally {
            conn.disconnect()
        }
    }

    suspend fun downloadPdfBytes(
        roomId: String,
        sessionToken: String,
        docId: String
    ): Result<ByteArray> = withContext(Dispatchers.IO) {
        val conn = openConn(
            "/api/pdf/${enc(docId)}",
            "GET",
            mapOf(
                "x-meet-room" to roomId,
                "x-meet-session" to sessionToken
            ),
            timeoutMs = 30_000
        )
        try {
            val code = conn.responseCode
            if (code !in 200..299) {
                return@withContext Result.failure(Exception("HTTP $code"))
            }
            Result.success(conn.inputStream.readBytes())
        } catch (e: Exception) {
            Result.failure(e)
        } finally {
            conn.disconnect()
        }
    }

    suspend fun sendSync(
        roomId: String,
        sessionToken: String,
        senderId: String,
        signal: JSONObject? = null,
        broadcast: JSONObject? = null
    ) = withContext(Dispatchers.IO) {
        val conn = openConn(
            "/api/rooms/${enc(roomId)}/sync",
            "POST",
            mapOf(
                "Content-Type" to "application/json",
                "x-meet-session" to sessionToken
            )
        )
        try {
            conn.doOutput = true
            val body = JSONObject().put("senderId", senderId)
            if (signal != null) body.put("signal", signal)
            if (broadcast != null) {
                body.put("broadcast", broadcast)
                body.put("fanout", true)
            }
            conn.outputStream.use { it.write(body.toString().toByteArray(StandardCharsets.UTF_8)) }
            conn.responseCode
        } catch (_: Exception) {
        } finally {
            conn.disconnect()
        }
    }

    fun openSseStream(
        roomId: String,
        participantId: String,
        sessionToken: String,
        audio: Boolean,
        video: Boolean,
        onEvent: (JSONObject) -> Unit,
        onDisconnected: () -> Unit
    ): () -> Unit {
        val closed = java.util.concurrent.atomic.AtomicBoolean(false)
        var activeConn: HttpURLConnection? = null

        val thread = Thread {
            try {
                val path = "/api/rooms/${enc(roomId)}/events?participantId=${enc(participantId)}" +
                    "&sessionToken=${enc(sessionToken)}&audio=$audio&video=$video"
                val conn = openConn(path, "GET", timeoutMs = 0)
                activeConn = conn
                conn.readTimeout = 0
                val code = conn.responseCode
                if (code !in 200..299) {
                    if (!closed.get()) onDisconnected()
                    return@Thread
                }
                BufferedReader(InputStreamReader(conn.inputStream, StandardCharsets.UTF_8)).use { reader ->
                    while (!closed.get()) {
                        val line = reader.readLine() ?: break
                        if (line.startsWith("data:")) {
                            val rawJson = line.removePrefix("data:").trim()
                            if (rawJson.isNotEmpty()) {
                                try {
                                    onEvent(JSONObject(rawJson))
                                } catch (_: Exception) {
                                }
                            }
                        }
                    }
                }
            } catch (_: Exception) {
            } finally {
                try {
                    activeConn?.disconnect()
                } catch (_: Exception) {
                }
                if (!closed.get()) onDisconnected()
            }
        }
        thread.isDaemon = true
        thread.start()

        return {
            closed.set(true)
            try {
                activeConn?.disconnect()
            } catch (_: Exception) {
            }
        }
    }

    private fun readBody(conn: HttpURLConnection, isError: Boolean): String {
        val stream = if (isError) conn.errorStream ?: conn.inputStream else conn.inputStream
        return stream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() } ?: "{}"
    }

    private fun enc(v: String): String = URLEncoder.encode(v, "UTF-8")

    companion object {
        fun parseAuthUser(json: JSONObject): AuthUser = AuthUser(
            sub = json.getString("sub"),
            email = json.getString("email"),
            name = json.getString("name"),
            provider = json.optString("provider", "dev")
        )

        fun parseParticipant(json: JSONObject): ParticipantState = ParticipantState(
            id = json.getString("id"),
            userId = json.optString("userId", "").ifBlank { null },
            name = json.optString("name", "Guest"),
            isHost = json.optBoolean("isHost", false),
            audioEnabled = json.optBoolean("audioEnabled", true),
            videoEnabled = json.optBoolean("videoEnabled", true),
            screenSharing = json.optBoolean("screenSharing", false),
            handRaised = json.optBoolean("handRaised", false)
        )

        fun parseJoinRequest(json: JSONObject): JoinRequest = JoinRequest(
            participantId = json.getString("participantId"),
            userId = json.optString("userId", ""),
            name = json.optString("name", "Guest"),
            email = json.optString("email", ""),
            requestedAt = json.optLong("requestedAt", System.currentTimeMillis())
        )

        fun parsePdfDoc(json: JSONObject): PdfDocumentMeta = PdfDocumentMeta(
            docId = json.getString("docId"),
            fileName = json.optString("fileName", "document.pdf"),
            pageCount = json.optInt("pageCount", 1),
            currentPage = json.optInt("currentPage", 1),
            uploadedById = json.optString("uploadedById", ""),
            uploadedByName = json.optString("uploadedByName", "Host"),
            uploadedAt = json.optLong("uploadedAt", System.currentTimeMillis())
        )

        fun parseStroke(json: JSONObject): PdfStroke {
            val ptsArr = json.optJSONArray("points") ?: JSONArray()
            val pts = ArrayList<NormalizedPoint>(ptsArr.length())
            for (i in 0 until ptsArr.length()) {
                val p = ptsArr.optJSONObject(i) ?: continue
                pts.add(
                    NormalizedPoint(
                        x = p.optDouble("x", 0.0).toFloat(),
                        y = p.optDouble("y", 0.0).toFloat()
                    )
                )
            }
            return PdfStroke(
                id = json.getString("id"),
                docId = json.getString("docId"),
                page = json.optInt("page", 1),
                tool = json.optString("tool", "pencil"),
                color = json.optString("color", "#ef4444"),
                width = json.optDouble("width", 0.0045).toFloat(),
                points = pts,
                authorId = json.optString("authorId", ""),
                authorName = json.optString("authorName", "Guest"),
                createdAt = json.optLong("createdAt", System.currentTimeMillis())
            )
        }

        fun strokeToJson(s: PdfStroke): JSONObject {
            val pts = JSONArray()
            for (pt in s.points) {
                pts.put(JSONObject().put("x", pt.x.toDouble()).put("y", pt.y.toDouble()))
            }
            return JSONObject().apply {
                put("id", s.id)
                put("docId", s.docId)
                put("page", s.page)
                put("tool", s.tool)
                put("color", s.color)
                put("width", s.width.toDouble())
                put("points", pts)
                put("authorId", s.authorId)
                put("authorName", s.authorName)
                put("createdAt", s.createdAt)
            }
        }

        fun parseChatMessage(json: JSONObject): ChatMessage = ChatMessage(
            id = json.getString("id"),
            senderId = json.optString("senderId", ""),
            senderName = json.optString("senderName", "Guest"),
            text = json.optString("text", ""),
            timestamp = json.optLong("timestamp", System.currentTimeMillis())
        )

        fun parseSnapshot(json: JSONObject): SseSnapshot {
            val peersArr = json.optJSONArray("peers") ?: JSONArray()
            val peers = (0 until peersArr.length()).mapNotNull { i ->
                peersArr.optJSONObject(i)?.let { parseParticipant(it) }
            }

            val pdfObj = json.optJSONObject("pdfState")
            val doc = pdfObj?.optJSONObject("doc")?.let { parsePdfDoc(it) }
            val strokesArr = pdfObj?.optJSONArray("strokes") ?: JSONArray()
            val strokes = (0 until strokesArr.length()).mapNotNull { i ->
                strokesArr.optJSONObject(i)?.let { parseStroke(it) }
            }

            val chatArr = json.optJSONArray("chat") ?: JSONArray()
            val chat = (0 until chatArr.length()).mapNotNull { i ->
                chatArr.optJSONObject(i)?.let { parseChatMessage(it) }
            }

            val reqArr = json.optJSONArray("pendingRequests") ?: JSONArray()
            val reqs = (0 until reqArr.length()).mapNotNull { i ->
                reqArr.optJSONObject(i)?.let { parseJoinRequest(it) }
            }

            return SseSnapshot(peers, doc, strokes, chat, reqs)
        }
    }
}
