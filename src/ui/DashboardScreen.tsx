import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AppState,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  HydratableStorage,
  InMemoryStorage,
  SETTINGS_STORAGE_KEY,
  SettingsStore,
} from '../data/settingsStore';
import {buildOverlayPayload, isOfferCandidate} from '../domain/OverlayMapper';
import {parseOfferFromTextNodes} from '../domain/parser/OfferParser';
import {evaluateOffer} from '../domain/RulesEngine';
import {AppSettings, TrafficLight} from '../domain/types';
import {
  createNativeStorageDriver,
  getLastScreenSnapshot,
  hideNativeOverlay,
  isAccessibilityServiceEnabled,
  isNativeBridgeAvailable,
  NativeScreenSnapshot,
  openAccessibilitySettings,
  showNativeOverlay,
  subscribeToScreenSnapshots,
} from '../native/AccessibilityBridge';
import {SIMULATOR_PRESETS} from './OfferSimulatorPresets';

type DashboardSource = 'LIVE' | 'SIMULATOR';

const LIGHT_THEME: Record<
  TrafficLight,
  {cardBg: string; badgeBg: string; label: string}
> = {
  GREEN: {cardBg: '#15803D', badgeBg: '#166534', label: 'VERDE'},
  YELLOW: {cardBg: '#A16207', badgeBg: '#854D0E', label: 'AMARILLO'},
  RED: {cardBg: '#B91C1C', badgeBg: '#991B1B', label: 'ROJO'},
  UNKNOWN: {cardBg: '#334155', badgeBg: '#1E293B', label: 'REVISAR'},
};

function buildEvaluationDate(forceNight: boolean): Date {
  if (forceNight) {
    return new Date(2026, 10, 28, 22, 0, 0);
  }
  return new Date();
}

export function DashboardScreen(): React.JSX.Element {
  const storageRef = useRef<HydratableStorage | InMemoryStorage | null>(null);
  const storeRef = useRef<SettingsStore | null>(null);

  if (!storeRef.current) {
    const nativeDriver = createNativeStorageDriver();
    const storage = nativeDriver
      ? new HydratableStorage(nativeDriver)
      : new InMemoryStorage();
    storageRef.current = storage;
    storeRef.current = new SettingsStore(storage);
  }

  const [settings, setSettings] = useState<AppSettings>(() =>
    storeRef.current!.getAll(),
  );
  const [source, setSource] = useState<DashboardSource>('LIVE');
  const [serviceConnected, setServiceConnected] = useState<boolean>(false);
  const [liveSnapshot, setLiveSnapshot] = useState<NativeScreenSnapshot | null>(
    null,
  );
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    SIMULATOR_PRESETS[0].id,
  );
  const [simulateNight, setSimulateNight] = useState<boolean>(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const simulateNightRef = useRef(simulateNight);
  simulateNightRef.current = simulateNight;

  useEffect(() => {
    const storage = storageRef.current;
    if (!(storage instanceof HydratableStorage)) {
      return;
    }

    let active = true;
    storage
      .hydrate([SETTINGS_STORAGE_KEY])
      .then(() => {
        if (active && storeRef.current) {
          setSettings(storeRef.current.getAll());
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  const syncNativeState = useCallback(async () => {
    if (!isNativeBridgeAvailable()) {
      return;
    }
    const [enabled, last] = await Promise.all([
      isAccessibilityServiceEnabled(),
      getLastScreenSnapshot(),
    ]);
    setServiceConnected(enabled);
    if (last) {
      const parsed = parseOfferFromTextNodes(last.textNodes, {
        includePickupDistance: settingsRef.current.includePickupDistance,
      });
      if (isOfferCandidate(parsed)) {
        setLiveSnapshot(last);
      }
    }
  }, []);

  useEffect(() => {
    if (!isNativeBridgeAvailable()) {
      return;
    }

    syncNativeState();

    const unsubscribe = subscribeToScreenSnapshots(snapshot => {
      setServiceConnected(true);

      const currentSettings = settingsRef.current;
      const evalDate = buildEvaluationDate(simulateNightRef.current);
      const parsed = parseOfferFromTextNodes(snapshot.textNodes, {
        includePickupDistance: currentSettings.includePickupDistance,
        detectedAtIso: evalDate.toISOString(),
        rejectButtonBounds: snapshot.rejectButtonBounds ?? undefined,
      });

      if (!isOfferCandidate(parsed)) {
        if (currentSettings.overlayEnabled) {
          hideNativeOverlay();
        }
        return;
      }

      setLiveSnapshot(snapshot);

      if (currentSettings.overlayEnabled) {
        const evaluated = evaluateOffer(parsed, currentSettings, {
          now: evalDate,
        });
        showNativeOverlay(
          buildOverlayPayload(parsed, evaluated, {
            autoHideMs: 15000,
            dryRun: currentSettings.dryRunMode,
            targetPackage: snapshot.packageName,
          }),
        );
      }
    });

    const appStateSub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        syncNativeState();
      }
    });

    return () => {
      unsubscribe();
      appStateSub.remove();
    };
  }, [syncNativeState]);

  const updateSettings = (partial: Partial<AppSettings>): void => {
    const next = storeRef.current!.update(partial);
    setSettings(next);
  };

  const handleResetSettings = (): void => {
    const defaults = storeRef.current!.reset();
    setSettings(defaults);
    setSimulateNight(false);
    hideNativeOverlay();
  };

  const selectedPreset =
    SIMULATOR_PRESETS.find(item => item.id === selectedPresetId) ??
    SIMULATOR_PRESETS[0];

  const activeTextNodes =
    source === 'LIVE'
      ? liveSnapshot?.textNodes ?? []
      : selectedPreset.textNodes;

  const {offer, evaluation} = useMemo(() => {
    const evalDate = buildEvaluationDate(simulateNight);
    const parsed = parseOfferFromTextNodes(activeTextNodes, {
      includePickupDistance: settings.includePickupDistance,
      detectedAtIso: evalDate.toISOString(),
      rejectButtonBounds:
        source === 'LIVE'
          ? liveSnapshot?.rejectButtonBounds ?? undefined
          : undefined,
    });
    const evaluated = evaluateOffer(parsed, settings, {now: evalDate});
    return {offer: parsed, evaluation: evaluated};
  }, [activeTextNodes, settings, simulateNight, source, liveSnapshot]);

  const theme = LIGHT_THEME[evaluation.light];
  const liveCapturedAt = liveSnapshot
    ? new Date(liveSnapshot.timestampMs).toLocaleTimeString()
    : null;

  const handleTestOverlay = (): void => {
    showNativeOverlay(
      buildOverlayPayload(
        {...offer, offerHash: `${offer.offerHash}_test_${Date.now()}`},
        evaluation,
        {
          autoHideMs: 8000,
          dryRun: true,
          targetPackage: 'com.uberfilter.test',
        },
      ),
    );
  };

  const yellowDelaySec =
    settings.redAutoRejectSeconds * settings.yellowTimerMultiplier;

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}>
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.appTitle}>UberFilter · Quilicura</Text>
            <Text style={styles.appSubtitle}>
              {source === 'LIVE'
                ? 'Modo lectura real + Overlay + Auto-Rechazo'
                : 'Modo simulador local'}
            </Text>
          </View>
          <TouchableOpacity
            style={[
              styles.statusPill,
              serviceConnected ? styles.statusOn : styles.statusOff,
            ]}
            onPress={openAccessibilitySettings}>
            <Text style={styles.statusPillText}>
              {serviceConnected ? 'ACTIVO' : 'ACTIVAR'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Selector de fuente */}
        <View style={styles.modeSwitchRow}>
          <TouchableOpacity
            style={[
              styles.modeBtn,
              source === 'LIVE' && styles.modeBtnActive,
            ]}
            onPress={() => {
              setSource('LIVE');
              syncNativeState();
            }}>
            <Text
              style={[
                styles.modeBtnText,
                source === 'LIVE' && styles.modeBtnTextActive,
              ]}>
              En Vivo (Android)
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.modeBtn,
              source === 'SIMULATOR' && styles.modeBtnActive,
            ]}
            onPress={() => setSource('SIMULATOR')}>
            <Text
              style={[
                styles.modeBtnText,
                source === 'SIMULATOR' && styles.modeBtnTextActive,
              ]}>
              Simulador
            </Text>
          </TouchableOpacity>
        </View>

        {/* Controles directos del Overlay flotante */}
        <View style={styles.overlayBar}>
          <TouchableOpacity
            style={styles.overlayActionPrimary}
            onPress={handleTestOverlay}>
            <Text style={styles.overlayActionText}>Probar Overlay</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.overlayActionSecondary}
            onPress={hideNativeOverlay}>
            <Text style={styles.overlayActionText}>Ocultar</Text>
          </TouchableOpacity>
        </View>

        {/* Tarjeta Semáforo */}
        <View style={[styles.lightCard, {backgroundColor: theme.cardBg}]}>
          <View style={styles.lightCardHeader}>
            <View style={[styles.badge, {backgroundColor: theme.badgeBg}]}>
              <Text style={styles.badgeText}>{theme.label}</Text>
            </View>
            <Text style={styles.clockBadge}>
              {simulateNight ? 'Forzado: 22:00 (Noche)' : 'Hora real'}
            </Text>
          </View>

          <Text style={styles.headline}>
            {source === 'LIVE' && !liveSnapshot
              ? 'ESPERANDO OFERTA'
              : evaluation.displayHeadline}
          </Text>
          <Text style={styles.subline}>
            {source === 'LIVE' && !liveSnapshot
              ? 'Abre Uber Driver o Google Keep con una oferta para ver el overlay flotante'
              : evaluation.displaySubline}
          </Text>

          <View style={styles.metricsRow}>
            <Text style={styles.metricText}>
              Monto: {offer.priceClp !== null ? `$${offer.priceClp}` : 'n/d'}
            </Text>
            <Text style={styles.metricText}>
              Dist: {offer.totalKm !== null ? `${offer.totalKm} km` : 'n/d'}
            </Text>
            <Text style={styles.metricText}>
              Pago: {offer.isCash ? 'Efectivo' : 'Tarjeta'}
            </Text>
          </View>

          <Text style={styles.reasonsText}>
            Motivos: {evaluation.allReasons.join(' · ')}
          </Text>
          {source === 'LIVE' && liveSnapshot && (
            <Text style={styles.sourceMeta}>
              Última oferta: {liveSnapshot.packageName} · {liveCapturedAt} (
              {liveSnapshot.textNodes.length} nodos)
            </Text>
          )}
          {evaluation.autoRejectDelaySec !== null && (
            <Text style={styles.timerText}>
              Auto-rechazo en {evaluation.autoRejectDelaySec}s (
              {settings.dryRunMode ? 'Dry-Run seguro' : 'REAL'})
            </Text>
          )}
        </View>

        {/* Selector de Tarjetas Simuladas */}
        {source === 'SIMULATOR' && (
          <>
            <Text style={styles.sectionTitle}>Simular tarjeta Uber</Text>
            <View style={styles.presetsGrid}>
              {SIMULATOR_PRESETS.map(preset => {
                const active = preset.id === selectedPreset.id;
                return (
                  <TouchableOpacity
                    key={preset.id}
                    style={[
                      styles.presetBtn,
                      active && styles.presetBtnActive,
                    ]}
                    onPress={() => setSelectedPresetId(preset.id)}>
                    <Text
                      style={[
                        styles.presetLabel,
                        active && styles.presetLabelActive,
                      ]}>
                      {preset.label}
                    </Text>
                    <Text style={styles.presetDesc}>{preset.description}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        )}

        {/* Bloque Auto-Rechazo (CU-04) */}
        <Text style={styles.sectionTitle}>Auto-Rechazo (CU-04)</Text>
        <View style={styles.panel}>
          <View style={styles.row}>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowLabel}>Activar Auto-Rechazo</Text>
              <Text style={styles.rowHint}>
                Muestra cuenta regresiva y botón CANCELAR en el overlay
              </Text>
            </View>
            <Switch
              value={settings.autoRejectEnabled}
              onValueChange={val => updateSettings({autoRejectEnabled: val})}
            />
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowLabel}>Modo Seguro (Dry-Run)</Text>
              <Text style={styles.rowHint}>
                {settings.dryRunMode
                  ? 'Simula el rechazo sin tocar la X real de Uber'
                  : 'ATENCIÓN: tocará automáticamente la X de Uber'}
              </Text>
            </View>
            <Switch
              value={settings.dryRunMode}
              onValueChange={val => updateSettings({dryRunMode: val})}
            />
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <View>
              <Text style={styles.rowLabel}>Espera en ROJO (seg)</Text>
              <Text style={styles.rowHint}>
                Amarillo:{' '}
                {settings.enableYellowAutoReject
                  ? `${yellowDelaySec}s (${settings.yellowTimerMultiplier}x)`
                  : 'Sin auto-rechazo'}
              </Text>
            </View>
            <View style={styles.stepper}>
              <TouchableOpacity
                style={styles.stepBtn}
                onPress={() =>
                  updateSettings({
                    redAutoRejectSeconds: Math.max(
                      2,
                      settings.redAutoRejectSeconds - 1,
                    ),
                  })
                }>
                <Text style={styles.stepBtnText}>-1s</Text>
              </TouchableOpacity>
              <Text style={styles.stepValue}>
                {settings.redAutoRejectSeconds}s
              </Text>
              <TouchableOpacity
                style={styles.stepBtn}
                onPress={() =>
                  updateSettings({
                    redAutoRejectSeconds: Math.min(
                      12,
                      settings.redAutoRejectSeconds + 1,
                    ),
                  })
                }>
                <Text style={styles.stepBtnText}>+1s</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowLabel}>Auto-rechazar también AMARILLO</Text>
              <Text style={styles.rowHint}>
                Da {yellowDelaySec}s antes de rechazar tarifa casi mínima
              </Text>
            </View>
            <Switch
              value={settings.enableYellowAutoReject}
              onValueChange={val =>
                updateSettings({enableYellowAutoReject: val})
              }
            />
          </View>
        </View>

        {/* Controles rápidos de reglas */}
        <Text style={styles.sectionTitle}>Reglas guardadas en dispositivo</Text>
        <View style={styles.panel}>
          <View style={styles.row}>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowLabel}>Overlay flotante automático</Text>
              <Text style={styles.rowHint}>
                Muestra el semáforo encima de Uber Driver y Keep
              </Text>
            </View>
            <Switch
              value={settings.overlayEnabled}
              onValueChange={val => {
                updateSettings({overlayEnabled: val});
                if (!val) {
                  hideNativeOverlay();
                }
              }}
            />
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <View>
              <Text style={styles.rowLabel}>Tarifa mínima ($/km)</Text>
              <Text style={styles.rowHint}>
                Amarillo sobre $
                {Math.round(
                  (settings.minRateClpPerKm *
                    (100 - settings.yellowTolerancePercent)) /
                    100,
                )}
                /km
              </Text>
            </View>
            <View style={styles.stepper}>
              <TouchableOpacity
                style={styles.stepBtn}
                onPress={() =>
                  updateSettings({
                    minRateClpPerKm: Math.max(
                      200,
                      settings.minRateClpPerKm - 50,
                    ),
                  })
                }>
                <Text style={styles.stepBtnText}>-50</Text>
              </TouchableOpacity>
              <Text style={styles.stepValue}>${settings.minRateClpPerKm}</Text>
              <TouchableOpacity
                style={styles.stepBtn}
                onPress={() =>
                  updateSettings({
                    minRateClpPerKm: settings.minRateClpPerKm + 50,
                  })
                }>
                <Text style={styles.stepBtnText}>+50</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowLabel}>
                Forzar horario nocturno (22:00)
              </Text>
              <Text style={styles.rowHint}>
                Bloquea efectivo de {settings.cashRejectStartTime} a{' '}
                {settings.cashRejectEndTime} (solo prueba)
              </Text>
            </View>
            <Switch value={simulateNight} onValueChange={setSimulateNight} />
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowLabel}>
                Solo exigir destino en Quilicura
              </Text>
              <Text style={styles.rowHint}>
                Modo actual: {settings.workZoneMode}
              </Text>
            </View>
            <Switch
              value={settings.workZoneMode === 'DESTINATION_ONLY'}
              onValueChange={val =>
                updateSettings({
                  workZoneMode: val ? 'DESTINATION_ONLY' : 'BOTH_INSIDE',
                })
              }
            />
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowLabel}>Incluir distancia de recogida</Text>
              <Text style={styles.rowHint}>
                Recogida: {offer.pickupKm ?? 0} km · Viaje:{' '}
                {offer.tripKm ?? 0} km
              </Text>
            </View>
            <Switch
              value={settings.includePickupDistance}
              onValueChange={val =>
                updateSettings({includePickupDistance: val})
              }
            />
          </View>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.resetBtn}
            onPress={handleResetSettings}>
            <Text style={styles.resetBtnText}>Restaurar valores por defecto</Text>
          </TouchableOpacity>
        </View>

        {/* Inspector de lectura */}
        <View style={styles.debugBox}>
          <Text style={styles.debugTitle}>Lectura del OfferParser</Text>
          <Text style={styles.debugLine}>
            Origen: {offer.originText ?? 'No detectado'}
          </Text>
          <Text style={styles.debugLine}>
            Destino: {offer.destinationText ?? 'No detectado'}
          </Text>
          <Text style={styles.debugLine}>
            Botón X:{' '}
            {offer.rejectButtonBounds
              ? `Detectado (${offer.rejectButtonBounds.left},${offer.rejectButtonBounds.top})`
              : 'No detectado'}
          </Text>
          <Text style={styles.debugLine}>Hash: {offer.offerHash}</Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0F172A',
    paddingTop: 44,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 32,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  appTitle: {
    fontSize: 21,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  appSubtitle: {
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 2,
  },
  statusPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  statusOn: {
    backgroundColor: '#15803D',
  },
  statusOff: {
    backgroundColor: '#B91C1C',
  },
  statusPillText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 11,
    letterSpacing: 0.5,
  },
  modeSwitchRow: {
    flexDirection: 'row',
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 4,
    marginBottom: 10,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
  },
  modeBtnActive: {
    backgroundColor: '#2563EB',
  },
  modeBtnText: {
    color: '#94A3B8',
    fontWeight: '700',
    fontSize: 13,
  },
  modeBtnTextActive: {
    color: '#FFFFFF',
  },
  overlayBar: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  overlayActionPrimary: {
    flex: 2,
    backgroundColor: '#0284C7',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  overlayActionSecondary: {
    flex: 1,
    backgroundColor: '#334155',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  overlayActionText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  lightCard: {
    borderRadius: 16,
    padding: 16,
    marginBottom: 18,
  },
  lightCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 12,
    letterSpacing: 0.5,
  },
  clockBadge: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '600',
  },
  headline: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '800',
  },
  subline: {
    color: '#F1F5F9',
    fontSize: 14,
    marginTop: 4,
  },
  metricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.2)',
  },
  metricText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  reasonsText: {
    color: '#E2E8F0',
    fontSize: 12,
    marginTop: 8,
  },
  sourceMeta: {
    color: '#CBD5E1',
    fontSize: 11,
    marginTop: 6,
  },
  timerText: {
    color: '#FEF08A',
    fontSize: 13,
    fontWeight: '700',
    marginTop: 6,
  },
  sectionTitle: {
    color: '#CBD5E1',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  presetsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 18,
  },
  presetBtn: {
    width: '48.5%',
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 12,
    padding: 10,
  },
  presetBtnActive: {
    borderColor: '#38BDF8',
    backgroundColor: '#172554',
  },
  presetLabel: {
    color: '#F8FAFC',
    fontWeight: '700',
    fontSize: 13,
  },
  presetLabelActive: {
    color: '#7DD3FC',
  },
  presetDesc: {
    color: '#94A3B8',
    fontSize: 11,
    marginTop: 3,
  },
  panel: {
    backgroundColor: '#1E293B',
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  rowTextWrap: {
    flex: 1,
    paddingRight: 12,
  },
  rowLabel: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '600',
  },
  rowHint: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 2,
  },
  divider: {
    height: 1,
    backgroundColor: '#334155',
    marginVertical: 8,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepBtn: {
    backgroundColor: '#334155',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  stepBtnText: {
    color: '#F8FAFC',
    fontWeight: '700',
    fontSize: 13,
  },
  stepValue: {
    color: '#38BDF8',
    fontWeight: '800',
    fontSize: 15,
    minWidth: 48,
    textAlign: 'center',
  },
  resetBtn: {
    marginTop: 4,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#475569',
    alignItems: 'center',
  },
  resetBtnText: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '700',
  },
  debugBox: {
    backgroundColor: '#111827',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#1F2937',
  },
  debugTitle: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 6,
  },
  debugLine: {
    color: '#CBD5E1',
    fontSize: 12,
    marginBottom: 2,
  },
});
