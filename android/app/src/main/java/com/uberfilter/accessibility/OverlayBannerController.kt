package com.uberfilter.accessibility

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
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
import com.uberfilter.BuildConfig

/**
 * HUD flotante oscuro con barra lateral de veredicto, 3 chips de métricas independientes
 * ($/km, $/h y S/M/L · min) y cuenta regresiva de auto-rechazo con botón CANCELAR.
 */
class OverlayBannerController(
  private val service: AccessibilityService,
  private val onAutoRejectTrigger: (OverlayPayload) -> Unit,
) {
  companion object {
    private const val TAG = "UberOverlay"
  }

  private data class LightColors(
    val accent: Int,
    val badgeBg: Int,
  )

  private data class ChipColors(
    val bg: Int,
    val border: Int,
    val valueText: Int,
    val labelText: Int,
  )

  private data class KpiChipViews(
    val container: LinearLayout,
    val valueView: TextView,
    val labelView: TextView,
  )

  private val windowManager =
    service.getSystemService(Context.WINDOW_SERVICE) as WindowManager
  private val mainHandler = Handler(Looper.getMainLooper())

  private var rootContainer: FrameLayout? = null
  private var accentBarView: View? = null
  private var badgeView: TextView? = null
  private var cancelBtnView: TextView? = null
  private var headlineView: TextView? = null
  private var sublineView: TextView? = null
  private var kpiRowView: LinearLayout? = null
  private var tariffChip: KpiChipViews? = null
  private var hourlyChip: KpiChipViews? = null
  private var durationChip: KpiChipViews? = null
  private var metaView: TextView? = null

  private var activePayload: OverlayPayload? = null
  private var currentOfferHash: String = ""
  private var cancelledOfferHash: String? = null
  private var remainingSeconds: Int = 0
  private var countdownRunnable: Runnable? = null
  private var autoHideRunnable: Runnable? = null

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

  fun showTransientStatus(message: String, durationMs: Long) {
    mainHandler.post {
      cancelCountdown()
      cancelAutoHide()
      ensureViewAttached()
      if (rootContainer == null) return@post

      applyLightAccent("INFO")
      badgeView?.text = BuildConfig.APP_BRAND_BADGE
      cancelBtnView?.visibility = View.GONE
      headlineView?.text = message
      sublineView?.visibility = View.GONE
      kpiRowView?.visibility = View.GONE
      metaView?.visibility = View.GONE

      if (durationMs > 0L) {
        scheduleAutoHide(durationMs)
      }
    }
  }

  private fun showOnMainThread(payload: OverlayPayload) {
    ensureViewAttached()
    if (rootContainer == null) return

    activePayload = payload

    applyLightAccent(payload.light)
    badgeView?.text = payload.badge.ifBlank { payload.light }
    headlineView?.text = payload.headline

    if (payload.subline.isBlank()) {
      sublineView?.visibility = View.GONE
    } else {
      sublineView?.text = payload.subline
      sublineView?.visibility = View.VISIBLE
    }

    kpiRowView?.visibility = View.VISIBLE
    updateChip(tariffChip, payload.tariffValue, "Tarifa km", payload.tariffTone)
    updateChip(hourlyChip, payload.hourlyValue, "Proy. hora", payload.hourlyTone)
    updateChip(
      durationChip,
      payload.durationValue,
      payload.durationSub.ifBlank { "Duración" },
      payload.durationTone,
    )

    if (payload.meta.isBlank()) {
      metaView?.visibility = View.GONE
    } else {
      metaView?.text = payload.meta
      metaView?.visibility = View.VISIBLE
    }

    if (payload.autoHideMs > 0L) {
      scheduleAutoHide(payload.autoHideMs)
    } else {
      cancelAutoHide()
    }

    val isSameOffer = payload.offerHash.isNotEmpty() && payload.offerHash == currentOfferHash
    currentOfferHash = payload.offerHash

    if (payload.autoRejectDelaySec <= 0) {
      cancelCountdown()
      cancelBtnView?.visibility = View.GONE
      return
    }

    if (payload.offerHash.isNotEmpty() && payload.offerHash == cancelledOfferHash) {
      cancelCountdown()
      cancelBtnView?.visibility = View.GONE
      metaView?.text = "Auto-rechazo cancelado"
      metaView?.visibility = View.VISIBLE
      return
    }

    // Si es la misma oferta y la cuenta ya está corriendo, no la reiniciamos
    if (isSameOffer && countdownRunnable != null) {
      return
    }

    startCountdown(payload.autoRejectDelaySec)
  }

  private fun startCountdown(delaySec: Int) {
    cancelCountdown()
    remainingSeconds = delaySec
    cancelBtnView?.visibility = View.VISIBLE
    updateCancelButtonLabel()

    val tick = object : Runnable {
      override fun run() {
        remainingSeconds -= 1
        if (remainingSeconds <= 0) {
          cancelCountdown()
          cancelBtnView?.visibility = View.GONE
          val payloadToExec = activePayload ?: return
          if (payloadToExec.offerHash == cancelledOfferHash) return
          onAutoRejectTrigger(payloadToExec)
        } else {
          updateCancelButtonLabel()
          mainHandler.postDelayed(this, 1000L)
        }
      }
    }
    countdownRunnable = tick
    mainHandler.postDelayed(tick, 1000L)
  }

  private fun updateCancelButtonLabel() {
    val dryTag = if (activePayload?.dryRun == true) " · SIM" else ""
    cancelBtnView?.text = "CANCELAR ${remainingSeconds}s$dryTag"
  }

  private fun cancelCountdown() {
    countdownRunnable?.let { mainHandler.removeCallbacks(it) }
    countdownRunnable = null
  }

  private fun scheduleAutoHide(delayMs: Long) {
    cancelAutoHide()
    val r = Runnable { hideOnMainThread() }
    autoHideRunnable = r
    mainHandler.postDelayed(r, delayMs)
  }

  private fun cancelAutoHide() {
    autoHideRunnable?.let { mainHandler.removeCallbacks(it) }
    autoHideRunnable = null
  }

  private fun hideOnMainThread() {
    cancelCountdown()
    cancelAutoHide()
    val container = rootContainer ?: return
    try {
      windowManager.removeView(container)
    } catch (e: Exception) {
      Log.w(TAG, "Error al remover HUD: ${e.message}")
    } finally {
      rootContainer = null
      accentBarView = null
      badgeView = null
      cancelBtnView = null
      headlineView = null
      sublineView = null
      kpiRowView = null
      tariffChip = null
      hourlyChip = null
      durationChip = null
      metaView = null
    }
  }

  private fun ensureViewAttached() {
    if (rootContainer != null) return

    val container = buildHudView()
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
      Log.e(TAG, "No se pudo adjuntar el HUD nativo: ${e.message}", e)
    }
  }

  private fun buildHudView(): FrameLayout {
    val outer = FrameLayout(service).apply {
      setPadding(dp(10), 0, dp(10), 0)
    }

    val cardBg = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(16).toFloat()
      setColor(Color.parseColor("#F20F172A"))
      setStroke(dp(1), Color.parseColor("#334155"))
    }

    val card = LinearLayout(service).apply {
      orientation = LinearLayout.HORIZONTAL
      background = cardBg
      elevation = dp(10).toFloat()
      setPadding(dp(10), dp(10), dp(12), dp(10))
    }

    val accentBar = View(service).apply {
      layoutParams = LinearLayout.LayoutParams(
        dp(6),
        LinearLayout.LayoutParams.MATCH_PARENT,
      ).apply {
        setMargins(0, dp(2), dp(10), dp(2))
      }
    }
    accentBarView = accentBar

    val contentCol = LinearLayout(service).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = LinearLayout.LayoutParams(
        0,
        LinearLayout.LayoutParams.WRAP_CONTENT,
        1f,
      )
    }

    // Fila superior: badge veredicto + botón CANCELAR + botón cerrar X
    val topRow = LinearLayout(service).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }

    val badge = TextView(service).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      setTypeface(null, Typeface.BOLD)
      setPadding(dp(10), dp(3), dp(10), dp(3))
    }
    badgeView = badge

    val spacer = View(service).apply {
      layoutParams = LinearLayout.LayoutParams(0, 1, 1f)
    }

    val cancelBg = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(8).toFloat()
      setColor(Color.parseColor("#FEF08A"))
      setStroke(dp(1), Color.parseColor("#EAB308"))
    }

    val cancelBtn = TextView(service).apply {
      background = cancelBg
      setTextColor(Color.parseColor("#1E293B"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      setTypeface(null, Typeface.BOLD)
      setPadding(dp(10), dp(5), dp(10), dp(5))
      visibility = View.GONE
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ).apply {
        marginEnd = dp(6)
      }
      setOnClickListener {
        cancelledOfferHash = currentOfferHash
        cancelCountdown()
        visibility = View.GONE
        metaView?.text = "Auto-rechazo cancelado"
        metaView?.visibility = View.VISIBLE
      }
    }
    cancelBtnView = cancelBtn

    val closeBg = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(8).toFloat()
      setColor(Color.parseColor("#1E293B"))
    }

    val closeBtn = TextView(service).apply {
      text = "✕"
      background = closeBg
      setTextColor(Color.parseColor("#CBD5E1"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      setTypeface(null, Typeface.BOLD)
      setPadding(dp(9), dp(4), dp(9), dp(4))
      setOnClickListener {
        cancelledOfferHash = currentOfferHash
        hideOnMainThread()
      }
    }

    topRow.addView(badge)
    topRow.addView(spacer)
    topRow.addView(cancelBtn)
    topRow.addView(closeBtn)

    val headline = TextView(service).apply {
      setTextColor(Color.parseColor("#F8FAFC"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
      setTypeface(null, Typeface.BOLD)
      setPadding(0, dp(6), 0, 0)
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
    }
    headlineView = headline

    val subline = TextView(service).apply {
      setTextColor(Color.parseColor("#CBD5E1"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      setPadding(0, dp(2), 0, 0)
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
    }
    sublineView = subline

    // Fila de 3 chips KPI independientes
    val kpiRow = LinearLayout(service).apply {
      orientation = LinearLayout.HORIZONTAL
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ).apply {
        topMargin = dp(8)
      }
    }
    kpiRowView = kpiRow

    val cTariff = buildKpiChip(marginEndDp = 6)
    val cHourly = buildKpiChip(marginEndDp = 6)
    val cDuration = buildKpiChip(marginEndDp = 0)
    tariffChip = cTariff
    hourlyChip = cHourly
    durationChip = cDuration

    kpiRow.addView(cTariff.container)
    kpiRow.addView(cHourly.container)
    kpiRow.addView(cDuration.container)

    val meta = TextView(service).apply {
      setTextColor(Color.parseColor("#94A3B8"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      setPadding(0, dp(6), 0, 0)
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
    }
    metaView = meta

    contentCol.addView(topRow)
    contentCol.addView(headline)
    contentCol.addView(subline)
    contentCol.addView(kpiRow)
    contentCol.addView(meta)

    card.addView(accentBar)
    card.addView(contentCol)

    outer.addView(
      card,
      FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.WRAP_CONTENT,
      ),
    )
    return outer
  }

  private fun buildKpiChip(marginEndDp: Int): KpiChipViews {
    val container = LinearLayout(service).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setPadding(dp(4), dp(6), dp(4), dp(6))
      layoutParams = LinearLayout.LayoutParams(
        0,
        LinearLayout.LayoutParams.WRAP_CONTENT,
        1f,
      ).apply {
        if (marginEndDp > 0) {
          marginEnd = dp(marginEndDp)
        }
      }
    }

    val valueView = TextView(service).apply {
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
      setTypeface(null, Typeface.BOLD)
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
      gravity = Gravity.CENTER
    }

    val labelView = TextView(service).apply {
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
      setTypeface(null, Typeface.BOLD)
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
      gravity = Gravity.CENTER
      setPadding(0, dp(1), 0, 0)
    }

    container.addView(valueView)
    container.addView(labelView)
    return KpiChipViews(container, valueView, labelView)
  }

  private fun applyLightAccent(light: String) {
    val colors = when (light.uppercase()) {
      "GREEN" -> LightColors(Color.parseColor("#22C55E"), Color.parseColor("#15803D"))
      "YELLOW" -> LightColors(Color.parseColor("#EAB308"), Color.parseColor("#A16207"))
      "BLUE" -> LightColors(Color.parseColor("#3B82F6"), Color.parseColor("#1D4ED8"))
      "RED" -> LightColors(Color.parseColor("#EF4444"), Color.parseColor("#B91C1C"))
      "INFO" -> LightColors(Color.parseColor("#38BDF8"), Color.parseColor("#0284C7"))
      else -> LightColors(Color.parseColor("#64748B"), Color.parseColor("#334155"))
    }

    accentBarView?.background = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(999).toFloat()
      setColor(colors.accent)
    }

    badgeView?.background = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(999).toFloat()
      setColor(colors.badgeBg)
    }
  }

  private fun updateChip(
    chip: KpiChipViews?,
    value: String,
    label: String,
    tone: String,
  ) {
    if (chip == null) return
    val colors = when (tone.uppercase()) {
      "GREEN" -> ChipColors(
        bg = Color.parseColor("#3D15803D"),
        border = Color.parseColor("#22C55E"),
        valueText = Color.parseColor("#86EFAC"),
        labelText = Color.parseColor("#BBF7D0"),
      )
      "YELLOW" -> ChipColors(
        bg = Color.parseColor("#45A16207"),
        border = Color.parseColor("#EAB308"),
        valueText = Color.parseColor("#FDE047"),
        labelText = Color.parseColor("#FEF08A"),
      )
      "BLUE" -> ChipColors(
        bg = Color.parseColor("#451D4ED8"),
        border = Color.parseColor("#3B82F6"),
        valueText = Color.parseColor("#93C5FD"),
        labelText = Color.parseColor("#BFDBFE"),
      )
      "RED" -> ChipColors(
        bg = Color.parseColor("#45B91C1C"),
        border = Color.parseColor("#EF4444"),
        valueText = Color.parseColor("#FCA5A5"),
        labelText = Color.parseColor("#FECACA"),
      )
      else -> ChipColors(
        bg = Color.parseColor("#401E293B"),
        border = Color.parseColor("#334155"),
        valueText = Color.parseColor("#94A3B8"),
        labelText = Color.parseColor("#64748B"),
      )
    }

    chip.container.background = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(10).toFloat()
      setColor(colors.bg)
      setStroke(dp(1), colors.border)
    }
    chip.valueView.text = value
    chip.valueView.setTextColor(colors.valueText)
    chip.labelView.text = label
    chip.labelView.setTextColor(colors.labelText)
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      service.resources.displayMetrics,
    ).toInt()
}
