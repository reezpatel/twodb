package io.twodb.twochat.native

import android.content.Context
import io.livekit.android.LiveKit
import io.livekit.android.events.RoomEvent
import io.livekit.android.events.collect
import io.livekit.android.renderer.SurfaceViewRenderer
import io.livekit.android.room.Room
import io.livekit.android.room.track.Track
import io.livekit.android.room.track.VideoTrack
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Process-scoped LiveKit connection; no WebView/Activity owns media lifetime. */
class CallController(private val context: Context, private val api: TwoChatApi) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private var room: Room? = null
  private var eventJob: kotlinx.coroutines.Job? = null
  private var refreshJob: kotlinx.coroutines.Job? = null
  var callId: String? = null; private set
  var channelId: String? = null; private set
  var callerName: String = "TwoChat"
  var video: Boolean = true; private set
  var onEvent: ((String, JSONObject) -> Unit)? = null

  fun connect(session: JSONObject) {
    if (room != null || session.optBoolean("pending", false)) return
    callId = session.getString("callId"); channelId = session.getString("channelId"); video = session.optBoolean("video", true)
    val nativeRoom = LiveKit.create(context); room = nativeRoom
    eventJob = scope.launch {
      nativeRoom.events.collect { event -> when (event) {
        is RoomEvent.Connected -> emit("connected")
        is RoomEvent.Reconnecting -> emit("reconnecting")
        is RoomEvent.Reconnected -> emit("connected")
        is RoomEvent.Disconnected -> { emit("ended"); cleanup() }
        is RoomEvent.FailedToConnect -> { emit("failed", JSONObject().put("message", event.error.message ?: "connection failed")); cleanup() }
        is RoomEvent.TrackSubscribed -> CallActivity.current?.attach(event.track)
        else -> Unit
      } }
    }
    scope.launch {
      try {
        emit("connecting"); CallService.start(context, callId!!, callerName)
        nativeRoom.connect(session.getString("livekitUrl"), session.getString("token"))
        nativeRoom.localParticipant.setMicrophoneEnabled(true); nativeRoom.localParticipant.setCameraEnabled(video)
        scheduleRefresh(isoMillis(session.getString("tokenExpiresAt")))
      } catch (error: Exception) { emit("failed", JSONObject().put("message", error.message ?: "connection failed")); cleanup() }
    }
  }
  fun setMuted(muted: Boolean) { scope.launch { room?.localParticipant?.setMicrophoneEnabled(!muted) } }
  fun setCamera(enabled: Boolean) { video = enabled; scope.launch { room?.localParticipant?.setCameraEnabled(enabled) } }
  fun disconnect() {
    val channel = channelId
    room?.disconnect(); cleanup()
    if (channel != null) scope.launch(Dispatchers.IO) { runCatching { api.call("/channels/$channel/call", "DELETE", JSONObject()) } }
  }
  private fun cleanup() {
    eventJob?.cancel(); refreshJob?.cancel(); room?.release(); room = null
    callId?.let { CallService.stop(context, it) }; emit("ended"); callId = null; channelId = null
  }
  private fun scheduleRefresh(expiresAt: Long) {
    refreshJob?.cancel()
    refreshJob = scope.launch {
      delay((expiresAt - System.currentTimeMillis() - 120_000).coerceAtLeast(10_000))
      try {
        val channel = channelId ?: return@launch
        val next = api.call("/channels/$channel/call/join", "POST", JSONObject().put("video", video))
        // A new token does not reconnect media; LiveKit's active session remains valid.
        // Refresh is used after a reconnect, not to mutate an established peer connection.
        scheduleRefresh(isoMillis(next.getString("tokenExpiresAt")))
      } catch (_: Exception) { /* LiveKit retry events handle transient failures. */ }
    }
  }
  fun attachLocal(renderer: SurfaceViewRenderer) {
    room?.initVideoRenderer(renderer)
    (room?.localParticipant?.getTrackPublication(Track.Source.CAMERA)?.track as? VideoTrack)?.addRenderer(renderer)
  }
  fun attachRemote(renderer: SurfaceViewRenderer) {
    room?.initVideoRenderer(renderer)
    room?.remoteParticipants?.values?.forEach { participant -> participant.videoTrackPublications.mapNotNull { (_, pub) -> pub.track as? VideoTrack }.firstOrNull()?.addRenderer(renderer) }
  }
  private fun emit(state: String, data: JSONObject = JSONObject()) {
    data.put("state", state).put("callId", callId).put("channelId", channelId); onEvent?.invoke("callState", data)
    if (state == "connected") CallActivity.present(context)
  }
  companion object {
    @Volatile var instance: CallController? = null
    fun get(context: Context): CallController = instance ?: synchronized(this) {
      instance ?: CallController(context.applicationContext, TwoChatApi(SessionStore(context.applicationContext))).also { instance = it }
    }
  }
}
private fun isoMillis(value: String): Long = java.time.Instant.parse(value).toEpochMilli()

