package com.uberfilter.accessibility

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.graphics.Rect
import android.os.SystemClock
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

class UberAccessibilityService : AccessibilityService() {

  companion object {
    private const val TAG = "UberAccessibility"
    private const val MIN_CONTENT_INTERVAL_MS = 200L
    private const val MAX_TREE_DEPTH = 30
    private const val MAX_TEXT_NODES = 120

    private val ALLOWED_PACKAGES = setOf(
      "com.ubercab.driver",
      "com.miui.notes",
      "com.google.android.keep",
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

  private var lastExtractElapsedMs: Long = 0L
  private var lastSignature: String = ""
  private var lastWinSummary: String = ""

  override fun onServiceConnected() {
    super.onServiceConnected()
    AccessibilityEventBus.isServiceConnected = true
    Log.i(TAG, "Servicio conectado (a11yTool=true, multi-ventana) escuchando: $ALLOWED_PACKAGES")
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

      if (targetPkg == "com.ubercab.driver") {
        logActiveWindowsIfChanged()
      }

      val roots = collectTargetWindowRoots(targetPkg)
      if (roots.isEmpty()) return

      lastExtractElapsedMs = nowElapsed

      val textNodes = ArrayList<String>(48)
      var rejectBounds: CapturedBounds? = null

      for (root in roots) {
        traverseTree(root, depth = 0, outTexts = textNodes) { candidateBounds ->
          if (rejectBounds == null) {
            rejectBounds = candidateBounds
          }
        }
      }

      if (textNodes.isEmpty()) return

      val signature = "$targetPkg|${textNodes.joinToString("|")}"
      if (signature == lastSignature) return
      lastSignature = signature

      val snapshot = ScreenSnapshot(
        packageName = targetPkg,
        timestampMs = System.currentTimeMillis(),
        textNodes = textNodes,
        rejectButtonBounds = rejectBounds,
      )

      AccessibilityEventBus.publish(snapshot)

      Log.d(
        TAG,
        "Captura [$targetPkg] (win=${roots.size}, nodos=${textNodes.size}) rejectBounds=$rejectBounds -> $textNodes",
      )
    } catch (e: Exception) {
      Log.w(TAG, "Evento descartado de forma segura: ${e.message}")
    }
  }

  private fun logActiveWindowsIfChanged() {
    val allWindows = try {
      windows
    } catch (_: Exception) {
      null
    } ?: return

    val summary = allWindows
      .sortedByDescending { it.layer }
      .joinToString("; ") { w ->
        val r = w.root
        "t=${w.type}/l=${w.layer}/pkg=${r?.packageName}/ch=${r?.childCount ?: -1}"
      }

    if (summary != lastWinSummary) {
      lastWinSummary = summary
      Log.d(TAG, "Ventanas activas: [$summary]")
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
    onRejectCandidate: (CapturedBounds) -> Unit,
  ) {
    if (node == null || depth > MAX_TREE_DEPTH || outTexts.size >= MAX_TEXT_NODES) {
      return
    }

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

    val lowerText = text?.lowercase()
    val lowerDesc = contentDesc?.lowercase()
    val isRejectControl =
      node.isClickable &&
        (
          (lowerText != null && lowerText in REJECT_KEYWORDS) ||
            (lowerDesc != null && REJECT_KEYWORDS.any { kw -> lowerDesc.contains(kw) })
        )

    if (isRejectControl) {
      val rect = Rect()
      node.getBoundsInScreen(rect)
      if (!rect.isEmpty) {
        onRejectCandidate(CapturedBounds(rect.left, rect.top, rect.right, rect.bottom))
      }
    }

    val childCount = node.childCount
    for (i in 0 until childCount) {
      val child = try {
        node.getChild(i)
      } catch (_: Exception) {
        null
      } ?: continue
      traverseTree(child, depth + 1, outTexts, onRejectCandidate)
    }
  }

  override fun onInterrupt() {
    Log.w(TAG, "Servicio interrumpido por el sistema")
  }

  override fun onUnbind(intent: Intent?): Boolean {
    AccessibilityEventBus.isServiceConnected = false
    return super.onUnbind(intent)
  }

  override fun onDestroy() {
    AccessibilityEventBus.isServiceConnected = false
    Log.i(TAG, "Servicio destruido")
    super.onDestroy()
  }
}
