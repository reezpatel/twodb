package io.twodb.engage.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import io.twodb.engage.*
import io.twodb.kit.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.decodeFromJsonElement

/** A file that is not on the phone yet, or not even taken out of its mail. */
@Serializable data class FileToSave(val name: String, val kind: String, /** attachment, original, sms */ val what: String, val of: String, val id: String = "", val file: String = "")
fun Attachment.toSave() = FileToSave(name, kind, "attachment", message_id, id)
fun Message.toSave() = FileToSave(subject.ifBlank { "Mail" }.take(80) + ".eml", "message/rfc822", "original", id)
fun SmsFile.toSave() = FileToSave("mms." + kind.substringAfter('/').takeWhile(Char::isLetterOrDigit).ifEmpty { "bin" }, kind, "sms", sms_id, id, file)
/** Where it is. The server may have to take it out of the mail first. */
suspend fun Store.find(f: FileToSave): FileAt = when (f.what) {
    "attachment" -> ask<Attachment>("engage.device.attachment", "message" to js(f.of), "id" to js(f.id)).let { it.at(it.file!!) }
    "original" -> ask<Message>("engage.device.original", "id" to js(f.of)).let { FileAt("engage__message", listOf(f.of), it.original!!) }
    else -> FileAt("engage__sms_file", listOf(f.of, f.id), f.file)
}
/** Asks where to save a file, and does it. */
@Composable
fun rememberSave(): (FileToSave) -> Unit {
    val c = engage
    var waiting by rememberKept<FileToSave?> { null }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { uri ->
        val f = waiting
        waiting = null
        if (uri != null && f != null) c.act("“${f.name}” is saved.") { c.files.save(w, find(f), uri) }
    }
    return { f -> waiting = f; try { ask.launch(plainName(f.name)) } catch (_: android.content.ActivityNotFoundException) { c.say("This phone has no app to choose a place.") } }
}

@Composable
fun FileCard(name: String, kind: String, size: Long, modifier: Modifier = Modifier, busy: Boolean = false, error: String? = null, onOpen: (() -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}) =
    Row(modifier.fillMaxWidth().clip(MaterialTheme.shapes.small).background(look.level3).border(1.dp, if (error != null) look.danger else look.outline, MaterialTheme.shapes.small).then(if (onOpen == null) Modifier else Modifier.clickable(role = Role.Button, onClickLabel = "Open", onClick = onOpen)).heightIn(min = 56.dp).padding(start = 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        if (busy) CircularProgressIndicator(Modifier.size(20.dp).semantics { contentDescription = "Being attached" }, look.muted, strokeWidth = 2.dp) else Icon(if (isPicture(kind)) Icons.Image else Icons.File, null, Modifier.size(20.dp), tint = look.muted)
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            if (error != null) Hint(error, true) else if (size > 0) Hint(sizeOf(size))
        }
        actions()
    }

/** The files of a mail. Pictures open here, the others in another app. */
@Composable
fun MailFiles(files: List<Attachment>) {
    val c = engage
    val save = rememberSave()
    var open by remember { mutableStateOf<Attachment?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (f in files) FileCard(f.name, f.kind, f.size, onOpen = { if (isPicture(f.kind)) open = f else { c.act { c.files.open(w, find(f.toSave()), f.name, f.kind) } } }) { IconButton("Save ${f.name}", Icons.Download, { save(f.toSave()) }) }
    }
    open?.let { f -> PictureDialog(f.toSave(), { open = null }) { save(f.toSave()) } }
}
/** A picture over the whole screen. */
@Composable
fun PictureDialog(f: FileToSave, onClose: () -> Unit, onSave: () -> Unit) = Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
    val c = engage
    val at = rememberLive(emptyList(), f) { find(f) }
    val picture by rememberPicture(c.pictures, at.data, "large", 2048)
    var scale by remember { mutableFloatStateOf(1f) }
    var moved by remember { mutableStateOf(Offset.Zero) }
    val change = rememberTransformableState { zoom, pan, _ -> scale = (scale * zoom).coerceIn(1f, 6f); moved = if (scale == 1f) Offset.Zero else moved + pan * scale }
    Box(Modifier.fillMaxSize().background(Color.Black), Alignment.Center) {
        val p = picture
        if (at.error != null) Text(at.error, Modifier.padding(24.dp), Color.White)
        else if (p == null) CircularProgressIndicator(color = Color.White)
        else Image(p, "Picture, ${f.name}", Modifier.fillMaxSize().transformable(change).graphicsLayer(scale, scale, translationX = moved.x, translationY = moved.y), contentScale = ContentScale.Fit)
        Row(Modifier.align(Alignment.TopCenter).fillMaxWidth().background(Color.Black.copy(alpha = .5f)).statusBarsPadding().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton("Close", Icons.X, onClose, tint = Color.White)
            Text(f.name, Modifier.weight(1f), Color.White, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            IconButton("Save ${f.name}", Icons.Download, onSave, tint = Color.White)
        }
    }
}
