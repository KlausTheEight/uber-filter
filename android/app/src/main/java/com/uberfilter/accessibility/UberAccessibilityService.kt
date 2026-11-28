package com.uberfilter.accessibility

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.os.SystemClock
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

class UberAccessibilityService : AccessibilityService() {

  companion object {
    private const val TAG = "UberAccessibility"
    private const val UBER_PACKAGE = "com.ubercab.driver"
    private const val MIN_CONTENT_INTERVAL_MS = 200L
    private const val MAX_TREE_DEPTH = 30
    private const val MAX_TEXT_NODES = 120

    private val ALLOWED_PACKAGES = setOf(
      UBER_PACKAGE,
      "com.miui.notes",
      "com.google.android.keep",
    )

    private val ACCEPT_KEYWORDS = setOf(
      "aceptar",
      "me interesa",
      "accept",
      "match",
    )

    private val REJECT_KEYWORDS = setOf(
      "x",
      "rechazar",
      "ignorar",
      "cerrar",
      "descartar",
      "dismiss",
      "decline",
      "close",
    )
  }

  private data class NodeWithRect(
    val node: AccessibilityNodeInfo,
    val rect: Rect,
  )

  private data class TreeScanResult(
    val textNodes: List<String>,
    val rejectNode: NodeWithRect?,
  )

  private var lastExtractElapsedMs: Long = 0L
  private var lastSignature: String = ""
  private var overlayController: OverlayBannerController? = null

  override fun onServiceConnected() {
    super.onServiceConnected()
    val controller = OverlayBannerController(this) { payload ->
      executeAutoReject(payload)
    }
    overlayController = controller
    AccessibilityEventBus.registerOverlayHandlers(
      onShow = { payload -> controller.show(payload) },
      onHide = { controller.hide() },
    )
    AccessibilityEventBus.isServiceConnected = true
    Log.i(TAG, "Servicio conectado (a11yTool=true + overlay + autoReject listo)")
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    if (event == null) return

    try {
      val eventType = event.eventType
      val isWindowTransition =
        eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED ||
          eventType == AccessibilityEvent.TYPE_WINDOWS_CHANGED

      val nowElapsed = SystemClock.elapsedRealtime()
      if (!isWindowTransition && nowElapsed - lastExtractElapsedMs < MIN_CONTENT_INTERVAL_MS) {
        return
      }

      val targetPkg = resolveTargetPackage(event) ?: return
      val roots = collectTargetWindowRoots(targetPkg)
      if (roots.isEmpty()) return

      lastExtractElapsedMs = nowElapsed

      val scan = scanRoots(roots, targetPkg)
      if (scan.textNodes.isEmpty()) return

      val rejectBounds = scan.rejectNode?.rect?.let {
        CapturedBounds(it.left, it.top, it.right, it.bottom)
      }

      val signature = "$targetPkg|${scan.textNodes.joinToString("|")}|$rejectBounds"
      if (signature == lastSignature) return
      lastSignature = signature

      val snapshot = ScreenSnapshot(
        packageName = targetPkg,
        timestampMs = System.currentTimeMillis(),
        textNodes = scan.textNodes,
        rejectButtonBounds = rejectBounds,
      )

      AccessibilityEventBus.publish(snapshot)

      Log.d(
        TAG,
        "Captura [$targetPkg] (win=${roots.size}, nodos=${scan.textNodes.size}) rejectBounds=$rejectBounds -> ${scan.textNodes}",
      )
    } catch (e: Exception) {
      Log.w(TAG, "Evento descartado de forma segura: ${e.message}")
    }
  }

  private fun executeAutoReject(payload: OverlayPayload) {
    try {
      val pkg = payload.targetPackage.ifBlank { UBER_PACKAGE }
      val roots = collectTargetWindowRoots(pkg)
      val scan = if (roots.isNotEmpty()) scanRoots(roots, pkg) else null
      val rejectTarget = scan?.rejectNode

      if (payload.dryRun) {
        if (rejectTarget != null) {
          val r = rejectTarget.rect
          Log.i(
            TAG,
            "[DRY-RUN] Habría rechazado oferta ${payload.offerHash} en X=(${r.centerX()},${r.centerY()}) rect=$r",
          )
          overlayController?.showTransientStatus(
            "DRY-RUN · X lista (${r.centerX()},${r.centerY()})",
            2800L,
          )
        } else {
          Log.i(
            TAG,
            "[DRY-RUN] Rechazo simulado para ${payload.offerHash} (sin botón X visible en $pkg)",
          )
          overlayController?.showTransientStatus(
            "DRY-RUN · Simulado (sin botón X en pantalla)",
            2800L,
          )
        }
        return
      }

      // Modo real: solo actúa sobre Uber Driver y solo si la tarjeta + botón X siguen vivos
      if (pkg != UBER_PACKAGE) {
        Log.i(TAG, "Auto-rechazo omitido fuera de Uber Driver ($pkg)")
        overlayController?.showTransientStatus("Solo activo sobre Uber Driver", 2000L)
        return
      }

      if (rejectTarget == null) {
        Log.i(TAG, "Auto-rechazo abortado de forma segura: la oferta o botón X ya no están visibles")
        overlayController?.hide()
        return
      }

      val clicked = try {
        rejectTarget.node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
      } catch (_: Exception) {
        false
      }

      if (clicked) {
        Log.i(TAG, "Auto-rechazo REAL ejecutado vía ACTION_CLICK en ${rejectTarget.rect}")
        overlayController?.showTransientStatus("Oferta rechazada", 1200L)
      } else {
        val cx = rejectTarget.rect.centerX().toFloat()
        val cy = rejectTarget.rect.centerY().toFloat()
        val dispatched = dispatchTapGesture(cx, cy)
        Log.i(
          TAG,
          "Auto-rechazo REAL ejecutado vía dispatchGesture=($dispatched) en ($cx,$cy)",
        )
        overlayController?.showTransientStatus(
          if (dispatched) "Oferta rechazada" else "No se pudo tocar X",
          1200L,
        )
      }
    } catch (e: Exception) {
      Log.e(TAG, "Error en executeAutoReject: ${e.message}", e)
      overlayController?.hide()
    }
  }

  private fun dispatchTapGesture(x: Float, y: Float): Boolean {
    val path = Path().apply { moveTo(x, y) }
    val stroke = GestureDescription.StrokeDescription(path, 0L, 55L)
    val gesture = GestureDescription.Builder().addStroke(stroke).build()
    return dispatchGesture(gesture, null, null)
  }

  private fun scanRoots(
    roots: List<AccessibilityNodeInfo>,
    targetPackage: String,
  ): TreeScanResult {
    val textNodes = ArrayList<String>(48)
    val cards = ArrayList<Rect>(4)
    val acceptButtons = ArrayList<NodeWithRect>(2)
    val unnamedButtons = ArrayList<NodeWithRect>(8)
    var keywordReject: NodeWithRect? = null

    for (root in roots) {
      traverseTree(
        node = root,
        depth = 0,
        outTexts = textNodes,
        outCards = cards,
        outAcceptButtons = acceptButtons,
        outUnnamedButtons = unnamedButtons,
      ) { foundKeyword ->
        if (keywordReject == null) {
          keywordReject = foundKeyword
        }
      }
    }

    val geometricReject = if (targetPackage == UBER_PACKAGE) {
      findUberGeometricRejectButton(cards, acceptButtons, unnamedButtons)
    } else {
      null
    }

    return TreeScanResult(
      textNodes = textNodes,
      rejectNode = geometricReject ?: keywordReject,
    )
  }

  /**
   * Detecta el botón X de Uber por su geometría relativa a la tarjeta (CardView + botón Aceptar):
   * un Button clickeable sin texto, casi cuadrado, en la esquina superior derecha de la tarjeta.
   */
  private fun findUberGeometricRejectButton(
    cards: List<Rect>,
    acceptButtons: List<NodeWithRect>,
    unnamedButtons: List<NodeWithRect>,
  ): NodeWithRect? {
    val accept = acceptButtons.firstOrNull() ?: return null

    val enclosingCard = cards
      .filter { card -> card.contains(accept.rect) }
      .minByOrNull { card -> card.width().toLong() * card.height().toLong() }

    return unnamedButtons
      .filter { candidate ->
        val r = candidate.rect
        val w = r.width()
        val h = r.height()
        if (w !in 60..300 || h !in 60..300) return@filter false
        val ratio = w.toFloat() / h.toFloat()
        if (ratio < 0.65f || ratio > 1.5f) return@filter false
        if (r.bottom >= accept.rect.top) return@filter false

        if (enclosingCard != null) {
          val cardW = enclosingCard.width()
          val cardH = enclosingCard.height()
          enclosingCard.contains(r) &&
            r.left >= enclosingCard.left + (cardW * 0.55f) &&
            r.bottom <= enclosingCard.top + (cardH * 0.42f)
        } else {
          // Respaldo si Uber cambia CardView por otro contenedor
          val acceptMidX = (accept.rect.left + accept.rect.right) / 2
          r.left >= acceptMidX && r.top >= accept.rect.top - 1500
        }
      }
      .minByOrNull { it.rect.top }
  }

  private fun resolveTargetPackage(event: AccessibilityEvent): String? {
    val eventPkg = event.packageName?.toString()
    if (eventPkg != null && eventPkg in ALLOWED_PACKAGES && eventPkg != packageName) {
      return eventPkg
    }

    val activePkg = rootInActiveWindow?.packageName?.toString()
    if (activePkg != null && activePkg in ALLOWED_PACKAGES && activePkg != packageName) {
      return activePkg
    }

    val allWindows = try {
      windows
    } catch (_: Exception) {
      null
    } ?: return null

    return allWindows
      .sortedByDescending { it.layer }
      .firstNotNullOfOrNull { win ->
        val pkg = win.root?.packageName?.toString()
        if (pkg != null && pkg in ALLOWED_PACKAGES && pkg != packageName) pkg else null
      }
  }

  private fun collectTargetWindowRoots(targetPackage: String): List<AccessibilityNodeInfo> {
    val collected = ArrayList<AccessibilityNodeInfo>(4)
    val seenWindowIds = HashSet<Int>()

    val allWindows = try {
      windows
    } catch (_: Exception) {
      null
    }

    if (allWindows != null) {
      for (window in allWindows.sortedByDescending { it.layer }) {
        val root = window.root ?: continue
        val rootPkg = root.packageName?.toString()
        if (rootPkg == targetPackage && rootPkg != packageName && seenWindowIds.add(root.windowId)) {
          collected.add(root)
        }
      }
    }

    val activeRoot = rootInActiveWindow
    val activePkg = activeRoot?.packageName?.toString()
    if (
      activeRoot != null &&
      activePkg == targetPackage &&
      activePkg != packageName &&
      seenWindowIds.add(activeRoot.windowId)
    ) {
      collected.add(activeRoot)
    }

    return collected
  }

  private fun traverseTree(
    node: AccessibilityNodeInfo?,
    depth: Int,
    outTexts: MutableList<String>,
    outCards: MutableList<Rect>,
    outAcceptButtons: MutableList<NodeWithRect>,
    outUnnamedButtons: MutableList<NodeWithRect>,
    onKeywordReject: (NodeWithRect) -> Unit,
  ) {
    if (node == null || depth > MAX_TREE_DEPTH || outTexts.size >= MAX_TEXT_NODES) {
      return
    }

    val text = node.text?.toString()?.trim()
    val contentDesc = node.contentDescription?.toString()?.trim()
    val className = node.className?.toString() ?: ""

    val effectiveText = if (!text.isNullOrEmpty()) text else contentDesc
    if (!effectiveText.isNullOrEmpty()) {
      effectiveText.lineSequence()
        .map { it.trim() }
        .filter { it.isNotEmpty() }
        .forEach { line ->
          if (outTexts.size < MAX_TEXT_NODES) {
            outTexts.add(line)
          }
        }
    }

    if (className.endsWith("CardView", ignoreCase = true)) {
      val cardRect = Rect()
      node.getBoundsInScreen(cardRect)
      if (!cardRect.isEmpty) {
        outCards.add(cardRect)
      }
    }

    if (node.isClickable) {
      val rect = Rect()
      node.getBoundsInScreen(rect)
      if (!rect.isEmpty) {
        val lowerText = text?.lowercase()
        val lowerDesc = contentDesc?.lowercase()

        if (lowerText != null && lowerText in ACCEPT_KEYWORDS) {
          outAcceptButtons.add(NodeWithRect(node, rect))
        } else if (
          (lowerText != null && lowerText in REJECT_KEYWORDS) ||
          (lowerDesc != null && REJECT_KEYWORDS.any { kw -> lowerDesc.contains(kw) })
        ) {
          onKeywordReject(NodeWithRect(node, rect))
        } else if (
          className.contains("Button", ignoreCase = true) &&
          text.isNullOrEmpty() &&
          contentDesc.isNullOrEmpty()
        ) {
          outUnnamedButtons.add(NodeWithRect(node, rect))
        }
      }
    }

    val childCount = node.childCount
    for (i in 0 until childCount) {
      val child = try {
        node.getChild(i)
      } catch (_: Exception) {
        null
      } ?: continue
      traverseTree(
        node = child,
        depth = depth + 1,
        outTexts = outTexts,
        outCards = outCards,
        outAcceptButtons = outAcceptButtons,
        outUnnamedButtons = outUnnamedButtons,
        onKeywordReject = onKeywordReject,
      )
    }
  }

  override fun onInterrupt() {
    Log.w(TAG, "Servicio interrumpido por el sistema")
  }

  override fun onUnbind(intent: Intent?): Boolean {
    cleanupOverlay()
    return super.onUnbind(intent)
  }

  override fun onDestroy() {
    cleanupOverlay()
    Log.i(TAG, "Servicio destruido")
    super.onDestroy()
  }

  private fun cleanupOverlay() {
    AccessibilityEventBus.isServiceConnected = false
    AccessibilityEventBus.clearOverlayHandlers()
    overlayController?.hide()
    overlayController = null
  }
}
