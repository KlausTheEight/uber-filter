# UberFilter · Quilicura — Documentación Técnica (v1.0)

Aplicación móvil Android de asistencia en tiempo real para conductores de Uber Driver enfocada en Quilicura (Región Metropolitana, Chile). Opera **100% offline** durante la conducción para evaluar ofertas al instante mediante un semáforo flotante nativo, ejecutar auto-rechazos seguros y retener avisos de chat del pasajero sobre Waze/Uber.

---

## 1. Capacidades en v1.0

1. **Lectura en vivo de ofertas:** Captura texto y geometría de tarjetas de viaje (`UberX`, `Uber Priority`, `Exclusivo`, `Radar de solicitud de viaje` simple y multi-tarjeta) en Android 11–16 sin OCR ni capturas de pantalla.
2. **Semáforo tarifario y territorial:** Clasifica cada solicitud en **VERDE**, **AMARILLO**, **AZUL**, **ROJO** o **REVISAR**, calculando `CLP/km` real (con opción de incluir distancia de recogida).
3. **Overlay nativo no intrusivo:** Banner superior sobre Uber Driver (`TYPE_ACCESSIBILITY_OVERLAY`) que no roba foco ni bloquea toques y se oculta al volver al mapa libre.
4. **Auto-Rechazo con 2 contadores independientes y `Dry-Run`:** Cuenta regresiva nativa con botón **`CANCELAR`** y tiempos separados para **ROJO** y **AMARILLO / AZUL**. Detecta el botón `X` de Uber por jerarquía de padres y geometría relativa en `dp` (compatible con múltiples resoluciones y Radar apilado).
5. **Control territorial offline:**
   * **Zona de Trabajo:** Quilicura (`DESTINATION_ONLY` o `BOTH_INSIDE`).
   * **Zonas Rojas:** 3 cuadrantes activos con exclusión de avenidas perimetrales.
   * **Zona Azul (`Lo Campino`):** Exige tarifa `>= mínima × (1 + recargo%)` para verde, `< mínima` va directo a **ROJO**, e intermedio a **AZUL**.
   * **Efectivo ON/OFF:** Switch binario para bloquear o permitir viajes en efectivo.
6. **Alerta persistente de chat y avisos de Uber:** `NotificationListenerService` filtrado a `com.ubercab.driver` que ignora notificaciones permanentes (`FLAG_ONGOING_EVENT` / estado conectado) y levanta una tarjeta morada independiente con sonido corto que permanece visible sobre Waze/Uber hasta tocar **`ENTENDIDO`**.
7. **Historial y persistencia nativa:** Guarda configuración y las últimas **20 ofertas evaluadas** en `SharedPreferences` (`uberfilter_prefs`).

---

## 2. Stack y Servicios Android

* **UI / Dominio:** React Native + TypeScript (Hermes), Jest (11 suites), `tsc --noEmit`.
* **Nativo Android:** Kotlin, Android SDK 35, OpenJDK 17, Gradle con firma `release` vía `android/keystore.properties`.
* **Cartografía offline:** Scripts Python 3 (`sync_red_zones.py`, `sync_blue_zones.py`) contra Overpass API con caché local y modo `--offline`.
* **Servicios Android:**
  * `UberAccessibilityService` (`isAccessibilityTool="true"`): lectura multi-ventana, auto-rechazo (`ACTION_CLICK` + respaldo `dispatchGesture`) y host de overlays. En `release` escucha exclusivamente `com.ubercab.driver` y omite logs `Log.d`.
  * `UberNotificationListenerService`: captura mensajes de chat (`MessagingStyle` / `EXTRA_BIG_TEXT` / `EXTRA_TEXT`) y avisos emergentes de Uber Driver.
  * `OverlayBannerController` + `AlertBannerController`: dos ventanas `TYPE_ACCESSIBILITY_OVERLAY` independientes para que el semáforo y la tarjeta de chat nunca se pisen entre sí.

---

## 3. Jerarquía de Reglas (`RulesEngine.ts`)

| Prioridad | Regla | Resultado | Timer Auto-Rechazo |
| :---: | :--- | :---: | :--- |
| **P1** | Efectivo bloqueado (`cashFilterEnabled`) | **ROJO** | `redAutoRejectSeconds` |
| **P2** | Zonas Rojas (origen o destino) | **ROJO** | `redAutoRejectSeconds` |
| **P3** | Fuera de Quilicura (`WorkZoneRule`) | **ROJO** / **REVISAR** | `redAutoRejectSeconds` |
| **P4a** | Zona Azul (`Lo Campino`): `< mínima` → ROJO · `mínima..+recargo%` → AZUL · `>= +recargo%` → VERDE | **ROJO** / **AZUL** / **VERDE** | `redAutoRejectSeconds` / `yellowAutoRejectSeconds` / Ninguno |
| **P4b** | Tarifa normal (`TariffTrafficLightRule`) | **ROJO** / **AMARILLO** / **VERDE** | `redAutoRejectSeconds` / `yellowAutoRejectSeconds` / Ninguno |

---

## 4. Comandos de Operación

```bash
# Validar y compilar release firmado
docker exec -it uber_filter_dev pnpm exec tsc --noEmit
docker exec -it uber_filter_dev pnpm test
docker exec -it uber_filter_dev bash -c "cd android && ./gradlew assembleRelease"

# Actualizar en dispositivo físico (conserva ajustes e historial)
adb install -r ~/proyectos/uber-filter/android/app/build/outputs/apk/release/app-release.apk

# Refiltrar calles en local tras editar exclude_streets
python3 ~/proyectos/uber-filter/scripts/sync_red_zones.py --offline
python3 ~/proyectos/uber-filter/scripts/sync_blue_zones.py --offline

# Auditar avisos capturados por NotificationListener
adb logcat -d -s UberNotifListener:I
Instalación en un teléfono Android nuevo
Copiar e instalar android/app/build/outputs/apk/release/app-release.apk.

En Android 13+: Ajustes → Aplicaciones → UberFilter → ⋮ → Permitir configuración restringida.

Activar Accesibilidad (UberFilter · Lector de Ofertas), Acceso a notificaciones (UberFilter · Alertas de Chat Uber) y batería Sin restricciones.
