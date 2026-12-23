package com.uberfilter.accessibility

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.uberfilter.BuildConfig

class UberAccessibilityModule(
  private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val MODULE_NAME = "UberAccessibilityModule"
    const val EVENT_SCREEN_SNAPSHOT = "onScreenSnapshot"
    private const val PREFS_NAME = "uberfilter_prefs"
  }

  private val prefs by lazy {
    reactContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
  }

  override fun getName(): String = MODULE_NAME

  override fun getConstants(): MutableMap<String, Any> = mutableMapOf(
    "APP_EDITION" to BuildConfig.APP_EDITION,
    "APP_BRAND_BADGE" to BuildConfig.APP_BRAND_BADGE,
    "APPLICATION_ID" to BuildConfig.APPLICATION_ID,
  )

  override fun initialize() {
    super.initialize()
    AccessibilityEventBus.setListener { snapshot ->
      emitSnapshot(snapshot)
    }
  }

  override fun invalidate() {
    AccessibilityEventBus.setListener(null)
    super.invalidate()
  }

  @ReactMethod
  fun isServiceEnabled(promise: Promise) {
    promise.resolve(AccessibilityEventBus.isServiceConnected)
  }

  @ReactMethod
  fun getLastSnapshot(promise: Promise) {
    val snapshot = AccessibilityEventBus.lastSnapshot
    if (snapshot == null) {
      promise.resolve(null)
      return
    }
    promise.resolve(snapshotToWritableMap(snapshot))
  }

  @ReactMethod
  fun openAccessibilitySettings() {
    val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    reactContext.startActivity(intent)
  }

  @ReactMethod
  fun getStorageItem(key: String, promise: Promise) {
    promise.resolve(prefs.getString(key, null))
  }

  @ReactMethod
  fun setStorageItem(key: String, value: String, promise: Promise) {
    prefs.edit().putString(key, value).apply()
    promise.resolve(true)
  }

  @ReactMethod
  fun removeStorageItem(key: String, promise: Promise) {
    prefs.edit().remove(key).apply()
    promise.resolve(true)
  }

  @ReactMethod
  fun showOverlay(payloadMap: ReadableMap, promise: Promise) {
    val payload = OverlayPayload(
      offerHash = payloadMap.getString("offerHash") ?: "",
      light = payloadMap.getString("light") ?: "UNKNOWN",
      badge = payloadMap.getString("badge") ?: BuildConfig.APP_BRAND_BADGE,
      headline = payloadMap.getString("headline") ?: "",
      subline = payloadMap.getString("subline") ?: "",
      meta = payloadMap.getString("meta") ?: "",
      autoHideMs = if (payloadMap.hasKey("autoHideMs")) {
        payloadMap.getDouble("autoHideMs").toLong().coerceAtLeast(0L)
      } else {
        12000L
      },
      autoRejectDelaySec = if (payloadMap.hasKey("autoRejectDelaySec")) {
        payloadMap.getInt("autoRejectDelaySec")
      } else {
        0
      },
      dryRun = if (payloadMap.hasKey("dryRun")) {
        payloadMap.getBoolean("dryRun")
      } else {
        true
      },
      targetPackage = payloadMap.getString("targetPackage") ?: "com.ubercab.driver",
      tariffValue = if (payloadMap.hasKey("tariffValue") && !payloadMap.isNull("tariffValue")) payloadMap.getString("tariffValue") ?: "--/km" else "--/km",
      tariffTone = if (payloadMap.hasKey("tariffTone") && !payloadMap.isNull("tariffTone")) payloadMap.getString("tariffTone") ?: "NEUTRAL" else "NEUTRAL",
      hourlyValue = if (payloadMap.hasKey("hourlyValue") && !payloadMap.isNull("hourlyValue")) payloadMap.getString("hourlyValue") ?: "--/h" else "--/h",
      hourlyTone = if (payloadMap.hasKey("hourlyTone") && !payloadMap.isNull("hourlyTone")) payloadMap.getString("hourlyTone") ?: "NEUTRAL" else "NEUTRAL",
      durationValue = if (payloadMap.hasKey("durationValue") && !payloadMap.isNull("durationValue")) payloadMap.getString("durationValue") ?: "-- min" else "-- min",
      durationSub = if (payloadMap.hasKey("durationSub") && !payloadMap.isNull("durationSub")) payloadMap.getString("durationSub") ?: "Duración" else "Duración",
      durationTone = if (payloadMap.hasKey("durationTone") && !payloadMap.isNull("durationTone")) payloadMap.getString("durationTone") ?: "NEUTRAL" else "NEUTRAL",
    )

    promise.resolve(AccessibilityEventBus.showOverlay(payload))
  }

  @ReactMethod
  fun hideOverlay() {
    AccessibilityEventBus.hideOverlay()
  }

  @ReactMethod
  fun isNotificationListenerEnabled(promise: Promise) {
    val enabledListeners = Settings.Secure.getString(
      reactContext.contentResolver,
      "enabled_notification_listeners",
    ) ?: ""
    val enabled = enabledListeners.contains(reactContext.packageName) ||
      AccessibilityEventBus.isNotificationListenerConnected
    promise.resolve(enabled)
  }

  @ReactMethod
  fun openNotificationListenerSettings() {
    val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    reactContext.startActivity(intent)
  }

  @ReactMethod
  fun openAppDetailsSettings() {
    val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
      data = Uri.fromParts("package", reactContext.packageName, null)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    reactContext.startActivity(intent)
  }

  @ReactMethod
  fun openBatteryOptimizationSettings() {
    try {
      val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      reactContext.startActivity(intent)
    } catch (_: Exception) {
      openAppDetailsSettings()
    }
  }

  @ReactMethod
  fun showPersistentAlert(
    title: String,
    message: String,
    playSound: Boolean,
    promise: Promise,
  ) {
    val shown = AccessibilityEventBus.showAlert(
      PersistentAlertPayload(
        title = title,
        message = message,
        timestampMs = System.currentTimeMillis(),
        playSound = playSound,
      ),
    )
    promise.resolve(shown)
  }

  @ReactMethod
  fun hidePersistentAlert() {
    AccessibilityEventBus.hideAlert()
  }

  @ReactMethod
  fun addListener(eventName: String) {
    // Requerido por NativeEventEmitter
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Requerido por NativeEventEmitter
  }

  private fun emitSnapshot(snapshot: ScreenSnapshot) {
    if (!reactContext.hasActiveReactInstance()) {
      return
    }
    try {
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit(EVENT_SCREEN_SNAPSHOT, snapshotToWritableMap(snapshot))
    } catch (_: Exception) {
      // Evita crashes si el motor JS está suspendido
    }
  }

  private fun snapshotToWritableMap(snapshot: ScreenSnapshot): WritableMap {
    val map = Arguments.createMap()
    map.putString("packageName", snapshot.packageName)
    map.putDouble("timestampMs", snapshot.timestampMs.toDouble())

    val nodesArray = Arguments.createArray()
    for (node in snapshot.textNodes) {
      nodesArray.pushString(node)
    }
    map.putArray("textNodes", nodesArray)

    val bounds = snapshot.rejectButtonBounds
    if (bounds != null) {
      val boundsMap = Arguments.createMap()
      boundsMap.putInt("left", bounds.left)
      boundsMap.putInt("top", bounds.top)
      boundsMap.putInt("right", bounds.right)
      boundsMap.putInt("bottom", bounds.bottom)
      map.putMap("rejectButtonBounds", boundsMap)
    } else {
      map.putNull("rejectButtonBounds")
    }

    return map
  }
}
