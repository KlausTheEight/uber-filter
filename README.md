# UberFilter · Quilicura — Documentación Técnica y Arquitectura Actual

Aplicación móvil Android de asistencia en tiempo real para conductores de Uber Driver enfocada en Quilicura (Región Metropolitana, Chile). Opera **100% offline** durante la conducción para evaluar tarjetas de ofertas al instante mediante un semáforo flotante nativo y ejecutar auto-rechazos seguros.

---

## 1. Qué hace la aplicación hoy

1. **Lectura en vivo de ofertas de Uber Driver:** Captura el texto y la geometría de las tarjetas de viaje (`UberX`, `Uber Priority`, `Exclusivo`, `Radar de solicitud de viaje`) en Android 14–16 sin usar OCR ni capturas de pantalla.
2. **Evaluación de reglas de negocio (Semáforo):** Clasifica cada solicitud en **VERDE**, **AMARILLO**, **AZUL**, **ROJO** o **REVISAR**, calculando `CLP/km` real (con opción de sumar distancia de recogida + distancia de viaje).
3. **Banner flotante nativo (Overlay):** Dibuja una tarjeta compacta en la parte superior de la pantalla encima de Uber Driver sin bloquear los toques sobre el mapa ni el botón `Aceptar`, y se oculta automáticamente al volver al mapa libre.
4. **Auto-Rechazo con cuenta regresiva y modo seguro (`Dry-Run`):** Inicia un countdown nativo con botón **`CANCELAR`** en el mismo banner para ofertas rechazables (`ROJO`, `AMARILLO` y `AZUL`). Detecta dinámicamente el botón `X` de Uber por geometría relativa (sin coordenadas fijas).
5. **Control territorial offline:**
   - **Zona de Trabajo:** Valida que origen y/o destino pertenezcan a Quilicura.
   - **Zonas Rojas:** Bloquea sectores específicos de Quilicura (actualmente 3 cuadrantes: *Parinacota Sur*, *Parinacota Norte* y *Zona Roja 3*) excluyendo avenidas largas perimetrales.
   - **Zonas Azules:** Sectores de difícil acceso (actualmente *Zona Azul 1*) que exigen un recargo tarifario configurable (por defecto `+75%`) sobre la tarifa mínima base para pasar a verde.
6. **Persistencia local nativa:** Todos los parámetros y toggles sobreviven al cierre forzado de la app y reinicios del equipo.
7. **Modo Simulador:** Permite probar escenarios predefinidos y el overlay desde el Dashboard sin conectarse a Uber Driver.

---

## 2. Stack Tecnológico y Entorno

### Aplicación Móvil
- **Framework UI / Lógica de dominio:** React Native + TypeScript (motor JS **Hermes**).
- **Capa Nativa Android:** **Kotlin**, Android SDK 35, OpenJDK 17, Gradle (`assembleRelease`).
- **Testing unitario:** Jest + TypeScript (`tsc --noEmit`) con **10 suites / 75 pruebas unitarias**.

### Scripts Offline de Cartografía
- **Python 3** (solo biblioteca estándar: `urllib`, `json`, `re`, `unicodedata`, `argparse`).
- **Fuente de datos en tiempo de desarrollo:** OpenStreetMap (**Overpass API**) con caché local en `scripts/.cache/` y soporte `--offline` para refiltrar calles sin conexión.

### Entorno de Desarrollo
- **Host:** Linux / WSL2 Ubuntu (`~/proyectos/uber-filter`).
- **Contenedor de compilación:** Docker (`uber_filter_dev`) con Node 22 LTS, `pnpm 10`, OpenJDK 17 y Android SDK 35.
- **Despliegue y depuración:** ADB en WSL2 hacia dispositivo físico Android 16 (HyperOS).

---

## 3. Servicios de Android y Permisos Utilizados

| Componente Android | API / Mecanismo | Propósito y decisión técnica |
| :--- | :--- | :--- |
| **`UberAccessibilityService`** | `android.accessibilityservice.AccessibilityService` | Lee el árbol de vistas en tiempo real y ejecuta clics/gestos de rechazo. Declarado con `android:isAccessibilityTool="true"` para leer nodos marcados como `accessibilityDataSensitive` por Uber Driver en Android 14–16. |
| **`OverlayBannerController`** | `WindowManager` (`TYPE_ACCESSIBILITY_OVERLAY`) | Renderiza el banner flotante nativo usando el contexto del servicio de accesibilidad. Evita pedir el permiso adicional `SYSTEM_ALERT_WINDOW` en HyperOS y usa `FLAG_NOT_FOCUSABLE \| FLAG_NOT_TOUCH_MODAL` para no robar el foco ni bloquear toques en Uber. |
| **Auto-Rechazo Nativo** | `AccessibilityNodeInfo.ACTION_CLICK` + respaldo `dispatchGesture` (`GestureDescription`) | Intenta primero clic lógico sobre el nodo del botón `X`; si falla, despacha un toque de `55 ms` al centro del `Rect` vivo del nodo. |
| **Persistencia Nativa** | `SharedPreferences` (`uberfilter_prefs`, `MODE_PRIVATE`) | Almacena la configuración en disco sin añadir dependencias nativas C++/CMake (`MMKV` / `AsyncStorage`). |
| **Puente Nativo ↔ JS** | `ReactContextBaseJavaModule` (`UberAccessibilityModule`) + `RCTDeviceEventEmitter` | Emite snapshots de pantalla (`onScreenSnapshot`) hacia TypeScript y expone métodos para overlay, estado de accesibilidad y almacenamiento. |

### Configuración del Servicio (`accessibility_service_config.xml`)
- **Eventos escuchados:** `typeWindowStateChanged`, `typeWindowContentChanged`, `typeWindowsChanged`.
- **Flags:** `flagReportViewIds`, `flagRetrieveInteractiveWindows`, `flagIncludeNotImportantViews`.
- **Paquetes acotados (`android:packageNames`):** `com.ubercab.driver` y `com.google.android.keep` (para notas de prueba). De esta forma, apps como Waze no despiertan el servicio.
- **Control de frecuencia:** `notificationTimeout="150"` ms + throttle interno en Kotlin (`MIN_CONTENT_INTERVAL_MS = 400L`) para cambios de contenido, manteniendo respuesta instantánea ante cambios de ventana.

---

## 4. Cómo Funciona el Pipeline de Extremo a Extremo

```text
[Uber Driver (pantalla)]
        │
        ▼ (AccessibilityEvent multi-ventana)
[UberAccessibilityService.kt]
1. Recorre ventanas por layer descendente (top-down)
2. Detecta tarjeta frontal/principal (soporte Radar multi-tarjeta)
3. Acota textos a la tarjeta activa y localiza el botón X por geometría relativa
        │
        ▼ (AccessibilityEventBus -> RCTDeviceEventEmitter: "onScreenSnapshot")
[OfferPipeline.ts]  (singleton global fuera del árbol React)
4. OfferParser.ts extrae monto, km recogida/viaje, efectivo/tarjeta, origen, destino y offerHash
5. OverlayMapper.isOfferCandidate() descarta Home, Ganancias, Promos y mapa libre
6. RulesEngine.evaluateOffer() evalúa P1 -> P2 -> P3 -> P4
        │
        ▼ (UberAccessibilityModule.showOverlay / hideOverlay)
[OverlayBannerController.kt]
7. Dibuja banner nativo (VERDE / AMARILLO / AZUL / ROJO / REVISAR)
8. Corre countdown nativo en Looper.getMainLooper() con botón CANCELAR
9. Al llegar a 0s -> re-escanea ventana viva -> ejecuta Dry-Run o rechazo real
```

### Detalles clave de cada etapa

#### A. Detección multi-tarjeta (Radar) y botón X geométrico (`UberAccessibilityService.kt`)
- **Selección de tarjeta activa:** Cuando el Radar muestra varias ofertas en cola/mazo/lista, filtra botones `Aceptar` / `Me interesa` visibles en pantalla (`isVisibleToUser` + centro dentro del viewport), descarta tarjetas tapadas por otra con mayor `treeOrder` y prioriza la de mayor área visible (y más arriba si hay empate). Si hay más de una tarjeta, acota la extracción de texto únicamente al contenedor (`CardView` o ancestro directo) de esa tarjeta.
- **Localización dinámica del botón `X`:** Nunca usa coordenadas fijas. Busca dentro de la tarjeta activa (encima de `Aceptar`/`Me interesa`) un control clickeable sin texto ni descripción, casi cuadrado (`48..320 px`, relación de aspecto `0.60..1.65`), en la mitad derecha y 60% superior de la tarjeta (ignorando `map_marker`), con respaldo por palabras clave (`x`, `rechazar`, `cerrar`, `dismiss`, etc.).

#### B. Parseo y normalización (`OfferParser.ts` + `AddressNormalizer.ts`)
- **Precios:** Extrae `CLP` o `$`, ignorando pines de tarifa dinámica (`+CLP 1,100`), bonos/promociones (`adicionales`, `incluido`) y ratios (`CLP379/km est.`).
- **Distancias:** Extrae recogida (`pickupKm`) y viaje (`tripKm`) en `km` o `m`, sumándolas o usando solo viaje según `includePickupDistance`.
- **Direcciones:** Normaliza tildes, mayúsculas y abreviaturas (`Av.` → `avenida`, `Pje.` → `pasaje`, `Sta.` → `santa`, etc.) y descarta textos de interfaz de Uber (`UberX`, `Uber Priority`, `Exclusivo`, `Hoja de ruta`, menú inferior, etc.).
- **Deduplicación (`offerHash`):** Hash FNV-1a de 32 bits en JS puro para evitar reiniciar el countdown ante eventos repetidos de la misma oferta y recordar ofertas canceladas manualmente por el conductor.

#### C. Filtrado anti-overlay fantasma (`OverlayMapper.ts`)
- Cuando el paquete es `com.ubercab.driver`, `isOfferCandidate()` exige un ancla explícita de tarjeta de oferta (`Aceptar`, `Me interesa`, `/km est.`, `Radar de solicitud de viaje` o detección geométrica del botón `X`) junto con precio o distancia.
- Si el usuario vuelve al mapa libre, Inicio o Ganancias, el pipeline oculta el overlay automáticamente (protegido con un flag `overlayVisible` para no emitir llamadas redundantes al bridge nativo) y conserva la última oferta real en el Dashboard.

#### D. Motor de Reglas y Jerarquía de Prioridades (`RulesEngine.ts`)

Las reglas se evalúan en orden estricto de precedencia:

| Prioridad | Regla / Módulo | Condición | Resultado | Timer Auto-Rechazo* |
| :--- | :--- | :--- | :--- | :--- |
| **P1** | **Efectivo por Horario** (`CashScheduleRule.ts`) | Viaje en efectivo dentro de ventana restringida (default `21:00–06:00`) o todo el día si está activo. | **ROJO** | Corto (`5s`) |
| **P2** | **Zonas Rojas** (`RedZoneRule.ts`) | Origen o destino coincide con calle interior, keyword o polígono de un sector rojo activo en la misma comuna. | **ROJO** | Corto (`5s`) |
| **P3** | **Zona de Trabajo** (`WorkZoneRule.ts`) | Origen y/o destino fuera de Quilicura (`BOTH_INSIDE` o `DESTINATION_ONLY`). | **ROJO** (o **REVISAR** si falta comuna) | Corto (`5s`) |
| **P4a** | **Tarifa en Zona Azul** (`BlueZoneRule.ts`) | Origen o destino en Zona Azul:<br>• `< tarifa mínima` (sin tolerancia amarilla) → **ROJO**<br>• `>= tarifa mínima` y `< mínima × (1 + recargo%)` → **AZUL**<br>• `>= mínima × (1 + recargo%)` → **VERDE** | **ROJO** / **AZUL** / **VERDE** | `5s` (ROJO)<br>`15s` (AZUL)<br>Ninguno (VERDE) |
| **P4b** | **Semáforo Tarifario Normal** (`TariffTrafficLightRule.ts`) | Fuera de Zona Azul:<br>• `< mínima × (1 - tolerancia%)` → **ROJO**<br>• Entre umbral amarillo y mínima → **AMARILLO**<br>• `>= mínima` → **VERDE** | **ROJO** / **AMARILLO** / **VERDE** | `5s` (ROJO)<br>`15s` (AMARILLO)<br>Ninguno (VERDE) |

*\*Tiempos por defecto configurables (`redAutoRejectSeconds = 5`, `yellowTimerMultiplier = 3`, `enableYellowAutoReject = true`, `autoRejectEnabled = false` por defecto, `dryRunMode = true` por defecto).*

#### E. Seguridad del Auto-Rechazo (`OverlayBannerController.kt` + `UberAccessibilityService.kt`)
- El contador corre en el hilo nativo de Android (no se congela en segundo plano).
- Al tocar **`CANCELAR`**, el `offerHash` queda marcado como cancelado para esa solicitud.
- Al llegar a `0s`, el servicio vuelve a escanear las ventanas activas: si la tarjeta ya expiró, fue aceptada o no hay botón `X` visible, aborta sin tocar la pantalla.
- En modo **`Dry-Run`**, nunca ejecuta clics ni gestos; solo loguea las coordenadas de `X` y muestra confirmación temporal en el banner.
- En modo real (`dryRun = false`), solo permite actuar sobre `com.ubercab.driver`.

---

## 5. Persistencia y Optimización para Condiciones de Calor en Ruta

- **Persistencia write-through (`HydratableStorage` + `SettingsStore`):** Hidrata los ajustes desde `SharedPreferences` al iniciar y escribe cada cambio en memoria de inmediato mientras persiste en disco de forma asíncrona sin bloquear la UI.
- **Resiliencia ante liberación de RAM (`OfferPipeline.ts`):** La suscripción a `onScreenSnapshot` vive en un singleton fuera de `DashboardScreen.tsx`. Aunque HyperOS cierre la Activity en segundo plano por presión de memoria/temperatura, el pipeline sigue evaluando y mostrando el overlay mientras el proceso y Accesibilidad sigan activos.
- **Bajo impacto térmico:**
  - `0%` GPU 3D (el overlay es un `LinearLayout` nativo liviano).
  - `0%` GPS / sensores / tráfico de red (evaluación 100% local en texto y polígonos estáticos).
  - Eventos de accesibilidad filtrados por paquete a nivel del SO (`packageNames`) para ignorar Waze y el resto del sistema.

---

## 6. Estructura del Proyecto

```plaintext
uber-filter/
├── android/app/src/main/
│   ├── res/xml/
│   │   └── accessibility_service_config.xml      # Flags, eventos, paquetes y a11yTool=true
│   └── java/com/uberfilter/accessibility/
│       ├── AccessibilityEventBus.kt              # Bus en memoria entre servicio y módulo RN
│       ├── OverlayBannerController.kt            # Overlay nativo, temas de color y countdown
│       ├── UberAccessibilityModule.kt            # Puente RN (eventos, overlay, SharedPreferences)
│       ├── UberAccessibilityPackage.kt           # Registro del módulo nativo
│       └── UberAccessibilityService.kt           # Lectura multi-ventana, Radar y auto-rechazo
├── scripts/
│   ├── sync_red_zones.py                         # Extractor OSM + filtro --offline para Zonas Rojas
│   ├── sync_blue_zones.py                        # Extractor OSM + caché + --offline para Zonas Azules
│   └── .cache/                                   # Caché local crudo de Overpass (opcional)
├── src/
│   ├── assets/geojson/
│   │   ├── red_zones_polygons.geojson            # Polígonos editables + exclude_streets (Rojas)
│   │   ├── red_zones.json                        # Calles y polígonos compilados (Rojas)
│   │   ├── blue_zones_polygons.geojson           # Polígonos editables + exclude_streets (Azules)
│   │   └── blue_zones.json                       # Calles y polígonos compilados (Azules)
│   ├── data/
│   │   └── settingsStore.ts                      # DEFAULT_SETTINGS, SettingsStore, HydratableStorage
│   ├── domain/
│   │   ├── types.ts                              # Tipos de dominio (ParsedOffer, AppSettings, TrafficLight)
│   │   ├── RulesEngine.ts                        # Orquestador de prioridades P1–P4
│   │   ├── OverlayMapper.ts                      # Filtro isOfferCandidate y payload para overlay
│   │   ├── geo/PolygonEvaluator.ts               # Polígono de Quilicura y utilidades geométricas
│   │   ├── parser/
│   │   │   ├── AddressNormalizer.ts              # Normalización de texto y abreviaturas chilenas
│   │   │   └── OfferParser.ts                    # Extracción de precio, km, pago, direcciones y hash
│   │   └── rules/
│   │       ├── CashScheduleRule.ts               # P1: Restricción horaria de efectivo
│   │       ├── RedZoneRule.ts                    # P2: Detección híbrida de Zonas Rojas
│   │       ├── WorkZoneRule.ts                   # P3: Validación comunal (Quilicura)
│   │       ├── BlueZoneRule.ts                   # P4a: Detección y recargo de Zonas Azules
│   │       └── TariffTrafficLightRule.ts         # P4b: Semáforo base CLP/km
│   ├── native/
│   │   └── AccessibilityBridge.ts                # Wrapper tipado sobre NativeModules
│   ├── runtime/
│   │   └── OfferPipeline.ts                      # Controlador global persistente fuera de React
│   ├── ui/
│   │   ├── DashboardScreen.tsx                   # Panel de control, simulador e inspector de parser
│   │   └── OfferSimulatorPresets.ts              # Tarjetas de prueba locales
│   └── __tests__/                                # 10 suites Jest (75 pruebas unitarias)
└── docs/
    └── ARQUITECTURA.md                           # Este documento
```

---

## 7. Comandos Frecuentes de Mantenimiento

### Actualizar calles de Zonas Rojas o Azules (sin internet)
Tras editar `exclude_streets` en el `.geojson` correspondiente:

```bash
python3 ~/proyectos/uber-filter/scripts/sync_red_zones.py --offline
python3 ~/proyectos/uber-filter/scripts/sync_blue_zones.py --offline
```

> *(Si agregas un polígono nuevo fuera del área cacheada, corre el script sin `--offline`.)*

### Validar tipos, ejecutar tests y compilar APK release

```bash
docker exec -it uber_filter_dev pnpm exec tsc --noEmit
docker exec -it uber_filter_dev pnpm test
docker exec -it uber_filter_dev bash -c "cd android && ./gradlew assembleRelease"
adb install -r ~/proyectos/uber-filter/android/app/build/outputs/apk/release/app-release.apk
```

> *(Tras cada `adb install -r` en HyperOS, reactivar **UberFilter · Lector de Ofertas** en Ajustes → Ajustes adicionales → Accesibilidad → Aplicaciones descargadas.)*

### Monitoreo en vivo y auditoría de memoria

```bash
# Logs en vivo del servicio y overlay (con respaldo a archivo)
adb logcat -c
adb logcat -v time -s UberAccessibility:D UberOverlay:D | tee ~/proyectos/uber-filter/test_vivo.log

# Consumo de RAM del proceso
adb shell dumpsys meminfo com.uberfilter | grep "TOTAL PSS"
```