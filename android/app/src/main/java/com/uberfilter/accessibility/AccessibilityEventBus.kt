package com.uberfilter.accessibility

data class CapturedBounds(
  val left: Int,
  val top: Int,
  val right: Int,
  val bottom: Int,
)

data class ScreenSnapshot(
  val packageName: String,
  val timestampMs: Long,
  val textNodes: List<String>,
  val rejectButtonBounds: CapturedBounds?,
)

data class OverlayPayload(
  val offerHash: String,
  val light: String,
  val badge: String,
  val headline: String,
  val subline: String,
  val meta: String,
  val autoHideMs: Long,
  val autoRejectDelaySec: Int,
  val dryRun: Boolean,
  val targetPackage: String,
)

object AccessibilityEventBus {
  @Volatile
  var isServiceConnected: Boolean = false

  @Volatile
  var lastSnapshot: ScreenSnapshot? = null

  @Volatile
  private var listener: ((ScreenSnapshot) -> Unit)? = null

  @Volatile
  private var overlayShowHandler: ((OverlayPayload) -> Unit)? = null

  @Volatile
  private var overlayHideHandler: (() -> Unit)? = null

  fun setListener(newListener: ((ScreenSnapshot) -> Unit)?) {
    listener = newListener
  }

  fun publish(snapshot: ScreenSnapshot) {
    lastSnapshot = snapshot
    listener?.invoke(snapshot)
  }

  fun registerOverlayHandlers(
    onShow: (OverlayPayload) -> Unit,
    onHide: () -> Unit,
  ) {
    overlayShowHandler = onShow
    overlayHideHandler = onHide
  }

  fun clearOverlayHandlers() {
    overlayShowHandler = null
    overlayHideHandler = null
  }

  fun showOverlay(payload: OverlayPayload): Boolean {
    val handler = overlayShowHandler ?: return false
    handler.invoke(payload)
    return true
  }

  fun hideOverlay() {
    overlayHideHandler?.invoke()
  }
}
