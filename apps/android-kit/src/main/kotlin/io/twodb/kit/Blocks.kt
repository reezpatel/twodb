package io.twodb.kit

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** A button with only a picture. The name is for screen readers, so it is never left out. */
@Composable
fun IconButton(label: String, icon: ImageVector, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, solid: Boolean = false, tint: Color = Color.Unspecified) {
    val color = if (!enabled) look.onDisabled else if (solid) look.paper else tint.takeIf { it != Color.Unspecified } ?: look.ink
    Box(
        modifier.size(48.dp).clip(CircleShape).clickable(enabled, onClickLabel = null, role = Role.Button, onClick = onClick).semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Box(if (solid) Modifier.size(40.dp).background(if (enabled) look.ink else look.disabled, CircleShape) else Modifier.size(40.dp), contentAlignment = Alignment.Center) { Icon(icon, null, Modifier.size(20.dp), tint = color) }
    }
}

enum class Kind { Primary, Secondary, Ghost, Danger }
@Composable
fun TextButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, kind: Kind = Kind.Primary, icon: ImageVector? = null, enabled: Boolean = true, busy: Boolean = false) {
    val (back, front) = when (kind) {
        Kind.Primary -> look.ink to look.paper
        Kind.Secondary -> look.level4 to look.ink
        Kind.Ghost -> Color.Transparent to look.ink
        Kind.Danger -> Color.Transparent to look.danger
    }
    Button(
        onClick, modifier.heightIn(min = 48.dp), enabled && !busy, RoundedCornerShape(10.dp), ButtonDefaults.buttonColors(back, front, if (kind == Kind.Ghost) Color.Transparent else look.disabled, look.onDisabled),
        elevation = null, border = when (kind) { Kind.Secondary -> BorderStroke(1.dp, look.outline); Kind.Danger -> BorderStroke(1.dp, look.danger); else -> null }, contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
    ) {
        if (busy) CircularProgressIndicator(Modifier.size(16.dp), LocalContentColor.current, strokeWidth = 2.dp) else if (icon != null) Icon(icon, null, Modifier.size(18.dp))
        if (busy || icon != null) Spacer(Modifier.width(8.dp))
        Text(text, style = MaterialTheme.typography.labelLarge)
    }
}

/** A field with a name that screen readers say. */
@Composable
fun Field(
    value: String, onValue: (String) -> Unit, label: String, modifier: Modifier = Modifier, placeholder: String? = null, icon: ImageVector? = null, lines: Int = 1, error: String? = null, enabled: Boolean = true,
    showLabel: Boolean = false, keyboard: KeyboardType = KeyboardType.Text, action: ImeAction = ImeAction.Default, onAction: (() -> Unit)? = null, trailing: (@Composable () -> Unit)? = null,
) = OutlinedTextField(
    value, onValue, modifier.fillMaxWidth().semantics { if (!showLabel) contentDescription = label }, enabled = enabled, textStyle = MaterialTheme.typography.bodyLarge, singleLine = lines == 1, maxLines = lines, isError = error != null,
    label = if (showLabel) ({ Text(label) }) else null, placeholder = placeholder?.let { { Text(it, color = look.muted, maxLines = 1, overflow = TextOverflow.Ellipsis) } },
    leadingIcon = icon?.let { { Icon(it, null, Modifier.size(18.dp), tint = look.muted) } }, trailingIcon = trailing, supportingText = error?.let { { Text(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) } },
    keyboardOptions = KeyboardOptions(keyboardType = keyboard, imeAction = action), keyboardActions = KeyboardActions { onAction?.invoke() ?: defaultKeyboardAction(action) }, shape = RoundedCornerShape(10.dp),
    colors = OutlinedTextFieldDefaults.colors(focusedContainerColor = look.level4, unfocusedContainerColor = look.level3, focusedBorderColor = look.ionDeep, unfocusedBorderColor = look.outline, cursorColor = look.ionDeep),
)
@Composable
fun SearchField(value: String, onValue: (String) -> Unit, label: String, placeholder: String, modifier: Modifier = Modifier, onSearch: () -> Unit = {}) =
    Field(value, onValue, label, modifier, placeholder, Icons.Search, action = ImeAction.Search, onAction = onSearch, trailing = if (value.isEmpty()) null else ({ IconButton("Empty the field", Icons.X, { onValue("") }) }))

/** One of a few. */
@Composable
fun <T> Chips(label: String, options: List<Pair<T, String>>, value: T, onChange: (T) -> Unit, modifier: Modifier = Modifier) {
    Row(modifier.horizontalScroll(rememberScrollState()).selectableGroup().semantics { contentDescription = label }, Arrangement.spacedBy(8.dp)) {
        for ((v, name) in options) {
            val on = v == value
            Box(Modifier.heightIn(min = 48.dp).selectable(on, role = Role.RadioButton) { onChange(v) }, contentAlignment = Alignment.Center) {
                Text(name, Modifier.clip(CircleShape).background(if (on) look.ink else look.level3).border(1.dp, if (on) look.ink else look.outline, CircleShape).padding(horizontal = 14.dp, vertical = 7.dp), if (on) look.paper else look.ink, style = MaterialTheme.typography.labelLarge)
            }
        }
    }
}

@Composable
fun Empty(title: String, modifier: Modifier = Modifier, icon: ImageVector? = null, text: String? = null, action: (@Composable () -> Unit)? = null) = Column(modifier.fillMaxWidth().padding(24.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
    if (icon != null) Icon(icon, null, Modifier.size(32.dp), tint = look.muted)
    Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
    if (text != null) Text(text, color = look.muted, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
    action?.invoke()
}

/** The first letters of a name, or a picture. Only for the eyes, as the name is beside it. */
@Composable
fun Avatar(name: String, picture: ImageBitmap?, modifier: Modifier = Modifier, size: Dp = 40.dp, square: Boolean = false, online: Boolean = false) = Box(modifier.size(size).clearAndSetSemantics {}) {
    val shape: Shape = if (square) RoundedCornerShape(size / 4) else CircleShape
    if (picture != null) Image(picture, null, Modifier.fillMaxSize().clip(shape), contentScale = ContentScale.Crop)
    else Box(Modifier.fillMaxSize().clip(shape).background(look.ion.copy(alpha = .45f)), contentAlignment = Alignment.Center) {
        // Not larger with the text of the phone: it would not fit.
        Text(initials(name), color = look.ink, fontSize = with(androidx.compose.ui.platform.LocalDensity.current) { (size * 0.38f).toSp() }, lineHeight = 1.sp * size.value * .5f / androidx.compose.ui.platform.LocalDensity.current.fontScale, fontWeight = FontWeight(600), maxLines = 1)
    }
    if (online) Box(Modifier.align(Alignment.BottomEnd).size(size * .3f).background(look.paper, CircleShape).padding(2.dp).background(look.success, CircleShape))
}
fun initials(name: String): String {
    val words = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
    fun first(w: String) = w.substring(0, w.offsetByCodePoints(0, 1)).uppercase()
    return when (words.size) { 0 -> "?"; 1 -> first(words[0]); else -> first(words.first()) + first(words.last()) }
}

@Composable
fun Tag(text: String, modifier: Modifier = Modifier, strong: Boolean = false) =
    Text(text, modifier.clip(RoundedCornerShape(4.dp)).background(if (strong) look.ionDeep else look.ionDeep.copy(alpha = .15f)).padding(horizontal = 6.dp, vertical = 1.dp), if (strong) look.onIon else look.ink, style = MaterialTheme.typography.labelSmall, maxLines = 1)
@Composable
fun Count(n: Int, modifier: Modifier = Modifier, quiet: Boolean = false) = Text(
    if (n > 999) "999+" else n.toString(), modifier.clip(CircleShape).background(if (quiet) look.strongOutline else look.ionDeep).widthIn(min = 20.dp).padding(horizontal = 6.dp, vertical = 2.dp), if (quiet) look.ink else look.onIon,
    style = MaterialTheme.typography.labelSmall, textAlign = TextAlign.Center, maxLines = 1,
)

/** Something that everybody has to know, across the whole width. */
@Composable
fun Banner(text: String, modifier: Modifier = Modifier, icon: ImageVector? = null, danger: Boolean = false, action: Pair<String, () -> Unit>? = null) = Row(
    modifier.fillMaxWidth().background(look.level3).border(1.dp, look.outline).padding(start = 12.dp, end = 4.dp).heightIn(min = 48.dp).semantics(true) { liveRegion = LiveRegionMode.Polite },
    Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
) {
    if (icon != null) Icon(icon, null, Modifier.size(18.dp), tint = if (danger) look.danger else look.warning)
    Text(text, Modifier.weight(1f).padding(vertical = 8.dp), style = MaterialTheme.typography.bodyMedium)
    if (action != null) TextButton(action.first, action.second, kind = Kind.Ghost)
}

/** The top of a screen. */
@Composable
fun Head(title: String, modifier: Modifier = Modifier, about: String? = null, onBack: (() -> Unit)? = null, face: (@Composable () -> Unit)? = null, onTitle: (() -> Unit)? = null, titleLabel: String? = null, actions: @Composable RowScope.() -> Unit = {}) = Column(modifier.background(look.paper)) {
    Row(Modifier.fillMaxWidth().statusBarsPadding().heightIn(min = 60.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        if (onBack != null) IconButton("Back", Icons.ArrowLeft, onBack) else if (face == null) Spacer(Modifier.width(12.dp))
        Row((if (onTitle != null) Modifier.clip(RoundedCornerShape(10.dp)).clickable(onClickLabel = titleLabel, onClick = onTitle) else Modifier).weight(1f).padding(vertical = 6.dp, horizontal = 4.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            face?.invoke()
            Column {
                Text(title, Modifier.semantics { heading() }, style = if (about == null && face == null) MaterialTheme.typography.titleLarge else MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (about != null) Text(about, color = look.muted, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        actions()
    }
    HorizontalDivider(color = look.outline)
}

@Composable
fun Section(title: String, modifier: Modifier = Modifier, text: String? = null, action: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) = Column(modifier.fillMaxWidth().padding(vertical = 8.dp), Arrangement.spacedBy(8.dp)) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(title, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleSmall)
        action?.invoke()
    }
    if (text != null) Text(text, color = look.muted, style = MaterialTheme.typography.bodySmall)
    content()
}

/** A row that opens something. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun OpenRow(
    title: String, onOpen: () -> Unit, modifier: Modifier = Modifier, text: String? = null, lines: Int = 1, media: (@Composable () -> Unit)? = null, time: String? = null, isNew: Boolean = false, onLong: (() -> Unit)? = null, longLabel: String? = null,
    actions: (@Composable RowScope.() -> Unit)? = null,
) = Row(modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).combinedClickable(role = Role.Button, onLongClick = onLong, onLongClickLabel = longLabel, onClick = onOpen).heightIn(min = 56.dp).padding(horizontal = 12.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
    media?.invoke()
    Column(Modifier.weight(1f)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight(if (isNew) 600 else 500), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (time != null) Text(time, color = if (isNew) look.ink else look.muted, style = MaterialTheme.typography.bodySmall)
        }
        if (!text.isNullOrEmpty()) Text(text, color = look.muted, style = MaterialTheme.typography.bodyMedium, maxLines = lines, overflow = TextOverflow.Ellipsis)
    }
    actions?.invoke(this)
}

@Composable
fun SwitchRow(label: String, on: Boolean, onChange: (Boolean) -> Unit, modifier: Modifier = Modifier, hint: String? = null, enabled: Boolean = true) =
    Row(modifier.fillMaxWidth().toggleable(on, enabled = enabled, role = Role.Switch, onValueChange = onChange).heightIn(min = 48.dp).padding(vertical = 4.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyLarge)
            if (hint != null) Text(hint, color = look.muted, style = MaterialTheme.typography.bodySmall)
        }
        Switch(on, null, enabled = enabled, colors = SwitchDefaults.colors(checkedTrackColor = look.ionDeep, checkedThumbColor = look.onIon, uncheckedTrackColor = look.level3, uncheckedThumbColor = look.muted, uncheckedBorderColor = look.strongOutline))
    }

@Composable
fun CheckRow(label: String, on: Boolean, onChange: (Boolean) -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, media: (@Composable () -> Unit)? = null) =
    Row(modifier.fillMaxWidth().toggleable(on, enabled = enabled, role = Role.Checkbox, onValueChange = onChange).heightIn(min = 52.dp).padding(horizontal = 4.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        media?.invoke()
        Text(label, Modifier.weight(1f), if (enabled) look.ink else look.onDisabled, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Checkbox(on, null, enabled = enabled, colors = CheckboxDefaults.colors(checkedColor = look.ionDeep, checkmarkColor = look.onIon))
    }

/** A name and what is chosen. Pressing it shows the choices. */
@Composable
fun <T> ChooseRow(label: String, options: List<Pair<T, String>>, value: T, onChange: (T) -> Unit, modifier: Modifier = Modifier, hint: String? = null, shown: String? = null) {
    var open by remember { mutableStateOf(false) }
    val now = shown ?: options.firstOrNull { it.first == value }?.second.orEmpty()
    Row(modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "Change") { open = true }.heightIn(min = 48.dp).padding(vertical = 6.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyLarge)
            Text(now, color = look.muted, style = MaterialTheme.typography.bodyMedium)
            if (hint != null) Text(hint, color = look.muted, style = MaterialTheme.typography.bodySmall)
        }
        Icon(Icons.ChevronDown, null, Modifier.size(18.dp), tint = look.muted)
    }
    if (open) ChooseDialog(label, options, value, { open = false }) { open = false; onChange(it) }
}
@Composable
fun <T> ChooseDialog(title: String, options: List<Pair<T, String>>, value: T, onClose: () -> Unit, onChoose: (T) -> Unit) {
    var text by remember { mutableStateOf("") }
    val shown = options.filter { it.second.contains(text.trim(), ignoreCase = true) }
    AlertDialog(
        onClose, { TextButton("Cancel", onClose, kind = Kind.Ghost) }, containerColor = look.level3, title = { Text(title, style = MaterialTheme.typography.titleLarge) },
        text = {
            Column {
                if (options.size > 12) SearchField(text, { text = it }, "Search", "Search")
                androidx.compose.foundation.lazy.LazyColumn(Modifier.heightIn(max = 420.dp).selectableGroup()) {
                    items(shown.size) { i ->
                        val (v, name) = shown[i]
                        Row(Modifier.fillMaxWidth().selectable(v == value, role = Role.RadioButton) { onChoose(v) }.heightIn(min = 48.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                            RadioButton(v == value, null, colors = RadioButtonDefaults.colors(look.ionDeep))
                            Text(name, style = MaterialTheme.typography.bodyLarge)
                        }
                    }
                }
            }
        },
    )
}

/** Asks before something that cannot be undone. It stays open, with the reason, if [run] does not work. */
@Composable
fun AskDialog(title: String, text: String, submit: String, onClose: () -> Unit, danger: Boolean = true, run: suspend () -> Unit) {
    val work = rememberWork()
    AlertDialog(
        { if (!work.busy) onClose() }, { TextButton(submit, { work.go { run(); onClose() } }, kind = if (danger) Kind.Danger else Kind.Primary, busy = work.busy) },
        dismissButton = { TextButton("Cancel", onClose, kind = Kind.Ghost, enabled = !work.busy) }, containerColor = look.level3, title = { Text(title, style = MaterialTheme.typography.titleLarge) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
                Text(text, style = MaterialTheme.typography.bodyMedium)
                work.error?.let { Text(it, Modifier.semantics { liveRegion = LiveRegionMode.Assertive }, look.danger, style = MaterialTheme.typography.bodyMedium) }
            }
        },
    )
}
/** Something that takes a while: never twice at once, and its error is kept to be shown. */
class Work(private val scope: kotlinx.coroutines.CoroutineScope) {
    var busy by mutableStateOf(false); private set
    var error by mutableStateOf<String?>(null)
    fun go(work: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        scope.launchCatching({ error = it.words }) { try { work() } finally { busy = false } }
    }
}
@Composable fun rememberWork(): Work = rememberCoroutineScope().let { s -> remember { Work(s) } }

/** Entries of a menu. */
@Composable
fun MenuItem(text: String, icon: ImageVector? = null, danger: Boolean = false, enabled: Boolean = true, checked: Boolean? = null, onClick: () -> Unit) = DropdownMenuItem(
    { Text(text, style = MaterialTheme.typography.bodyLarge) }, onClick, enabled = enabled, leadingIcon = icon?.let { { Icon(it, null, Modifier.size(18.dp)) } }, trailingIcon = if (checked == true) ({ Icon(Icons.Check, "Chosen", Modifier.size(18.dp)) }) else null,
    colors = MenuDefaults.itemColors(textColor = if (danger) look.danger else look.ink, leadingIconColor = if (danger) look.danger else look.muted),
)

/** Short messages at the bottom. */
class Toasts(private val host: SnackbarHostState, private val scope: kotlinx.coroutines.CoroutineScope) {
    fun say(text: String) = say(text, null)
    /** With [action], such as "Undo", it stays longer. */
    fun say(text: String, action: Pair<String, () -> Unit>?) {
        scope.launchCatching({}) {
            host.currentSnackbarData?.dismiss()
            if (host.showSnackbar(text, action?.first, duration = if (action == null) SnackbarDuration.Short else SnackbarDuration.Long) == SnackbarResult.ActionPerformed) action?.second()
        }
    }
    fun wrong(e: Throwable) = say(e.words)
}
val LocalToasts = staticCompositionLocalOf<Toasts> { error("no toasts") }
/** Around the whole app. */
@Composable
fun ToastArea(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val host = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val toasts = remember { Toasts(host, scope) }
    Box(modifier.fillMaxSize()) {
        CompositionLocalProvider(LocalToasts provides toasts, content = content)
        SnackbarHost(host, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().imePadding().padding(bottom = 72.dp)) { Snackbar(it, containerColor = look.ink, contentColor = look.paper, shape = RoundedCornerShape(10.dp)) }
    }
}
