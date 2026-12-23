package io.twodb.inkeep

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Outline
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewOutlineProvider
import android.view.ViewGroup
import android.view.animation.AccelerateDecelerateInterpolator
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.ProgressBar
import android.widget.TextView

/**
 * The Snap Key capture animation — "the screen lifts off into a card and docks into a pill":
 *
 *  1. lift   (0–380ms)   the captured frame, full-bleed, shrinks into a rounded card with a shadow;
 *                        a scrim fades in behind it so the card visibly sits above the app.
 *  2. hover  (380–900ms) the card floats up a little; the upload runs underneath.
 *  3. dock   (900–1250ms) the card flies to the right edge and collapses into a small pill.
 *  4. result             the pill shows a spinner, then ✓ / ✗, then fades.
 *
 * Everything is drawn over the live screen (the activity is translucent), so the illusion is that
 * the screen itself peeled away — the same idea as OPPO Mind Space / Gemini's power-button hold.
 */
class CaptureOverlayView(context: Context) : FrameLayout(context) {
    private val scrim = View(context).apply { alpha = 0f; setBackgroundColor(Color.BLACK) }
    private val card = FrameLayout(context).apply {
        clipToOutline = true
        outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
                outline.setRoundRect(0, 0, view.width, view.height, cornerRadius)
            }
        }
        elevation = dip(18f)
        translationZ = dip(18f)
    }
    private val image = ImageView(context).apply { scaleType = ImageView.ScaleType.FIT_XY }
    private val pill = FrameLayout(context).apply {
        visibility = GONE
        background = GradientDrawable().apply { cornerRadius = 999f; setColor(Color.parseColor("#18181B")) }
        elevation = dip(12f)
    }
    private val spinner = ProgressBar(context).apply {
        indeterminateTintList = android.content.res.ColorStateList.valueOf(Color.parseColor("#FAFAFA"))
    }
    private val glyph = TextView(context).apply {
        visibility = GONE
        setTextColor(Color.parseColor("#FAFAFA"))
        textSize = 18f
        gravity = Gravity.CENTER
    }
    private var cornerRadius = 0f

    init {
        clipChildren = false
        setWillNotDraw(false)
        addView(scrim, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        card.addView(image, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(card, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        pill.addView(spinner, LayoutParams(dp(22), dp(22), Gravity.CENTER))
        pill.addView(glyph, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(pill, LayoutParams(dp(44), dp(44), Gravity.END or Gravity.CENTER_VERTICAL).apply { marginEnd = dp(12) })
    }

    /** Starts the lift-off. `bitmap` is the frame that was just captured. */
    fun start(bitmap: Bitmap) {
        image.setImageBitmap(bitmap)
        post { runLift() }
    }

    private fun runLift() {
        val w = width.toFloat()
        val h = height.toFloat()
        val cardW = w * CARD_SCALE
        val cardH = h * CARD_SCALE
        val targetX = (w - cardW) / 2f
        val targetY = (h - cardH) / 2f - dip(40f)
        cornerRadius = dip(28f)
        card.invalidateOutline()

        val set = AnimatorSet()
        set.playTogether(
            ObjectAnimator.ofFloat(card, View.SCALE_X, 1f, CARD_SCALE),
            ObjectAnimator.ofFloat(card, View.SCALE_Y, 1f, CARD_SCALE),
            // Pivot top-left so translating to the centred position is exact.
            ObjectAnimator.ofFloat(card, View.TRANSLATION_X, 0f, targetX),
            ObjectAnimator.ofFloat(card, View.TRANSLATION_Y, 0f, targetY),
            ObjectAnimator.ofFloat(card, View.ROTATION, 0f, -1.5f),
            ObjectAnimator.ofFloat(scrim, View.ALPHA, 0f, SCRIM_ALPHA),
        )
        set.duration = LIFT_MS
        set.interpolator = DecelerateInterpolator(1.4f)
        set.addListener(object : AnimatorListenerAdapter() {
            override fun onAnimationEnd(animation: Animator) = runHover(targetX, targetY)
        })
        set.start()
    }

    private fun runHover(x: Float, y: Float) {
        val hover = ObjectAnimator.ofFloat(card, View.TRANSLATION_Y, y, y - dip(28f)).apply {
            duration = HOVER_MS
            interpolator = AccelerateDecelerateInterpolator()
        }
        hover.start()
    }

    /** Docks the card into the edge pill. Safe to call before the hover finished. */
    fun dock(onDocked: () -> Unit) {
        card.animate().cancel()
        val w = width.toFloat()
        val h = height.toFloat()
        val cardW = w * CARD_SCALE
        val cardH = h * CARD_SCALE
        val pillCx = w - dip(12f) - dip(22f)
        val pillCy = h / 2f
        // Scale so the card's width equals the pill; move its centre onto the pill's centre.
        val s = dip(44f) / cardW
        val set = AnimatorSet()
        set.playTogether(
            ObjectAnimator.ofFloat(card, View.SCALE_X, CARD_SCALE, s),
            ObjectAnimator.ofFloat(card, View.SCALE_Y, CARD_SCALE, s * (cardW / cardH)),
            ObjectAnimator.ofFloat(card, View.TRANSLATION_X, card.translationX, pillCx - (cardW * s) / 2f),
            ObjectAnimator.ofFloat(card, View.TRANSLATION_Y, card.translationY, pillCy - (cardH * s * (cardW / cardH)) / 2f),
            ObjectAnimator.ofFloat(card, View.ROTATION, card.rotation, 0f),
            ObjectAnimator.ofFloat(scrim, View.ALPHA, scrim.alpha, 0f),
        )
        set.duration = DOCK_MS
        set.interpolator = AccelerateDecelerateInterpolator()
        set.addListener(object : AnimatorListenerAdapter() {
            override fun onAnimationEnd(animation: Animator) {
                card.visibility = GONE
                pill.visibility = VISIBLE
                pill.alpha = 1f
                pill.scaleX = 0.6f
                pill.scaleY = 0.6f
                pill.animate().scaleX(1f).scaleY(1f).setDuration(220).setInterpolator(OvershootInterpolator(1.6f)).start()
                onDocked()
            }
        })
        set.start()
    }

    /**
     * Shows the outcome on the pill, then fades the overlay. `queued` = the frame is kept on the
     * device and will be sent later (offline / signed out) — shown as an amber "waiting" glyph,
     * not a failure.
     */
    fun result(ok: Boolean, queued: Boolean, message: String?, onDone: () -> Unit) {
        spinner.visibility = GONE
        glyph.visibility = VISIBLE
        glyph.text = if (queued) "↻" else if (ok) "✓" else "✕"
        glyph.setTextColor(Color.parseColor(if (queued) "#FBBF24" else if (ok) "#4ADE80" else "#F87171"))
        // Briefly show the outcome message under the pill.
        val toast = TextView(context).apply {
            text = message
            setTextColor(Color.parseColor("#FAFAFA"))
            textSize = 13f
            setBackgroundColor(Color.parseColor("#CC18181B"))
            setPadding(dp(14), dp(8), dp(14), dp(8))
            background = GradientDrawable().apply { cornerRadius = dip(14f); setColor(Color.parseColor("#CC18181B")) }
            elevation = dip(10f)
        }
        addView(toast, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.END or Gravity.CENTER_VERTICAL).apply { marginEnd = dp(68) })
        toast.alpha = 0f
        toast.translationY = dip(6f)
        toast.animate().alpha(1f).translationY(0f).setDuration(200).start()
        postDelayed({
            animate().alpha(0f).setDuration(FADE_MS).withEndAction { onDone() }.start()
        }, RESULT_HOLD_MS)
    }

    private fun dip(v: Float): Float = v * resources.displayMetrics.density
    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    companion object {
        private const val CARD_SCALE = 0.58f
        private const val SCRIM_ALPHA = 0.35f
        private const val LIFT_MS = 380L
        private const val HOVER_MS = 520L
        private const val DOCK_MS = 360L
        private const val RESULT_HOLD_MS = 900L
        private const val FADE_MS = 320L
    }
}

