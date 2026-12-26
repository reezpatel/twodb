package io.twodb.kit

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The colors of `blocks/src/styles.css`, with the same names. */
@Immutable
data class Look(
    val dark: Boolean,
    val paper: Color, val level2: Color, val level3: Color, val level4: Color, val level5: Color, val level6: Color,
    val ink: Color, val muted: Color, val outline: Color, val strongOutline: Color,
    val ion: Color, val ionDeep: Color, val onIon: Color,
    val disabled: Color, val onDisabled: Color,
    val danger: Color, val onDanger: Color, val success: Color, val warning: Color,
    val bubble: Color,
)

private fun c(rgb: Long) = Color(0xFF000000 or rgb)
val LightLook = Look(
    false, c(0xe4e4e7), c(0xebebee), c(0xf2f2f4), c(0xf7f7f8), c(0xfbfbfb), c(0xffffff), c(0x18181b), c(0x52525b), c(0xd4d4d8), c(0xa1a1aa),
    c(0xa9c1e8), c(0x475ba4), c(0xf2efe8), c(0xd4d4d8), c(0x71717a), c(0xb32834), c(0xf2efe8), c(0x2f6e48), c(0x80520c), c(0x18181b).copy(alpha = .15f),
)
val DarkLook = Look(
    true, c(0x111111), c(0x151515), c(0x202020), c(0x262628), c(0x2f2f32), c(0x37373b), c(0xc9c7cd), c(0x9f9ca6), c(0x262629), c(0x4a4a4f),
    c(0x978cad), c(0xaca1cf), c(0x131313), c(0x202020), c(0x6f6e76), c(0xea83a5), c(0x131313), c(0x90b99f), c(0xe6b99d), c(0xaca1cf).copy(alpha = .15f),
)
private val LocalLook = staticCompositionLocalOf { LightLook }
/** The colors of now: `look.ink`. */
val look: Look @Composable @ReadOnlyComposable get() = LocalLook.current

@OptIn(ExperimentalTextApi::class)
private fun family(font: Int, weights: List<Int>) = FontFamily(weights.map { Font(font, FontWeight(it), FontStyle.Normal, variationSettings = FontVariation.Settings(FontVariation.weight(it))) })
val Sans = family(R.font.outfit, listOf(400, 500, 600, 700))
val Mono = family(R.font.jetbrains_mono, listOf(400, 600))

private val letters = Typography().run {
    fun TextStyle.of(size: Float, line: Float, weight: Int = 400) = copy(fontFamily = Sans, fontSize = size.sp, lineHeight = line.sp, fontWeight = FontWeight(weight), letterSpacing = 0.2.sp)
    copy(
        headlineSmall = headlineSmall.of(22f, 28f, 600),
        titleLarge = titleLarge.of(18f, 24f, 600), titleMedium = titleMedium.of(16f, 22f, 600), titleSmall = titleSmall.of(14f, 20f, 600),
        bodyLarge = bodyLarge.of(16f, 22f), bodyMedium = bodyMedium.of(14f, 20f), bodySmall = bodySmall.of(12f, 16f),
        labelLarge = labelLarge.of(14f, 20f, 500), labelMedium = labelMedium.of(12f, 16f, 500), labelSmall = labelSmall.of(11f, 14f, 500),
    )
}
private val corners = Shapes(extraSmall = RoundedCornerShape(4.dp), small = RoundedCornerShape(10.dp), medium = RoundedCornerShape(10.dp), large = RoundedCornerShape(14.dp), extraLarge = RoundedCornerShape(18.dp))

/** The look of `blocks`, light or dark as the phone is set. */
@Composable
fun KitTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val l = if (dark) DarkLook else LightLook
    val base = if (dark) darkColorScheme() else lightColorScheme()
    val colors = base.copy(
        primary = l.ink, onPrimary = l.paper, primaryContainer = l.level4, onPrimaryContainer = l.ink, inversePrimary = l.ion,
        secondary = l.ionDeep, onSecondary = l.onIon, secondaryContainer = l.ionDeep.copy(alpha = .18f), onSecondaryContainer = l.ink,
        tertiary = l.ionDeep, onTertiary = l.onIon, background = l.paper, onBackground = l.ink,
        surface = l.paper, onSurface = l.ink, surfaceVariant = l.level3, onSurfaceVariant = l.muted, surfaceTint = l.paper,
        surfaceBright = l.level5, surfaceDim = l.paper, surfaceContainerLowest = l.paper, surfaceContainerLow = l.level2, surfaceContainer = l.level3, surfaceContainerHigh = l.level4, surfaceContainerHighest = l.level5,
        inverseSurface = l.ink, inverseOnSurface = l.paper, error = l.danger, onError = l.onDanger, outline = l.strongOutline, outlineVariant = l.outline,
    )
    CompositionLocalProvider(LocalLook provides l) { MaterialTheme(colors, corners, letters, content) }
}
