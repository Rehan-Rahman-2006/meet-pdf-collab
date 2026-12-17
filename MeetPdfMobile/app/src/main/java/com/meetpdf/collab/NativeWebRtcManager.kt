package com.meetpdf.collab

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjection
import androidx.core.content.ContextCompat
import org.json.JSONObject
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.Camera2Enumerator
import org.webrtc.CameraVideoCapturer
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.RtpSender
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoCapturer
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import java.util.concurrent.ConcurrentHashMap

class NativeWebRtcManager(
    private val context: Context,
    private val onSendSignal: (targetId: String, signalJson: JSONObject) -> Unit,
    private val onLocalParticipantId: () -> String,
    private val onRemoteVideoTrack: (peerId: String, isScreen: Boolean, track: VideoTrack?) -> Unit
) {
    @Volatile private var eglCreated = false
    val eglBase: EglBase by lazy {
        eglCreated = true
        EglBase.create()
    }

    private val factory: PeerConnectionFactory by lazy {
        PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(context)
                .createInitializationOptions()
        )
        val encoderFactory = DefaultVideoEncoderFactory(eglBase.eglBaseContext, true, true)
        val decoderFactory = DefaultVideoDecoderFactory(eglBase.eglBaseContext)
        PeerConnectionFactory.builder()
            .setVideoEncoderFactory(encoderFactory)
            .setVideoDecoderFactory(decoderFactory)
            .createPeerConnectionFactory()
    }
    private val peerConnections = ConcurrentHashMap<String, PeerConnection>()
    private val screenSenders = ConcurrentHashMap<String, RtpSender>()

    private var cameraCapturer: CameraVideoCapturer? = null
    private var camTextureHelper: SurfaceTextureHelper? = null
    private var videoSource: VideoSource? = null
    private var audioSource: AudioSource? = null

    private var screenCapturer: VideoCapturer? = null
    private var screenTextureHelper: SurfaceTextureHelper? = null
    private var screenSource: VideoSource? = null

    @Volatile var localVideoTrack: VideoTrack? = null
        private set
    @Volatile var localAudioTrack: AudioTrack? = null
        private set
    @Volatile var localScreenTrack: VideoTrack? = null
        private set
    @Volatile var isFrontCamera: Boolean = true
        private set

    private fun hasPerm(permission: String): Boolean =
        ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

    fun startLocalMedia(audioEnabled: Boolean, videoEnabled: Boolean) {
        if (hasPerm(Manifest.permission.RECORD_AUDIO)) {
            if (localAudioTrack == null) {
                val audioConstraints = MediaConstraints()
                audioSource = factory.createAudioSource(audioConstraints)
                localAudioTrack = factory.createAudioTrack("ARDAMSa0", audioSource).apply {
                    setEnabled(audioEnabled)
                }
            } else {
                localAudioTrack?.setEnabled(audioEnabled)
            }
        }

        if (hasPerm(Manifest.permission.CAMERA)) {
            if (localVideoTrack == null) {
                val enumerator = Camera2Enumerator(context)
                val devices = enumerator.deviceNames
                val front = devices.firstOrNull { enumerator.isFrontFacing(it) }
                val back = devices.firstOrNull { enumerator.isBackFacing(it) }
                val chosen = front ?: back
                if (chosen != null) {
                    isFrontCamera = (chosen == front)
                    val capturer = enumerator.createCapturer(chosen, null)
                    if (capturer != null) {
                        cameraCapturer = capturer
                        camTextureHelper = SurfaceTextureHelper.create("CamThread", eglBase.eglBaseContext)
                        val vs = factory.createVideoSource(capturer.isScreencast)
                        videoSource = vs
                        capturer.initialize(camTextureHelper, context, vs.capturerObserver)
                        try {
                            capturer.startCapture(1280, 720, 30)
                        } catch (_: Exception) {
                            try {
                                capturer.startCapture(640, 480, 24)
                            } catch (_: Exception) {
                            }
                        }
                        localVideoTrack = factory.createVideoTrack("ARDAMSv0", vs).apply {
                            setEnabled(videoEnabled)
                        }
                    }
                }
            } else {
                localVideoTrack?.setEnabled(videoEnabled)
            }
        }
    }

    fun setAudioEnabled(enabled: Boolean) {
        localAudioTrack?.setEnabled(enabled)
    }

    fun setVideoEnabled(enabled: Boolean) {
        localVideoTrack?.setEnabled(enabled)
    }

    fun switchCamera(onDone: (Boolean) -> Unit = {}) {
        val cap = cameraCapturer ?: return
        cap.switchCamera(object : CameraVideoCapturer.CameraSwitchHandler {
            override fun onCameraSwitchDone(isFront: Boolean) {
                isFrontCamera = isFront
                onDone(isFront)
            }

            override fun onCameraSwitchError(errorDescription: String?) {}
        })
    }

    fun startScreenShare(permissionData: Intent, onStarted: () -> Unit, onStopped: () -> Unit) {
        if (localScreenTrack != null) return
        val capturer = ScreenCapturerAndroid(
            permissionData,
            object : MediaProjection.Callback() {
                override fun onStop() {
                    stopScreenShare()
                    onStopped()
                }
            }
        )
        screenCapturer = capturer
        screenTextureHelper = SurfaceTextureHelper.create("ScreenThread", eglBase.eglBaseContext)
        val vs = factory.createVideoSource(true)
        screenSource = vs
        capturer.initialize(screenTextureHelper, context, vs.capturerObserver)
        capturer.startCapture(720, 1280, 15)
        val track = factory.createVideoTrack("ARDAMSs0", vs).apply { setEnabled(true) }
        localScreenTrack = track

        for ((remoteId, pc) in peerConnections.entries) {
            val sender = pc.addTrack(track, listOf("ARDAMS_SCREEN"))
            if (sender != null) {
                screenSenders[remoteId] = sender
            }
            createOfferForPeer(remoteId)
        }
        onStarted()
    }

    fun stopScreenShare() {
        val track = localScreenTrack
        localScreenTrack = null
        try {
            screenCapturer?.stopCapture()
        } catch (_: Exception) {
        }
        try {
            screenCapturer?.dispose()
        } catch (_: Exception) {
        }
        screenCapturer = null
        try {
            screenTextureHelper?.dispose()
        } catch (_: Exception) {
        }
        screenTextureHelper = null
        try {
            screenSource?.dispose()
        } catch (_: Exception) {
        }
        screenSource = null
        try {
            track?.dispose()
        } catch (_: Exception) {
        }

        for ((remoteId, pc) in peerConnections.entries) {
            val sender = screenSenders.remove(remoteId)
            if (sender != null) {
                try {
                    pc.removeTrack(sender)
                } catch (_: Exception) {
                }
                createOfferForPeer(remoteId)
            }
        }
    }

    private fun getOrCreatePeerConnection(remoteId: String): PeerConnection? {
        peerConnections[remoteId]?.let { return it }

        val iceServers = listOf(
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer(),
            PeerConnection.IceServer.builder("stun:stun1.l.google.com:19302").createIceServer()
        )
        val rtcConfig = PeerConnection.RTCConfiguration(iceServers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        }

        val seenStreamIds = mutableListOf<String>()
        val pc = factory.createPeerConnection(rtcConfig, object : PeerConnection.Observer {
            override fun onIceCandidate(candidate: IceCandidate) {
                val candJson = JSONObject()
                    .put("candidate", candidate.sdp)
                    .put("sdpMid", candidate.sdpMid)
                    .put("sdpMLineIndex", candidate.sdpMLineIndex)
                val sig = JSONObject()
                    .put("type", "rtc-ice")
                    .put("fromId", onLocalParticipantId())
                    .put("targetId", remoteId)
                    .put("candidate", candJson)
                onSendSignal(remoteId, sig)
            }

            override fun onAddTrack(receiver: RtpReceiver?, mediaStreams: Array<out MediaStream>?) {
                val track = receiver?.track() as? VideoTrack ?: return
                val streamId = mediaStreams?.firstOrNull()?.id ?: "default"
                if (!seenStreamIds.contains(streamId)) {
                    seenStreamIds.add(streamId)
                }
                val isScreen = seenStreamIds.indexOf(streamId) > 0
                onRemoteVideoTrack(remoteId, isScreen, track)
            }

            override fun onSignalingChange(p0: PeerConnection.SignalingState?) {}
            override fun onIceConnectionChange(p0: PeerConnection.IceConnectionState?) {}
            override fun onIceConnectionReceivingChange(p0: Boolean) {}
            override fun onIceGatheringChange(p0: PeerConnection.IceGatheringState?) {}
            override fun onIceCandidatesRemoved(p0: Array<out IceCandidate>?) {}
            override fun onAddStream(p0: MediaStream?) {}
            override fun onRemoveStream(p0: MediaStream?) {}
            override fun onDataChannel(p0: DataChannel?) {}
            override fun onRenegotiationNeeded() {}
        }) ?: return null

        peerConnections[remoteId] = pc

        localAudioTrack?.let { pc.addTrack(it, listOf("ARDAMS")) }
        localVideoTrack?.let { pc.addTrack(it, listOf("ARDAMS")) }
        localScreenTrack?.let { scr ->
            val sender = pc.addTrack(scr, listOf("ARDAMS_SCREEN"))
            if (sender != null) screenSenders[remoteId] = sender
        }

        return pc
    }

    fun createOfferForPeer(remoteId: String) {
        val pc = getOrCreatePeerConnection(remoteId) ?: return
        pc.createOffer(object : SimpleSdpObserver() {
            override fun onCreateSuccess(sdp: SessionDescription?) {
                if (sdp == null) return
                pc.setLocalDescription(SimpleSdpObserver(), sdp)
                val sdpJson = JSONObject()
                    .put("type", sdp.type.canonicalForm())
                    .put("sdp", sdp.description)
                val sig = JSONObject()
                    .put("type", "rtc-offer")
                    .put("fromId", onLocalParticipantId())
                    .put("targetId", remoteId)
                    .put("sdp", sdpJson)
                onSendSignal(remoteId, sig)
            }
        }, MediaConstraints())
    }

    fun handleOffer(remoteId: String, sdpJson: JSONObject) {
        val pc = getOrCreatePeerConnection(remoteId) ?: return
        val sdp = SessionDescription(SessionDescription.Type.OFFER, sdpJson.getString("sdp"))
        pc.setRemoteDescription(object : SimpleSdpObserver() {
            override fun onSetSuccess() {
                pc.createAnswer(object : SimpleSdpObserver() {
                    override fun onCreateSuccess(ans: SessionDescription?) {
                        if (ans == null) return
                        pc.setLocalDescription(SimpleSdpObserver(), ans)
                        val ansJson = JSONObject()
                            .put("type", ans.type.canonicalForm())
                            .put("sdp", ans.description)
                        val sig = JSONObject()
                            .put("type", "rtc-answer")
                            .put("fromId", onLocalParticipantId())
                            .put("targetId", remoteId)
                            .put("sdp", ansJson)
                        onSendSignal(remoteId, sig)
                    }
                }, MediaConstraints())
            }
        }, sdp)
    }

    fun handleAnswer(remoteId: String, sdpJson: JSONObject) {
        val pc = peerConnections[remoteId] ?: return
        val sdp = SessionDescription(SessionDescription.Type.ANSWER, sdpJson.getString("sdp"))
        pc.setRemoteDescription(SimpleSdpObserver(), sdp)
    }

    fun handleIceCandidate(remoteId: String, candJson: JSONObject) {
        val pc = peerConnections[remoteId] ?: return
        val candidate = IceCandidate(
            candJson.optString("sdpMid", ""),
            candJson.optInt("sdpMLineIndex", 0),
            candJson.getString("candidate")
        )
        pc.addIceCandidate(candidate)
    }

    fun removePeer(remoteId: String) {
        screenSenders.remove(remoteId)
        peerConnections.remove(remoteId)?.close()
        onRemoteVideoTrack(remoteId, false, null)
        onRemoteVideoTrack(remoteId, true, null)
    }

    fun closeConnectionsOnly() {
        stopScreenShare()
        peerConnections.values.forEach { it.close() }
        peerConnections.clear()
        screenSenders.clear()
    }

    fun releaseAll() {
        closeConnectionsOnly()
        try { cameraCapturer?.stopCapture() } catch (_: Exception) {}
        try { cameraCapturer?.dispose() } catch (_: Exception) {}
        cameraCapturer = null
        try { camTextureHelper?.dispose() } catch (_: Exception) {}
        camTextureHelper = null
        try { videoSource?.dispose() } catch (_: Exception) {}
        videoSource = null
        try { audioSource?.dispose() } catch (_: Exception) {}
        audioSource = null
        try { localVideoTrack?.dispose() } catch (_: Exception) {}
        localVideoTrack = null
        try { localAudioTrack?.dispose() } catch (_: Exception) {}
        localAudioTrack = null
        if (eglCreated) {
            try { eglBase.release() } catch (_: Exception) {}
        }
    }

    private open class SimpleSdpObserver : SdpObserver {
        override fun onCreateSuccess(p0: SessionDescription?) {}
        override fun onSetSuccess() {}
        override fun onCreateFailure(p0: String?) {}
        override fun onSetFailure(p0: String?) {}
    }
}
