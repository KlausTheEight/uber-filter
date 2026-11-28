package com.uberfilter.accessibility

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

class OverlayBannerController(
  private val service: AccessibilityService,
) {
  companion object {
    private const val TAG = "UberOverlay"
  }

  private val windowManager =
    service.getSystemService(Context.WINDOW_SERVICE) as WindowManager
  private val mainHandler = Handler(Looper.getMainLooper())

  private var rootContainer: FrameLayout? = null
  private var cardBgDrawable: GradientDrawable? = null
  private var badgeBgDrawable: GradientDrawable? = null
  private var badgeView: TextView? = null
  private var headlineView: TextView? = null
  private var sublineView: TextView? = null
  private var metaView: TextView? = null
  private var hideRunnable: Runnable? = null

  fun show(payload: OverlayPayload) {
    mainHandler.post {
      showOnMainThread(payload)
    }
  }

  fun hide() {
    mainHandler.post {
      hideOnMainThread()
    }
  }

  private fun showOnMainThread(payload: OverlayPayload) {
    cancelScheduledHide()

    if (rootContainer == null) {
      val container = buildBannerView()
      val params = WindowManager.LayoutParams(
        WindowManager.LayoutParams.MATCH_PARENT,
        WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
          WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
        PixelFormat.TRANSLUCENT,
      ).apply {
        gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
        y = dp(10)
      }

      try {
        windowManager.addView(container, params)
        rootContainer = container
      } catch (e: Exception) {
        Log.e(TAG, "No se pudo mostrar el overlay: ${e.message}", e)
        return
      }
    }

    val (cardColor, badgeColor) = resolveColors(payload.light)
    cardBgDrawable?.setColor(cardColor)
    badgeBgDrawable?.setColor(badgeColor)

    badgeView?.text = payload.badge
    headlineView?.text = payload.headline
    sublineView?.text = payload.subline
    metaView?.text = payload.meta
    metaView?.visibility = if (payload.meta.isBlank()) View.GONE else View.VISIBLE

    if (payload.autoHideMs > 0L) {
      val runnable = Runnable { hideOnMainThread() }
      hideRunnable = runnable
      mainHandler.postDelayed(runnable, payload.autoHideMs)
    }
  }

  private fun hideOnMainThread() {
    cancelScheduledHide()
    val container = rootContainer ?: return
    try {
      windowManager.removeView(container)
    } catch (e: Exception) {
      Log.w(TAG, "Error al remover overlay: ${e.message}")
    } finally {
      rootContainer = null
      cardBgDrawable = null
      badgeBgDrawable = null
      badgeView = null
      headlineView = null
      sublineView = null
      metaView = null
    }
  }

  private fun cancelScheduledHide() {
    hideRunnable?.let { mainHandler.removeCallbacks(it) }
    hideRunnable = null
  }

  private fun buildBannerView(): FrameLayout {
    val outer = FrameLayout(service).apply {
      setPadding(dp(12), 0, dp(12), 0)
    }

    val cardBg = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(16).toFloat()
      setColor(Color.parseColor("#334155"))
      setStroke(dp(1), Color.parseColor("#4DFFFFFF"))
    }
    cardBgDrawable = cardBg

    val card = LinearLayout(service).apply {
      orientation = LinearLayout.VERTICAL
      background = cardBg
      setPadding(dp(14), dp(12), dp(14), dp(12))
      elevation = dp(8).toFloat()
    }

    val topRow = LinearLayout(service).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }

    val badgeBg = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(999).toFloat()
      setColor(Color.parseColor("#1E293B"))
    }
    badgeBgDrawable = badgeBg

    val badge = TextView(service).apply {
      background = badgeBg
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      setTypeface(null, Typeface.BOLD)
      setPadding(dp(10), dp(3), dp(10), dp(3))
    }
    badgeView = badge

    val spacer = View(service).apply {
      layoutParams = LinearLayout.LayoutParams(0, 1, 1f)
    }

    val closeBg = GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(Color.parseColor("#40000000"))
    }
    val closeBtn = TextView(service).apply {
      text = "✕"
      background = closeBg
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      setTypeface(null, Typeface.BOLD)
      gravity = Gravity.CENTER
      layoutParams = LinearLayout.LayoutParams(dp(28), dp(28))
      setOnClickListener { hideOnMainThread() }
    }

    topRow.addView(badge)
    topRow.addView(spacer)
    topRow.addView(closeBtn)

    val headline = TextView(service).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
      setTypeface(null, Typeface.BOLD)
      setPadding(0, dp(6), 0, 0)
    }
    headlineView = headline

    val subline = TextView(service).apply {
      setTextColor(Color.parseColor("#F1F5F9"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      setPadding(0, dp(2), 0, 0)
    }
    sublineView = subline

    val meta = TextView(service).apply {
      setTextColor(Color.parseColor("#E2E8F0"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      setPadding(0, dp(6), 0, 0)
    }
    metaView = meta

    card.addView(topRow)
    card.addView(headline)
    card.addView(subline)
    card.addView(meta)
    outer.addView(
      card,
      FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.WRAP_CONTENT,
      ),
    )

    return outer
  }

  private fun resolveColors(light: String): Pair<Int, Int> =
    when (light.uppercase()) {
      "GREEN" -> Color.parseColor("#15803D") to Color.parseColor("#166534")
      "YELLOW" -> Color.parseColor("#A16207") to Color.parseColor("#854D0E")
      "RED" -> Color.parseColor("#B91C1C") to Color.parseColor("#991B1B")
      else -> Color.parseColor("#334155") to Color.parseColor("#1E293B")
    }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      service.resources.displayMetrics,
    ).toInt()
}
