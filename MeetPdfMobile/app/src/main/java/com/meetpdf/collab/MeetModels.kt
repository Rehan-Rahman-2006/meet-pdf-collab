package com.meetpdf.collab

enum class AnnotationTool {
    POINTER,
    PENCIL,
    HIGHLIGHTER,
    ERASER
}

data class AuthUser(
    val sub: String,
    val email: String,
    val name: String,
    val provider: String = "dev"
)

data class JoinRequest(
    val participantId: String,
    val userId: String,
    val name: String,
    val email: String,
    val requestedAt: Long
)

data class NormalizedPoint(
    val x: Float,
    val y: Float
)

data class PdfStroke(
    val id: String,
    val docId: String,
    val page: Int,
    val tool: String, // "pencil" | "highlighter"
    val color: String,
    val width: Float,
    val points: List<NormalizedPoint>,
    val authorId: String,
    val authorName: String,
    val createdAt: Long
)

data class PdfDocumentMeta(
    val docId: String,
    val fileName: String,
    val pageCount: Int,
    val currentPage: Int,
    val uploadedById: String,
    val uploadedByName: String,
    val uploadedAt: Long
)

data class ParticipantState(
    val id: String,
    val userId: String? = null,
    val name: String,
    val isHost: Boolean = false,
    val isLocal: Boolean = false,
    val audioEnabled: Boolean = true,
    val videoEnabled: Boolean = true,
    val screenSharing: Boolean = false,
    val handRaised: Boolean = false,
    val isSpeaking: Boolean = false
)

data class ChatMessage(
    val id: String,
    val senderId: String,
    val senderName: String,
    val text: String,
    val timestamp: Long
)

data class ReactionBurst(
    val id: String,
    val senderId: String,
    val senderName: String,
    val emoji: String,
    val timestamp: Long
)

data class CaptionLine(
    val id: String,
    val senderId: String,
    val senderName: String,
    val text: String,
    val timestamp: Long
)

data class RemoteCursor(
    val participantId: String,
    val participantName: String,
    val page: Int,
    val x: Float,
    val y: Float,
    val color: String,
    val updatedAt: Long
)
