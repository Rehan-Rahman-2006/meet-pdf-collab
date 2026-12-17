package com.meetpdf.collab

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.PanTool
import androidx.compose.material.icons.filled.ScreenShare
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import org.webrtc.EglBase
import org.webrtc.RendererCommon
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoTrack
import kotlin.math.abs

private val TILE_AVATAR_COLORS = listOf(
    Color(0xFF1A73E8),
    Color(0xFFD93025),
    Color(0xFF188038),
    Color(0xFFE37400),
    Color(0xFF8430CE),
    Color(0xFF007B83)
)

@Composable
fun MeetVideoTile(
    participant: ParticipantState,
    videoTrack: VideoTrack?,
    eglContext: EglBase.Context,
    mirror: Boolean = false,
    isScreenShare: Boolean = false,
    compact: Boolean = false,
    modifier: Modifier = Modifier
) {
    val showVideo = if (isScreenShare) {
        videoTrack != null
    } else {
        participant.videoEnabled && videoTrack != null
    }

    val avatarColor = remember(participant.id) {
        TILE_AVATAR_COLORS[abs(participant.id.hashCode()) % TILE_AVATAR_COLORS.size]
    }
    val initials = remember(participant.name) {
        val parts = participant.name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        when {
            parts.isEmpty() -> "?"
            parts.size == 1 -> parts[0].take(2).uppercase()
            else -> "${parts.first().first()}${parts.last().first()}".uppercase()
        }
    }

    Box(
        modifier = modifier
            .clip(RoundedCornerShape(18.dp))
            .background(Color(0xFF28292C))
            .border(
                width = if (participant.isSpeaking) 2.dp else 1.dp,
                color = if (participant.isSpeaking) Color(0xFF8AB4F8) else Color(0xFF3C4043),
                shape = RoundedCornerShape(18.dp)
            ),
        contentAlignment = Alignment.Center
    ) {
        if (showVideo && videoTrack != null) {
            WebRtcSurfaceView(
                track = videoTrack,
                eglContext = eglContext,
                mirror = mirror,
                fitContain = isScreenShare,
                modifier = Modifier.fillMaxSize()
            )
        } else {
            Box(
                modifier = Modifier
                    .size(if (compact) 44.dp else 72.dp)
                    .clip(CircleShape)
                    .background(avatarColor),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = initials,
                    color = Color.White,
                    fontSize = if (compact) 15.sp else 24.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }

        // Top-left: Hand raised or screen share label
        if (participant.handRaised && !isScreenShare) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(8.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(Color(0xFFFDE047))
                    .padding(horizontal = 8.dp, vertical = 4.dp)
            ) {
                Icon(
                    Icons.Default.PanTool,
                    contentDescription = "Hand raised",
                    tint = Color(0xFF202124),
                    modifier = Modifier.size(12.dp)
                )
                if (!compact) {
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("Hand", color = Color(0xFF202124), fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        } else if (isScreenShare) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(8.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(Color(0xCC202124))
                    .padding(horizontal = 8.dp, vertical = 4.dp)
            ) {
                Icon(
                    Icons.Default.ScreenShare,
                    contentDescription = null,
                    tint = Color(0xFF8AB4F8),
                    modifier = Modifier.size(12.dp)
                )
                Spacer(modifier = Modifier.width(4.dp))
                Text("${participant.name} is presenting", color = Color.White, fontSize = 10.sp)
            }
        }

        // Top-right: Mic status
        if (!isScreenShare) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(8.dp)
                    .size(if (compact) 24.dp else 28.dp)
                    .clip(CircleShape)
                    .background(
                        if (participant.audioEnabled) Color(0x88000000) else Color(0xFFEA4335)
                    ),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = if (participant.audioEnabled) Icons.Default.Mic else Icons.Default.MicOff,
                    contentDescription = null,
                    tint = Color.White,
                    modifier = Modifier.size(if (compact) 13.dp else 15.dp)
                )
            }
        }

        // Bottom-left: Participant Name + Host Crown
        if (!isScreenShare) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(8.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(Color(0x99000000))
                    .padding(horizontal = 8.dp, vertical = 4.dp)
            ) {
                if (participant.isHost) {
                    Icon(
                        Icons.Default.Star,
                        contentDescription = "Host",
                        tint = Color(0xFFFDE047),
                        modifier = Modifier.size(11.dp)
                    )
                }
                Text(
                    text = if (participant.isLocal) "${participant.name} (You)" else participant.name,
                    color = Color.White,
                    fontSize = if (compact) 10.sp else 12.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

@Composable
fun WebRtcSurfaceView(
    track: VideoTrack,
    eglContext: EglBase.Context,
    mirror: Boolean,
    fitContain: Boolean,
    modifier: Modifier = Modifier
) {
    val attachedTrackRef = remember { mutableListOf<VideoTrack?>() }
    val rendererHolder = remember { mutableListOf<SurfaceViewRenderer?>() }

    DisposableEffect(track, mirror, fitContain) {
        onDispose {
            val renderer = rendererHolder.firstOrNull()
            val prev = attachedTrackRef.firstOrNull()
            if (renderer != null && prev != null) {
                try {
                    prev.removeSink(renderer)
                } catch (_: Exception) {
                }
            }
            if (renderer != null) {
                try {
                    renderer.release()
                } catch (_: Exception) {
                }
            }
            rendererHolder.clear()
            attachedTrackRef.clear()
        }
    }

    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            SurfaceViewRenderer(ctx).apply {
                init(eglContext, null)
                setScalingType(
                    if (fitContain) RendererCommon.ScalingType.SCALE_ASPECT_FIT
                    else RendererCommon.ScalingType.SCALE_ASPECT_FILL
                )
                setEnableHardwareScaler(true)
                setMirror(mirror)
                track.addSink(this)
                rendererHolder.clear()
                rendererHolder.add(this)
                attachedTrackRef.clear()
                attachedTrackRef.add(track)
            }
        },
        update = { view ->
            view.setMirror(mirror)
            view.setScalingType(
                if (fitContain) RendererCommon.ScalingType.SCALE_ASPECT_FIT
                else RendererCommon.ScalingType.SCALE_ASPECT_FILL
            )
            val prev = attachedTrackRef.firstOrNull()
            if (prev !== track) {
                try {
                    prev?.removeSink(view)
                } catch (_: Exception) {
                }
                track.addSink(view)
                attachedTrackRef.clear()
                attachedTrackRef.add(track)
            }
        }
    )
}
