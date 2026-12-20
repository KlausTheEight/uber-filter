package com.uberfilter.accessibility

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.os.SystemClock
import android.util.Log
import android.util.TypedValue
import com.uberfilter.BuildConfig
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

class UberAccessibilityService : AccessibilityService() {

  companion object {
    private const val TAG = "UberAccessibility"
    private const val UBER_PACKAGE = "com.ubercab.driver"
    private const val MIN_CONTENT_INTERVAL_MS = 400L
    private const val MAX_TREE_DEPTH = 30
    private const val MAX_TEXT_NODES = 120

    private val ALLOWED_PACKAGES = if (BuildConfig.DEBUG) {
      setOf(UBER_PACKAGE, "com.miui.notes", "com.google.android.keep")
    } else {
      setOf(UBER_PACKAGE)
    }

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
    val visible: Boolean,
    val treeOrder: Int,
    val clickable: Boolean,
  )

  private data class TreeScanResult(
    val textNodes: List<String>,
    val rejectNode: NodeWithRect?,
  )

  private var lastExtractElapsedMs: Long = 0L
  private var lastSignature: String = ""
  private var overlayController: OverlayBannerController? = null
  private var alertController: AlertBannerController? = null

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
    val alertCtrl = AlertBannerController(this)
    alertController = alertCtrl
    AccessibilityEventBus.registerAlertHandlers(
      onShow = { payload -> alertCtrl.show(payload) },
      onHide = { alertCtrl.hide() },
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

      if (BuildConfig.DEBUG) {
        Log.d(
          TAG,
          "Captura [$targetPkg] (win=${roots.size}, nodos=${scan.textNodes.size}) rejectBounds=$rejectBounds -> ${scan.textNodes}",
        )
      }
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
    val allTextNodes = ArrayList<String>(48)
    val cards = ArrayList<NodeWithRect>(6)
    val acceptButtons = ArrayList<NodeWithRect>(4)
    val unnamedCandidates = ArrayList<NodeWithRect>(16)
    val keywordRejects = ArrayList<NodeWithRect>(4)
    var orderCounter = 0

    for (root in roots) {
      traverseTree(
        node = root,
        depth = 0,
        outTexts = allTextNodes,
        outCards = cards,
        outAcceptButtons = acceptButtons,
        outUnnamedCandidates = unnamedCandidates,
        outKeywordRejects = keywordRejects,
        nextOrder = { orderCounter++ },
      )
    }

    if (targetPackage != UBER_PACKAGE) {
      val visibleKeyword = keywordRejects.firstOrNull { it.visible } ?: keywordRejects.firstOrNull()
      return TreeScanResult(textNodes = allTextNodes, rejectNode = visibleKeyword)
    }

    val screenW = resources.displayMetrics.widthPixels.coerceAtLeast(1)
    val screenH = resources.displayMetrics.heightPixels.coerceAtLeast(1)

    val primaryAccept = pickPrimaryAcceptButton(acceptButtons, screenW, screenH)
    if (primaryAccept == null) {
      val visibleKeyword = keywordRejects.firstOrNull { it.visible && isCenterOnScreen(it.rect, screenW, screenH) }
      return TreeScanResult(textNodes = allTextNodes, rejectNode = visibleKeyword)
    }

    val primaryCard = findSingleOfferCardContainer(primaryAccept, cards, acceptButtons, screenH)

    // Si hay múltiples tarjetas activas, acotamos los textos a la tarjeta frontal
    val scopedTextNodes = if (acceptButtons.size > 1 && primaryCard != null) {
      val cardTexts = ArrayList<String>(24)
      collectTextsOnly(primaryCard.node, depth = 0, outTexts = cardTexts)
      if (cardTexts.isNotEmpty()) cardTexts else allTextNodes
    } else {
      allTextNodes
    }

    val rejectNode = findRejectForOfferCard(
      primaryAccept = primaryAccept,
      primaryCardRect = primaryCard?.rect,
      unnamedCandidates = unnamedCandidates,
      keywordRejects = keywordRejects,
      screenW = screenW,
      screenH = screenH,
    )

    return TreeScanResult(
      textNodes = scopedTextNodes,
      rejectNode = rejectNode,
    )
  }

  private fun pickPrimaryAcceptButton(
    acceptButtons: List<NodeWithRect>,
    screenW: Int,
    screenH: Int,
  ): NodeWithRect? {
    if (acceptButtons.isEmpty()) return null
    if (acceptButtons.size == 1) return acceptButtons.first()

    val onScreen = acceptButtons.filter {
      it.visible && isCenterOnScreen(it.rect, screenW, screenH) && visibleArea(it.rect, screenW, screenH) > 0L
    }
    val pool = when {
      onScreen.isNotEmpty() -> onScreen
      else -> acceptButtons.filter { isCenterOnScreen(it.rect, screenW, screenH) }.ifEmpty { acceptButtons }
    }

    if (pool.size == 1) return pool.first()

    val uncovered = pool.filter { candidate ->
      pool.none { other ->
        other.treeOrder > candidate.treeOrder && rectsOverlapSignificantly(candidate.rect, other.rect)
      }
    }.ifEmpty { pool }

    val maxArea = uncovered.maxOf { visibleArea(it.rect, screenW, screenH) }
    val fullVisible = uncovered.filter { visibleArea(it.rect, screenW, screenH) >= (maxArea * 0.75).toLong() }
      .ifEmpty { uncovered }

    return fullVisible.minByOrNull { it.rect.top }
  }

  /**
   * Localiza la tarjeta dueña del botón Aceptar/Me interesa subiendo primero por su
   * jerarquía real de padres (evita elegir tarjetas decorativas apiladas detrás en Radar).
   */
  private fun findSingleOfferCardContainer(
    primaryAccept: NodeWithRect,
    cards: List<NodeWithRect>,
    allAcceptButtons: List<NodeWithRect>,
    screenH: Int,
  ): NodeWithRect? {
    var bestFallbackAncestor: NodeWithRect? = null
    var parent = try {
      primaryAccept.node.parent
    } catch (_: Exception) {
      null
    }

    for (step in 0 until 10) {
      val current = parent ?: break
      val cls = current.className?.toString() ?: ""
      val r = Rect()
      current.getBoundsInScreen(r)

      if (!r.isEmpty && r.height() <= (screenH * 0.90f).toInt()) {
        val acceptsInside = allAcceptButtons.count { other -> r.contains(other.rect) }
        if (acceptsInside == 1) {
          if (cls.endsWith("CardView", ignoreCase = true)) {
            return NodeWithRect(current, r, current.isVisibleToUser, step, current.isClickable)
          }
          if (r.height() >= primaryAccept.rect.height() * 2) {
            bestFallbackAncestor = NodeWithRect(current, r, current.isVisibleToUser, step, current.isClickable)
          }
        } else if (acceptsInside > 1) {
          break
        }
      }

      parent = try {
        current.parent
      } catch (_: Exception) {
        null
      }
    }

    // Respaldo geométrico: prioriza CardView clickeable y de mayor altura (tarjeta frontal, no borde trasero)
    val enclosingCards = cards.filter { card ->
      card.rect.contains(primaryAccept.rect) &&
        allAcceptButtons.count { other -> card.rect.contains(other.rect) } == 1
    }

    val bestCard = enclosingCards
      .sortedWith(
        compareByDescending<NodeWithRect> { it.clickable }
          .thenByDescending { it.rect.height() }
          .thenBy { it.rect.top },
      )
      .firstOrNull()

    return bestCard ?: bestFallbackAncestor
  }

  private fun findRejectForOfferCard(
    primaryAccept: NodeWithRect,
    primaryCardRect: Rect?,
    unnamedCandidates: List<NodeWithRect>,
    keywordRejects: List<NodeWithRect>,
    screenW: Int,
    screenH: Int,
  ): NodeWithRect? {
    if (primaryCardRect != null) {
      val cardKeyword = keywordRejects
        .filter { it.visible && primaryCardRect.contains(it.rect) && it.rect.bottom <= primaryAccept.rect.top }
        .minByOrNull { it.rect.top }
      if (cardKeyword != null) return cardKeyword
    }

    val geometric = unnamedCandidates
      .filter { candidate ->
        val r = candidate.rect
        if (!candidate.visible || !isCenterOnScreen(r, screenW, screenH)) return@filter false
        val w = r.width()
        val h = r.height()
        val minPx = dp(18)
        val maxPx = dp(120)
        if (w !in minPx..maxPx || h !in minPx..maxPx) return@filter false
        val ratio = w.toFloat() / h.toFloat()
        if (ratio < 0.60f || ratio > 1.65f) return@filter false
        if (r.bottom >= primaryAccept.rect.top) return@filter false

        if (primaryCardRect != null) {
          val cardW = primaryCardRect.width()
          val cardH = primaryCardRect.height()
          primaryCardRect.contains(r) &&
            r.left >= primaryCardRect.left + (cardW * 0.50f) &&
            r.bottom <= primaryCardRect.top + (cardH * 0.60f)
        } else {
          val acceptMidX = (primaryAccept.rect.left + primaryAccept.rect.right) / 2
          r.left >= acceptMidX && r.top >= primaryAccept.rect.top - 1400
        }
      }
      .minByOrNull { it.rect.top }

    if (geometric != null) return geometric

    return keywordRejects.firstOrNull {
      it.visible && isCenterOnScreen(it.rect, screenW, screenH) && it.rect.bottom <= primaryAccept.rect.top
    }
  }

  private fun isCenterOnScreen(r: Rect, screenW: Int, screenH: Int): Boolean {
    val cx = r.centerX()
    val cy = r.centerY()
    return cx in 0..screenW && cy in 0..screenH
  }

  private fun visibleArea(r: Rect, screenW: Int, screenH: Int): Long {
    val l = r.left.coerceIn(0, screenW)
    val t = r.top.coerceIn(0, screenH)
    val ri = r.right.coerceIn(0, screenW)
    val b = r.bottom.coerceIn(0, screenH)
    val w = (ri - l).coerceAtLeast(0).toLong()
    val h = (b - t).coerceAtLeast(0).toLong()
    return w * h
  }

  private fun rectsOverlapSignificantly(a: Rect, b: Rect): Boolean {
    val interW = minOf(a.right, b.right) - maxOf(a.left, b.left)
    val interH = minOf(a.bottom, b.bottom) - maxOf(a.top, b.top)
    if (interW <= 0 || interH <= 0) return false
    val inter = interW.toLong() * interH.toLong()
    val areaA = a.width().toLong() * a.height().toLong()
    val areaB = b.width().toLong() * b.height().toLong()
    val minArea = minOf(areaA, areaB).coerceAtLeast(1L)
    return inter.toDouble() / minArea.toDouble() > 0.35
  }

  private fun collectTextsOnly(
    node: AccessibilityNodeInfo?,
    depth: Int,
    outTexts: MutableList<String>,
  ) {
    if (node == null || depth > MAX_TREE_DEPTH || outTexts.size >= MAX_TEXT_NODES) return

    val text = node.text?.toString()?.trim()
    val contentDesc = node.contentDescription?.toString()?.trim()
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

    val childCount = node.childCount
    for (i in 0 until childCount) {
      val child = try {
        node.getChild(i)
      } catch (_: Exception) {
        null
      } ?: continue
      collectTextsOnly(child, depth + 1, outTexts)
    }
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
    outCards: MutableList<NodeWithRect>,
    outAcceptButtons: MutableList<NodeWithRect>,
    outUnnamedCandidates: MutableList<NodeWithRect>,
    outKeywordRejects: MutableList<NodeWithRect>,
    nextOrder: () -> Int,
  ) {
    if (node == null || depth > MAX_TREE_DEPTH || outTexts.size >= MAX_TEXT_NODES) {
      return
    }

    val order = nextOrder()
    val text = node.text?.toString()?.trim()
    val contentDesc = node.contentDescription?.toString()?.trim()
    val className = node.className?.toString() ?: ""
    val viewId = node.viewIdResourceName?.lowercase() ?: ""
    val visible = node.isVisibleToUser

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
        outCards.add(NodeWithRect(node, cardRect, visible, order, node.isClickable))
      }
    }

    if (node.isClickable) {
      val rect = Rect()
      node.getBoundsInScreen(rect)
      if (!rect.isEmpty) {
        val lowerText = text?.lowercase()
        val lowerDesc = contentDesc?.lowercase()

        if (lowerText != null && lowerText in ACCEPT_KEYWORDS) {
          outAcceptButtons.add(NodeWithRect(node, rect, visible, order, true))
        } else if (
          (lowerText != null && lowerText in REJECT_KEYWORDS) ||
          (lowerDesc != null && REJECT_KEYWORDS.any { kw -> lowerDesc.contains(kw) })
        ) {
          outKeywordRejects.add(NodeWithRect(node, rect, visible, order, true))
        } else if (
          !viewId.contains("map_marker") &&
          text.isNullOrEmpty() &&
          contentDesc.isNullOrEmpty() &&
          (
            className.contains("Button", ignoreCase = true) ||
              className.contains("Image", ignoreCase = true) ||
              (node.childCount <= 2 && rect.width() in dp(18)..dp(120) && rect.height() in dp(18)..dp(120))
          )
        ) {
          outUnnamedCandidates.add(NodeWithRect(node, rect, visible, order, true))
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
        outUnnamedCandidates = outUnnamedCandidates,
        outKeywordRejects = outKeywordRejects,
        nextOrder = nextOrder,
      )
    }
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics,
    ).toInt()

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
    AccessibilityEventBus.clearAlertHandlers()
    alertController?.hide()
    alertController = null
  }
}
