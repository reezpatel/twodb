package io.twodb.cord.ui

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.content.MediaType
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.content.consume
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import io.twodb.cord.*
import io.twodb.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Puts files into the draft, one after the other, so that a phone with little memory can do it. */
@Composable
fun rememberAddFiles(place: Place): (List<Uri>, Boolean) -> Unit {
    val c = cord
    val toasts = LocalToasts.current
    val adding = c.adding
    return { uris, smaller ->
        c.scope.launchCatching({ toasts.wrong(it) }) {
            for (u in uris) {
                if (c.store.draft(place.key).files.size >= MOST_FILES) { toasts.say("A message can have up to $MOST_FILES files."); break }
                adding.value += 1
                try { val f = c.files.take(u, smaller); c.store.setDraft(place.key) { it.copy(files = it.files + f) } } catch (e: NoFile) { toasts.say(e.reason) } finally { adding.value -= 1 }
            }
        }
    }
}

/** Where messages are written. */
@Composable
fun Composer(talk: Talk, chat: ChatInfo, focus: FocusRequester) {
    val c = cord
    val place = talk.place
    val drafts by c.store.drafts.collectAsState()
    val draft = drafts[place.key] ?: Draft()
    val adding by c.adding.collectAsState()
    val text = rememberTextFieldState(draft.text)
    var emoji by rememberSaveable { mutableStateOf(false) }
    var attach by rememberSaveable { mutableStateOf(false) }
    val recorder = rememberRecorder()
    val recording by recorder.state.collectAsState()
    var locked by rememberSaveable { mutableStateOf(false) }
    val toasts = LocalToasts.current
    val addFiles = rememberAddFiles(place)

    KeepTogether(text, { c.store.drafts.map { it[place.key]?.text.orEmpty() } }, talk::type)
    LaunchedEffect(draft.editing?.message?.id, draft.quote?.message?.id) { if (draft.editing != null || draft.quote != null) focus.requestFocus() }

    fun finish(send: Boolean) { locked = false; if (!send) recorder.cancel() else { val f = recorder.finish(); if (f == null) toasts.say("The recording was too short.") else talk.sendVoice(f) } }
    val names = remember(chat.members, c.store.known.collectAsState().value.people) { talk.names(chat) }
    val about = draft.editing ?: draft.quote
    Column(Modifier.fillMaxWidth().background(look.paper)) {
        HorizontalDivider(color = look.outline)
        Suggestions(text, names)
        if (about != null) QuoteBox(
            if (draft.editing != null) "Changing your message" else if (about.message.sender_id == c.store.me) "You" else c.store.nameOf(about.message.sender_id), oneLine(about, c.store::nameOf).ifEmpty { "File" },
            if (draft.editing != null) look.ink else toneOf(about.message.sender_id), Modifier.padding(start = 8.dp, end = 8.dp, top = 8.dp).fillMaxWidth(),
        ) { IconButton(if (draft.editing != null) "Stop changing" else "Without the quote", Icons.X, { if (draft.editing != null) talk.stopEditing() else talk.dropQuote() }) }
        if (draft.files.isNotEmpty() || adding > 0) Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            for (f in draft.files) key(f.id) { DraftFile(f) { c.store.setDraft(place.key) { d -> d.copy(files = d.files - f) } } }
            if (adding > 0) CircularProgressIndicator(Modifier.size(24.dp).semantics { contentDescription = "Preparing the files" }, look.muted, strokeWidth = 2.dp)
        }
        Row(Modifier.fillMaxWidth().padding(4.dp), verticalAlignment = Alignment.Bottom) {
            if (recording != null) Recording(recording!!, locked, Modifier.weight(1f), { finish(false) }) else {
                IconButton("Emoji", Icons.Smile, { emoji = true })
                Box(Modifier.weight(1f).padding(vertical = 4.dp).background(look.level4, RoundedCornerShape(20.dp)).border(1.dp, look.outline, RoundedCornerShape(20.dp)).padding(horizontal = 14.dp, vertical = 10.dp)) {
                    val label = if (place.thread != null) "Reply in this thread" else "Write a message"
                    BasicTextField(
                        text, Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = label }.contentReceiver { got ->
                            // A picture from the keyboard or the clipboard.
                            if (draft.editing != null || !got.hasMedia()) got else got.consume { item -> item.uri?.let { addFiles(listOf(it), true); true } ?: false }
                        },
                        textStyle = MaterialTheme.typography.bodyLarge.copy(color = look.ink), keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences), lineLimits = TextFieldLineLimits.MultiLine(1, 6), cursorBrush = SolidColor(look.ionDeep),
                        decorator = { field -> if (text.text.isEmpty()) Text(if (draft.editing != null) "Change the message" else if (place.thread != null) "Reply…" else "Message", Modifier.clearAndSetSemantics {}, look.muted, style = MaterialTheme.typography.bodyLarge); field() },
                    )
                }
                if (draft.editing == null) IconButton("Attach files", Icons.Paperclip, { attach = true })
            }
            if (recording != null && locked) IconButton("Send", Icons.Send, { finish(true) }, solid = true)
            else if (recording == null && (talk.ready(draft) || draft.editing != null)) IconButton(if (draft.editing != null) "Save" else "Send", if (draft.editing != null) Icons.Check else Icons.Send, { talk.type(text.text.toString()); talk.send(chat) }, enabled = adding == 0 && talk.ready(draft), solid = true)
            else RecordButton(recorder, recording != null, { locked = true }, ::finish)
        }
        if (place.thread != null && draft.editing == null) CheckRow("Also send to the chat", draft.also, { on -> c.store.setDraft(place.key) { it.copy(also = on) } }, Modifier.padding(horizontal = 12.dp))
    }
    if (emoji) EmojiSheet({ emoji = false }) { e -> emoji = false; text.edit { val at = selection; replace(at.min, at.max, e); selection = TextRange(at.min + e.length) } }
    if (attach) AttachSheet({ attach = false }, addFiles)
}
/**
 * The field and its draft are the same text. The draft changes by itself when a message is sent or edited. What the field itself has written comes back
 * a moment later, when more was typed already; it must not replace that.
 */
@Composable
fun KeepTogether(field: TextFieldState, draft: () -> Flow<String>, write: (String) -> Unit) {
    LaunchedEffect(field) {
        val own = ArrayDeque<String>()
        launch {
            draft().distinctUntilChanged().collect { d ->
                val i = own.indexOf(d)
                if (i >= 0) repeat(i + 1) { own.removeFirst() } else if (d != field.text.toString()) { own.clear(); field.setTextAndPlaceCursorAtEnd(d) }
            }
        }
        snapshotFlow { field.text.toString() }.drop(1).collect { if (own.size > 200) own.removeFirst(); own.addLast(it); write(it) }
    }
}
private fun androidx.compose.foundation.content.TransferableContent.hasMedia() = clipMetadata.clipDescription.hasMimeType("image/*") || clipMetadata.clipDescription.hasMimeType("video/*")

/** Names while an `@` is written. */
@Composable
private fun Suggestions(text: TextFieldState, names: List<String>) {
    val s = text.selection
    val (at, found) = (if (s.collapsed && s.start > 0) mentionAt(text.text.toString(), s.start, names) else null) ?: return
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp).semantics { contentDescription = "Whom to mention" }, Arrangement.spacedBy(6.dp)) {
        for (n in found) Text("@$n", Modifier.minimumInteractiveComponentSize().clip(CircleShape).background(look.level4).clickable { text.edit { replace(at, s.start, "@$n "); selection = TextRange(at + n.length + 2) } }.padding(horizontal = 12.dp, vertical = 8.dp), style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun DraftFile(f: NewFile, onRemove: () -> Unit) = Row(Modifier.clip(RoundedCornerShape(10.dp)).background(look.level4).border(1.dp, look.outline, RoundedCornerShape(10.dp)), verticalAlignment = Alignment.CenterVertically) {
    val picture by produceState(blurred(f.preview), f.path) { if (isPicture(f.kind)) withContext(Dispatchers.IO) { Pictures.decode(java.nio.ByteBuffer.wrap(java.io.File(f.path).readBytes()), 200) }?.let { value = it.asImageBitmap() } }
    picture?.let { Image(it, null, Modifier.size(56.dp), contentScale = ContentScale.Crop) } ?: Icon(Icons.File, null, Modifier.padding(start = 12.dp).size(20.dp), tint = look.muted)
    Column(Modifier.widthIn(max = 140.dp).padding(start = 10.dp)) {
        Text(f.name, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
        Text(sizeText(f.size), color = look.muted, style = MaterialTheme.typography.bodySmall)
    }
    IconButton("Remove ${f.name}", Icons.X, onRemove)
}

/** Where files come from. None of it needs a permission: the user chooses in apps of the system. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AttachSheet(onClose: () -> Unit, add: (List<Uri>, Boolean) -> Unit) {
    val c = cord
    val toasts = LocalToasts.current
    // The camera app may need so much memory that this one ends meanwhile.
    var taken by rememberSaveable { mutableStateOf<Uri?>(null) }
    val media = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(MOST_FILES)) { if (it.isNotEmpty()) add(it, true); onClose() }
    val any = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { if (it.isNotEmpty()) add(it, false); onClose() }
    val photo = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok -> taken?.takeIf { ok }?.let { add(listOf(it), true) }; onClose() }
    val film = rememberLauncherForActivityResult(ActivityResultContracts.CaptureVideo()) { ok -> taken?.takeIf { ok }?.let { add(listOf(it), true) }; onClose() }
    fun begin(work: () -> Unit) = try { work() } catch (_: ActivityNotFoundException) { toasts.say("This phone has no app for it."); onClose() }
    ModalBottomSheet(onClose, containerColor = look.level3) {
        Column(Modifier.padding(horizontal = 12.dp).navigationBarsPadding()) {
            OpenRow("Pictures and videos", { begin { media.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) } }, media = { Icon(Icons.Image, null) }, text = "Made smaller before they are sent")
            OpenRow("Take a picture", { begin { c.files.camera("jpg").let { taken = it; photo.launch(it) } } }, media = { Icon(Icons.Camera, null) })
            OpenRow("Record a video", { begin { c.files.camera("mp4").let { taken = it; film.launch(it) } } }, media = { Icon(Icons.Video, null) })
            OpenRow("Files", { begin { any.launch(arrayOf("*/*")) } }, media = { Icon(Icons.File, null) }, text = "Sent as they are")
        }
    }
}

//== Voice messages
@Composable
private fun rememberRecorder(): Recorder { val c = cord; val r = remember(c) { Recorder(c.microphone(), c.files, c.scope) }; DisposableEffect(r) { onDispose { r.cancel() } }; return r }

@Composable
private fun Recording(now: Recorder.Now, locked: Boolean, modifier: Modifier, onCancel: () -> Unit) = Row(modifier.heightIn(min = 48.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
    if (locked) IconButton("Throw the recording away", Icons.Trash2, onCancel, tint = look.danger) else Icon(Icons.Mic, null, Modifier.padding(start = 12.dp).size(18.dp), tint = look.danger)
    Text(clock(now.millis), Modifier.semantics { contentDescription = "Recording, ${clock(now.millis)}" })
    if (locked) Loudness(List(40) { now.loudness.getOrElse(now.loudness.size - 40 + it) { 0f }.let { v -> (v * 2).coerceAtMost(1f) } }, 1f, Modifier.weight(1f).height(28.dp))
    else Text("Slide to cancel, up to lock", Modifier.weight(1f), look.muted, style = MaterialTheme.typography.bodySmall, maxLines = 2)
}
/** Hold to record, slide to cancel, up to lock. A short press locks at once, which also works with a screen reader. */
@Composable
private fun RecordButton(r: Recorder, on: Boolean, lock: () -> Unit, finish: (Boolean) -> Unit) {
    val context = LocalContext.current
    val toasts = LocalToasts.current
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) toasts.say("Press again to record.") else toasts.say("Without the microphone there are no voice messages. Everything else works. It can be allowed in the settings of the phone.") }
    fun begin(): Boolean {
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) { ask.launch(Manifest.permission.RECORD_AUDIO); return false }
        return r.start().also { if (!it) toasts.say("The microphone cannot be used now.") }
    }
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val (doLock, doFinish) = rememberUpdatedState(lock) to rememberUpdatedState(finish)
    Box(
        Modifier.size(48.dp).semantics { contentDescription = "Record a voice message"; role = Role.Button; onClick("Record") { if (begin()) doLock.value(); true } }.pointerInput(rtl) {
            awaitEachGesture {
                val down = awaitFirstDown()
                down.consume()
                if (!begin()) return@awaitEachGesture
                val since = down.uptimeMillis
                while (true) {
                    val e = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: run { doFinish.value(false); return@awaitEachGesture }
                    e.consume()
                    val x = (e.position.x - down.position.x).let { if (rtl) -it else it }
                    if (x < -90.dp.toPx()) { doFinish.value(false); return@awaitEachGesture }
                    if (e.position.y - down.position.y < -70.dp.toPx()) { doLock.value(); return@awaitEachGesture }
                    if (!e.pressed) { if (e.uptimeMillis - since < 350) doLock.value() else doFinish.value(true); return@awaitEachGesture }
                }
            }
        },
        contentAlignment = Alignment.Center,
    ) { Box(Modifier.size(if (on) 46.dp else 40.dp).background(if (on) look.danger else androidx.compose.ui.graphics.Color.Transparent, CircleShape), contentAlignment = Alignment.Center) { Icon(Icons.Mic, null, Modifier.size(20.dp), tint = if (on) look.onDanger else look.ink) } }
}
