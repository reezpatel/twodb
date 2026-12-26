package io.twodb.cord

import android.annotation.SuppressLint
import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.media.*
import android.os.Build
import android.util.Log
import io.twodb.kit.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import java.io.File
import java.io.IOException

/** What records. Tests make one up. */
interface Microphone {
    /** It may throw anything, e.g. if another app has the microphone. */
    fun start(to: File)
    /** The loudest moment since the last question, from 0 to 1. */
    fun level(): Float
    fun stop()
}
class PhoneMicrophone(private val context: Context) : Microphone {
    private var r: MediaRecorder? = null
    @SuppressLint("MissingPermission") // The screen asks for it first.
    override fun start(to: File) {
        @Suppress("DEPRECATION") val new = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()
        r = new
        new.setAudioSource(MediaRecorder.AudioSource.VOICE_RECOGNITION)
        // What every browser and phone plays.
        new.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
        new.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
        new.setAudioEncodingBitRate(32_000)
        new.setAudioSamplingRate(44_100)
        new.setOutputFile(to)
        new.prepare()
        new.start()
    }
    override fun level() = (r?.maxAmplitude ?: 0) / 32767f
    override fun stop() { try { r?.stop() } finally { r?.release(); r = null } }
}

/** A voice message that is being recorded. */
class Recorder(private val mic: Microphone, private val files: Files, private val scope: CoroutineScope, private val now: () -> Long = System::currentTimeMillis) {
    data class Now(val millis: Long, val loudness: List<Float>)
    val state = MutableStateFlow<Now?>(null)
    private class Running(val file: File, val begun: Long, val levels: MutableList<Float>, val job: Job)
    private var running: Running? = null

    /** False if the microphone cannot be used. */
    fun start(): Boolean {
        if (running != null) return true
        val file = files.new("m4a")
        try { mic.start(file) } catch (e: Exception) { Log.i(LOG, "microphone: $e"); end(); file.delete(); return false }
        val levels = mutableListOf<Float>()
        val begun = now()
        state.value = Now(0, emptyList())
        running = Running(file, begun, levels, scope.launch {
            while (true) {
                delay(100)
                levels += mic.level()
                state.value = Now(now() - begun, levels.takeLast(80))
                // The recording stays as it is, to be sent or not.
                if (now() - begun > LONGEST) { end(); return@launch }
            }
        })
        return true
    }
    private var ended = false
    private fun end() { if (!ended) { ended = true; try { mic.stop() } catch (e: RuntimeException) { Log.i(LOG, "microphone: $e") } } }
    /** Nothing if it was too short to hear anything. */
    fun finish(): NewFile? {
        val r = running ?: return null
        val millis = minOf(LONGEST, now() - r.begun)
        r.job.cancel()
        end()
        reset()
        if (millis < 500 || r.file.length() == 0L) { r.file.delete(); return null }
        return NewFile(Ids.new(), r.file.path, "Recording.m4a", "audio/mp4", r.file.length(), millis = millis, preview = Previews.loudness(r.levels))
    }
    fun cancel() { val r = running ?: return; r.job.cancel(); end(); reset(); r.file.delete() }
    private fun reset() { running = null; ended = false; state.value = null }
    companion object { const val LONGEST = 30 * 60_000L }
}

/** The bytes of an encrypted file for the players of Android. */
class BridgeSource(private val f: FileBridge) : MediaDataSource() {
    override fun getSize() = f.size
    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        if (size == 0) return 0
        val some = try { f.read(position, size) } catch (e: BridgeException) { throw IOException(e) }
        if (some.isEmpty()) return -1
        some.copyInto(buffer, offset)
        return some.size
    }
    override fun close() = f.close()
}

/** Plays voice messages, one at a time. Held to the ear, it is only heard there. */
class Player(private val context: Context, private val w: WorkspaceBridge, private val scope: CoroutineScope) {
    data class Now(val id: String, val playing: Boolean, val at: Long, val length: Long, val fast: Boolean = false, val loading: Boolean = false)
    val state = MutableStateFlow<Now?>(null)
    private var player: MediaPlayer? = null
    private var job: Job? = null
    private val audio = context.getSystemService(AudioManager::class.java)
    private val sensors = context.getSystemService(SensorManager::class.java)
    private val voice = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(voice).setOnAudioFocusChangeListener { if (it < 0) scope.launch(Dispatchers.Main) { pause() } }.build()
    private val ear = object : SensorEventListener {
        override fun onSensorChanged(e: SensorEvent) {
            val near = e.values[0] < minOf(5f, e.sensor.maximumRange)
            val wanted = if (near) audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE } else null
            player?.setPreferredDevice(wanted)
        }
        override fun onAccuracyChanged(s: Sensor?, a: Int) {}
    }

    /** Plays or pauses it. [wrong] says why it cannot be played. */
    fun press(a: Attachment, wrong: (String) -> Unit) {
        val now = state.value
        if (now?.id == a.id && !now.loading) { if (now.playing) pause() else resume(); return }
        stop()
        val at = a.at ?: return
        state.value = Now(a.id, false, 0, a.millis ?: 0, loading = true)
        job = scope.launch(Dispatchers.Main) {
            val p = MediaPlayer()
            try {
                val source = BridgeSource(w.openFile(at.table, listOf(at.key), at.file, "original"))
                player = p
                p.setAudioAttributes(voice)
                p.setDataSource(source)
                withContext(Dispatchers.IO) { p.prepare() }
                p.setOnCompletionListener { stop() }
                state.value = Now(a.id, false, 0, p.duration.toLong().takeIf { it > 0 } ?: a.millis ?: 0)
                resume()
            } catch (e: BridgeException) { stop(); wrong(e.reason)
            } catch (e: IOException) { Log.i(LOG, "voice: $e"); stop(); wrong("This recording cannot be played.")
            } catch (e: IllegalStateException) { Log.i(LOG, "voice: $e"); stop() }
        }
    }
    private fun resume() {
        val p = player ?: return
        audio.requestAudioFocus(focus)
        p.start()
        sensors?.getDefaultSensor(Sensor.TYPE_PROXIMITY)?.let { sensors.registerListener(ear, it, SensorManager.SENSOR_DELAY_NORMAL) }
        state.value = state.value?.copy(playing = true)
        job = scope.launch(Dispatchers.Main) { while (true) { state.value = state.value?.copy(at = p.currentPosition.toLong()); delay(100) } }
    }
    fun pause() {
        job?.cancel()
        quiet()
        if (state.value?.playing == true) player?.pause()
        state.value = state.value?.copy(playing = false)
    }
    private fun quiet() { audio.abandonAudioFocusRequest(focus); sensors?.unregisterListener(ear) }
    fun seek(id: String, part: Float) { val now = state.value; if (now?.id == id && !now.loading) { val to = (now.length * part.coerceIn(0f, 1f)).toLong(); player?.seekTo(to.toInt()); state.value = now.copy(at = to) } }
    fun faster() { val now = state.value ?: return; val p = player ?: return; if (now.playing) { p.playbackParams = p.playbackParams.setSpeed(if (now.fast) 1f else 1.6f); state.value = now.copy(fast = !now.fast) } }
    fun stop() { job?.cancel(); job = null; quiet(); player?.release(); player = null; state.value = null }
}
