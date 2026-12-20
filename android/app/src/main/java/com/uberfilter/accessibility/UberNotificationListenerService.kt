package com.uberfilter.accessibility

import android.app.Notification
import android.content.Context
import android.os.Bundle
import android.os.SystemClock
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log
import com.uberfilter.BuildConfig
import org.json.JSONObject
import java.text.Normalizer

class UberNotificationListenerService : NotificationListenerService() {

  companion object {
    private const val TAG = "UberNotifListener"
    private const val UBER_PACKAGE = "com.ubercab.driver"
    private const val PREFS_NAME = "uberfilter_prefs"
    private const val SETTINGS_KEY = "uberfilter.settings.v1"
    private const val DEDUP_WINDOW_MS = 10_000L

    private val NOISE_PHRASES = listOf(
      "estas conectado",
      "estas en linea",
      "estas desconectado",
      "buscando solicitud de viaje",
      "buscando solicitudes de viaje",
      "buscando viajes",
      "se esta ejecutando",
      "is running",
      "you're online",
      "you are online",
      "finding trips",
      "uber driver esta activo",
    )
  }

  private var lastSignature: String = ""
  private var lastAlertElapsedMs: Long = 0L

  override fun onListenerConnected() {
    super.onListenerConnected()
    AccessibilityEventBus.isNotificationListenerConnected = true
    Log.i(TAG, "NotificationListener conectado y filtrando $UBER_PACKAGE")
  }

  override fun onListenerDisconnected() {
    AccessibilityEventBus.isNotificationListenerConnected = false
    Log.i(TAG, "NotificationListener desconectado")
    super.onListenerDisconnected()
  }

  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn == null || sbn.packageName != UBER_PACKAGE) return

    try {
      val notification = sbn.notification ?: return
      val flags = notification.flags

      // Descarta notificaciones persistentes del sistema (estado conectado / servicio en primer plano / resúmenes)
      if (
        sbn.isOngoing ||
        (flags and Notification.FLAG_ONGOING_EVENT) != 0 ||
        (flags and Notification.FLAG_FOREGROUND_SERVICE) != 0 ||
        (flags and Notification.FLAG_GROUP_SUMMARY) != 0
      ) {
        return
      }

      val (alertEnabled, soundEnabled) = readAlertPreferences()
      if (!alertEnabled) return

      val (title, body) = extractTitleAndBody(notification.extras)
      if (isNoise(title, body)) {
        if (BuildConfig.DEBUG) {
          Log.d(TAG, "Notificación descartada como ruido: title='$title' body='$body'")
        }
        return
      }

      val signature = "${normalize(title)}|${normalize(body)}"
      val nowElapsed = SystemClock.elapsedRealtime()
      if (signature == lastSignature && nowElapsed - lastAlertElapsedMs < DEDUP_WINDOW_MS) {
        return
      }
      lastSignature = signature
      lastAlertElapsedMs = nowElapsed

      Log.i(TAG, "Aviso Uber capturado -> title='$title' body='$body'")
      AccessibilityEventBus.showAlert(
        PersistentAlertPayload(
          title = title.ifBlank { "Aviso de Uber" },
          message = body,
          timestampMs = sbn.postTime.takeIf { it > 0L } ?: System.currentTimeMillis(),
          playSound = soundEnabled,
        ),
      )
    } catch (e: Exception) {
      Log.w(TAG, "Error procesando notificación Uber: ${e.message}")
    }
  }

  private fun readAlertPreferences(): Pair<Boolean, Boolean> {
    return try {
      val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val raw = prefs.getString(SETTINGS_KEY, null) ?: return true to true
      val json = JSONObject(raw)
      val enabled = json.optBoolean("chatAlertEnabled", true)
      val sound = json.optBoolean("chatAlertSoundEnabled", true)
      enabled to sound
    } catch (_: Exception) {
      true to true
    }
  }

  private fun extractTitleAndBody(extras: Bundle?): Pair<String, String> {
    if (extras == null) return "" to ""

    var title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
    val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim().orEmpty()
    val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
    val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()?.trim().orEmpty()

    var body = when {
      bigText.isNotEmpty() -> bigText
      text.isNotEmpty() -> text
      else -> subText
    }

    // Soporte para notificaciones estilo chat (MessagingStyle -> toma el último mensaje real)
    @Suppress("DEPRECATION")
    val messages = extras.getParcelableArray(Notification.EXTRA_MESSAGES)
    if (!messages.isNullOrEmpty()) {
      val lastBundle = messages.lastOrNull() as? Bundle
      val msgText = lastBundle?.getCharSequence("text")?.toString()?.trim().orEmpty()
      val sender = lastBundle?.getCharSequence("sender")?.toString()?.trim().orEmpty()
      if (msgText.isNotEmpty()) {
        body = msgText
      }
      if (sender.isNotEmpty() && title.isEmpty()) {
        title = sender
      }
    }

    return title to body
  }

  private fun isNoise(title: String, body: String): Boolean {
    val normTitle = normalize(title)
    val normBody = normalize(body)
    if (normTitle.isEmpty() && normBody.isEmpty()) return true
    if (normBody.isEmpty() && (normTitle == "uber" || normTitle == "uber driver")) return true

    val combined = "$normTitle $normBody".trim()
    return NOISE_PHRASES.any { phrase -> combined.contains(phrase) }
  }

  private fun normalize(value: String): String {
    val decomposed = Normalizer.normalize(value, Normalizer.Form.NFD)
    val withoutAccents = decomposed.replace(Regex("\\p{InCombiningDiacriticalMarks}+"), "")
    return withoutAccents.lowercase().replace(Regex("\\s+"), " ").trim()
  }
}
