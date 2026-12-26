package io.twodb.engage

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.util.Log
import android.util.LruCache
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import io.twodb.kit.*
import kotlinx.coroutines.*
import java.nio.ByteBuffer

/** Pictures of one workspace that are in memory. */
class Pictures(private val w: WorkspaceBridge, private val scope: CoroutineScope, most: Int = (Runtime.getRuntime().maxMemory() / 8).toInt()) {
    private val cache = object : LruCache<String, ImageBitmap>(most) { override fun sizeOf(key: String, value: ImageBitmap) = value.width * value.height * 4 }
    private val loading = HashMap<String, Deferred<ImageBitmap?>>()
    /** Not all at once: each needs memory while it is read. */
    private val few = Dispatchers.IO.limitedParallelism(3)

    private fun name(at: FileAt, version: String, side: Int) = "${at.file} $version $side"
    fun known(at: FileAt, version: String, side: Int): ImageBitmap? = cache.get(name(at, version, side))
    /** Null if it cannot be shown now, e.g. as it is not on the phone and there is no network. */
    suspend fun load(at: FileAt, version: String, side: Int): ImageBitmap? {
        val name = name(at, version, side)
        cache.get(name)?.let { return it }
        val job = synchronized(loading) {
            loading.getOrPut(name) { scope.async(few) { try { read(at, version, side)?.also { cache.put(name, it) } } finally { synchronized(loading) { loading.remove(name) } } } }
        }
        return job.await()
    }
    private suspend fun read(at: FileAt, version: String, side: Int): ImageBitmap? = bytes(w, at, version)?.let { decode(ByteBuffer.wrap(it), side)?.asImageBitmap() }
    fun forget() = cache.evictAll()

    companion object {
        private const val MOST = 60L shl 20
        suspend fun bytes(w: WorkspaceBridge, at: FileAt, version: String): ByteArray? = try { w.openFile(at.table, at.key, at.file, version).use { it.readAll(MOST) } } catch (e: BridgeException) {
            // A small one cannot be made of every picture.
            if (version != "original" && !e.offline) bytes(w, at, "original") else { Log.i(LOG, "no picture: $e"); null }
        }
        /** Never larger than [side], whatever somebody has sent. Null if it is no picture. */
        fun decode(bytes: ByteBuffer, side: Int, soft: Boolean = false): Bitmap? = try {
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(bytes)) { d, info, _ ->
                if (soft) d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                val (w, h) = info.size.width to info.size.height
                val part = side.toFloat() / maxOf(w, h)
                if (part < 1) d.setTargetSize(maxOf(1, (w * part).toInt()), maxOf(1, (h * part).toInt()))
            }
        } catch (e: java.io.IOException) { Log.i(LOG, "not a picture: $e"); null }
    }
}
/** A picture that comes when it is loaded. [again] tries once more. */
@Composable
fun rememberPicture(pictures: Pictures, at: FileAt?, version: String, side: Int, again: Any? = null): State<ImageBitmap?> =
    produceState(at?.let { pictures.known(it, version, side) }, at, version, side, again) { value = at?.let { pictures.load(it, version, side) } ?: value.takeIf { at != null } }
