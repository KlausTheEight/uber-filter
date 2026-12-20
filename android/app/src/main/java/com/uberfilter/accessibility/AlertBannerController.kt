package com.uberfilter.accessibility

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Tarjeta flotante persistente para mensajes de chat y avisos emergentes de Uber Driver.
 * Vive en una ventana independiente del semáforo de ofertas y solo se cierra al tocar ENTENDIDO.
 */
class AlertBannerController(
  private val service: AccessibilityService,
) {
  companion object {
    private const val TAG = "UberAlertOverlay"
  }

  private val windowManager =
    service.getSystemService(Context.WINDOW_SERVICE) as WindowManager
  private val mainHandler = Handler(Looper.getMainLooper())
  private val timeFormat = SimpleDateFormat("HH:mm", Locale.getDefault())

  private var rootContainer: FrameLayout? = null
  private var badgeView: TextView? = null
  private var titleView: TextView? = null
  private var messageView: TextView? = null
  private var unreadCount: Int = 0

  fun show(payload: PersistentAlertPayload) {
    mainHandler.post {
      showOnMainThread(payload)
    }
  }

  fun hide() {
    mainHandler.post {
      hideOnMainThread()
    }
  }

  private fun showOnMainThread(payload: PersistentAlertPayload) {
    ensureViewAttached()
    if (rootContainer == null) return

    unreadCount += 1
    val hhmm = timeFormat.format(Date(payload.timestampMs))
    val countLabel = if (unreadCount > 1) "$unreadCount AVISOS UBER" else "AVISO UBER"

    badgeView?.text = "$countLabel · $hhmm"
    titleView?.text = payload.title.ifBlank { "Mensaje de Uber" }
    messageView?.text = payload.message
    messageView?.visibility = if (payload.message.isBlank()) View.GONE else View.VISIBLE

    if (payload.playSound) {
      playAlertChime()
    }
  }

  private fun hideOnMainThread() {
    unreadCount = 0
    val container = rootContainer ?: return
    try {
      windowManager.removeView(container)
    } catch (e: Exception) {
      Log.w(TAG, "Error al remover tarjeta de alerta: ${e.message}")
    } finally {
      rootContainer = null
      badgeView = null
      titleView = null
      messageView = null
    }
  }

  private fun playAlertChime() {
    try {
      val tone = ToneGenerator(AudioManager.STREAM_NOTIFICATION, 90)
      tone.startTone(ToneGenerator.TONE_PROP_BEEP2, 320)
      mainHandler.postDelayed({
        try {
          tone.release()
        } catch (_: Exception) {
        }
      }, 450L)
    } catch (e: Exception) {
      Log.w(TAG, "No se pudo reproducir sonido de alerta: ${e.message}")
    }
  }

  private fun ensureViewAttached() {
    if (rootContainer != null) return

    val container = buildAlertView()
    val params = WindowManager.LayoutParams(
      WindowManager.LayoutParams.MATCH_PARENT,
      WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
      y = dp(12)
    }

    try {
      windowManager.addView(container, params)
      rootContainer = container
    } catch (e: Exception) {
      Log.e(TAG, "No se pudo mostrar la alerta persistente: ${e.message}", e)
    }
  }

  private fun buildAlertView(): FrameLayout {
    val outer = FrameLayout(service).apply {
      setPadding(dp(12), 0, dp(12), 0)
    }

    val cardBg = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(16).toFloat()
      setColor(Color.parseColor("#4C1D95"))
      setStroke(dp(2), Color.parseColor("#C4B5FD"))
    }

    val card = LinearLayout(service).apply {
      orientation = LinearLayout.VERTICAL
      background = cardBg
      setPadding(dp(14), dp(12), dp(14), dp(12))
      elevation = dp(10).toFloat()
    }

    val topRow = LinearLayout(service).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }

    val badgeBg = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(999).toFloat()
      setColor(Color.parseColor("#6D28D9"))
    }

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

    val dismissBg = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(8).toFloat()
      setColor(Color.WHITE)
    }

    val dismissBtn = TextView(service).apply {
      text = "ENTENDIDO"
      background = dismissBg
      setTextColor(Color.parseColor("#2E1065"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      setTypeface(null, Typeface.BOLD)
      setPadding(dp(12), dp(6), dp(12), dp(6))
      setOnClickListener { hideOnMainThread() }
    }

    topRow.addView(badge)
    topRow.addView(spacer)
    topRow.addView(dismissBtn)

    val title = TextView(service).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
      setTypeface(null, Typeface.BOLD)
      setPadding(0, dp(8), 0, 0)
      maxLines = 2
      ellipsize = TextUtils.TruncateAt.END
    }
    titleView = title

    val message = TextView(service).apply {
      setTextColor(Color.parseColor("#F5F3FF"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      setPadding(0, dp(4), 0, 0)
      maxLines = 5
      ellipsize = TextUtils.TruncateAt.END
    }
    messageView = message

    card.addView(topRow)
    card.addView(title)
    card.addView(message)

    outer.addView(
      card,
      FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.WRAP_CONTENT,
      ),
    )
    return outer
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      service.resources.displayMetrics,
    ).toInt()
}
