import React, {useEffect, useMemo, useState} from 'react';
import {
  Alert,
  AppState,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {OfferHistoryEntry} from '../data/offerHistoryStore';
import {buildOverlayPayload} from '../domain/OverlayMapper';
import {parseOfferFromTextNodes} from '../domain/parser/OfferParser';
import {
  computeBlueZoneMinRate,
  DEFAULT_BLUE_ZONES,
  getBlueZonesSummary,
} from '../domain/rules/BlueZoneRule';
import {getRedZonesSummary} from '../domain/rules/RedZoneRule';
import {evaluateOffer, formatRuleReason} from '../domain/RulesEngine';
import {TrafficLight} from '../domain/types';
import {
  openAccessibilitySettings,
  openNotificationListenerSettings,
  showNativeOverlay,
  showPersistentAlert,
} from '../native/AccessibilityBridge';
import {offerPipeline, PipelineState} from '../runtime/OfferPipeline';
import {SIMULATOR_PRESETS} from './OfferSimulatorPresets';

type DashboardTab = 'LIVE' | 'HISTORY' | 'SIMULATOR';

const LIGHT_THEME: Record<
  TrafficLight,
  {cardBg: string; badgeBg: string; label: string}
> = {
  GREEN: {cardBg: '#15803D', badgeBg: '#166534', label: 'VERDE'},
  YELLOW: {cardBg: '#A16207', badgeBg: '#854D0E', label: 'AMARILLO'},
  BLUE: {cardBg: '#1D4ED8', badgeBg: '#1E3A8A', label: 'AZUL'},
  RED: {cardBg: '#B91C1C', badgeBg: '#991B1B', label: 'ROJO'},
  UNKNOWN: {cardBg: '#334155', badgeBg: '#1E293B', label: 'REVISAR'},
};

function formatTimeShort(timestampMs: number): string {
  return new Date(timestampMs).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatClpSimple(value: number | null): string {
  if (value === null) {
    return 'n/d';
  }
  const rounded = Math.round(value);
  return `$${rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

export function DashboardScreen(): React.JSX.Element {
  const [pipelineState, setPipelineState] = useState<PipelineState>(() =>
    offerPipeline.getState(),
  );
  const [activeTab, setActiveTab] = useState<DashboardTab>('LIVE');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    SIMULATOR_PRESETS[0].id,
  );
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);

  useEffect(() => {
    offerPipeline.start();
    setPipelineState(offerPipeline.getState());
    const unsubscribe = offerPipeline.subscribe(setPipelineState);

    const appStateSub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        void offerPipeline.syncNativeState();
      }
    });

    return () => {
      unsubscribe();
      appStateSub.remove();
    };
  }, []);

  const {
    settings,
    serviceConnected,
    notificationListenerEnabled,
    liveSnapshot,
    history,
  } = pipelineState;

  const redZonesSummary = useMemo(() => getRedZonesSummary(), []);
  const blueZonesSummary = useMemo(() => getBlueZonesSummary(), []);
  const primaryBlueZoneName = useMemo(
    () => DEFAULT_BLUE_ZONES.find(z => z.enabled)?.name ?? 'Zona Azul',
    [],
  );

  const selectedPreset =
    SIMULATOR_PRESETS.find(item => item.id === selectedPresetId) ??
    SIMULATOR_PRESETS[0];

  const activeTextNodes =
    activeTab === 'SIMULATOR'
      ? selectedPreset.textNodes
      : liveSnapshot?.textNodes ?? [];

  const {offer, evaluation} = useMemo(() => {
    const parsed = parseOfferFromTextNodes(activeTextNodes, {
      includePickupDistance: settings.includePickupDistance,
      rejectButtonBounds:
        activeTab === 'LIVE'
          ? liveSnapshot?.rejectButtonBounds ?? undefined
          : undefined,
    });
    const evaluated = evaluateOffer(parsed, settings);
    return {offer: parsed, evaluation: evaluated};
  }, [activeTextNodes, settings, activeTab, liveSnapshot]);

  const theme = LIGHT_THEME[evaluation.light];
  const liveCapturedAt = liveSnapshot
    ? formatTimeShort(liveSnapshot.timestampMs)
    : null;

  const headerSubtitle = useMemo(() => {
    const parts = [`Mín $${settings.minRateClpPerKm}/km`];
    if (settings.blueZonesEnabled) {
      parts.push(`${primaryBlueZoneName} +${settings.blueZoneSurchargePercent}%`);
    }
    if (settings.autoRejectEnabled) {
      const slowPart = settings.enableYellowAutoReject
        ? `/${settings.yellowAutoRejectSeconds}s`
        : '';
      parts.push(`Auto ${settings.redAutoRejectSeconds}s${slowPart}`);
    } else {
      parts.push('Auto OFF');
    }
    return parts.join(' · ');
  }, [settings, primaryBlueZoneName]);

  const handleTestChatAlert = (): void => {
    void showPersistentAlert(
      'Sofía · Chat Uber',
      'Hola, estoy saliendo del portón azul con una maleta, dame 1 minuto porfa.',
      settings.chatAlertSoundEnabled,
    );
  };

  const handleTestOverlay = (): void => {
    void showNativeOverlay(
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

  const confirmResetSettings = (): void => {
    Alert.alert(
      'Restaurar valores',
      '¿Volver todas las reglas y timers a sus valores por defecto?',
      [
        {text: 'Cancelar', style: 'cancel'},
        {
          text: 'Restaurar',
          style: 'destructive',
          onPress: () => offerPipeline.resetSettings(),
        },
      ],
    );
  };

  const confirmClearHistory = (): void => {
    Alert.alert(
      'Limpiar historial',
      '¿Eliminar todas las ofertas guardadas en el historial?',
      [
        {text: 'Cancelar', style: 'cancel'},
        {
          text: 'Limpiar',
          style: 'destructive',
          onPress: () => offerPipeline.clearHistory(),
        },
      ],
    );
  };

  const readableReasons = evaluation.allReasons
    .map(formatRuleReason)
    .join(' · ');

  const renderHistoryCard = (item: OfferHistoryEntry) => {
    const itemTheme = LIGHT_THEME[item.light];
    const reasons = item.allReasons.map(formatRuleReason).join(' · ');
    return (
      <View
        key={`${item.offerHash}_${item.timestampMs}`}
        style={[
          styles.historyCard,
          {borderLeftColor: itemTheme.cardBg},
        ]}>
        <View style={styles.historyHeader}>
          <View style={[styles.historyBadge, {backgroundColor: itemTheme.cardBg}]}>
            <Text style={styles.historyBadgeText}>{itemTheme.label}</Text>
          </View>
          <Text style={styles.historyRate}>
            {item.rateClpPerKm !== null
              ? `${formatClpSimple(item.rateClpPerKm)}/km`
              : 'Sin tarifa'}
          </Text>
          <Text style={styles.historyTime}>
            {formatTimeShort(item.timestampMs)}
          </Text>
        </View>

        <Text style={styles.historyMeta}>
          {formatClpSimple(item.priceClp)} ·{' '}
          {item.totalKm !== null ? `${item.totalKm} km` : 'km n/d'} ·{' '}
          {item.isCash ? 'Efectivo' : 'Tarjeta'}
        </Text>

        {item.originText && (
          <Text style={styles.historyAddr} numberOfLines={1}>
            Origen: {item.originText}
          </Text>
        )}
        {item.destinationText && (
          <Text style={styles.historyAddr} numberOfLines={1}>
            Destino: {item.destinationText}
          </Text>
        )}
        <Text style={styles.historyReason}>{reasons}</Text>
      </View>
    );
  };

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}>
        <View style={styles.headerRow}>
          <View style={styles.headerTitleWrap}>
            <Text style={styles.appTitle}>UberFilter · Quilicura</Text>
            <Text style={styles.appSubtitle} numberOfLines={1}>
              {headerSubtitle}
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

        {/* Navegación principal */}
        <View style={styles.modeSwitchRow}>
          <TouchableOpacity
            style={[
              styles.modeBtn,
              activeTab === 'LIVE' && styles.modeBtnActive,
            ]}
            onPress={() => {
              setActiveTab('LIVE');
              void offerPipeline.syncNativeState();
            }}>
            <Text
              style={[
                styles.modeBtnText,
                activeTab === 'LIVE' && styles.modeBtnTextActive,
              ]}>
              En Vivo
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.modeBtn,
              activeTab === 'HISTORY' && styles.modeBtnActive,
            ]}
            onPress={() => setActiveTab('HISTORY')}>
            <Text
              style={[
                styles.modeBtnText,
                activeTab === 'HISTORY' && styles.modeBtnTextActive,
              ]}>
              Historial{history.length > 0 ? ` (${history.length})` : ''}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.modeBtn,
              activeTab === 'SIMULATOR' && styles.modeBtnActive,
            ]}
            onPress={() => setActiveTab('SIMULATOR')}>
            <Text
              style={[
                styles.modeBtnText,
                activeTab === 'SIMULATOR' && styles.modeBtnTextActive,
              ]}>
              Simulador
            </Text>
          </TouchableOpacity>
        </View>

        {activeTab === 'HISTORY' ? (
          <View>
            <View style={styles.historyTopBar}>
              <Text style={styles.sectionTitle}>
                Últimas ofertas evaluadas ({history.length})
              </Text>
              {history.length > 0 && (
                <TouchableOpacity
                  style={styles.clearBtn}
                  onPress={confirmClearHistory}>
                  <Text style={styles.clearBtnText}>Limpiar</Text>
                </TouchableOpacity>
              )}
            </View>

            {history.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>Sin ofertas registradas</Text>
                <Text style={styles.emptyHint}>
                  Las solicitudes que recibas en Uber Driver quedarán guardadas
                  aquí (máximo 20) para que puedas revisar calles y tarifas al
                  terminar tu turno.
                </Text>
              </View>
            ) : (
              history.map(renderHistoryCard)
            )}
          </View>
        ) : (
          <>
            {/* Tarjeta Semáforo */}
            <View style={[styles.lightCard, {backgroundColor: theme.cardBg}]}>
              <View style={styles.lightCardHeader}>
                <View style={[styles.badge, {backgroundColor: theme.badgeBg}]}>
                  <Text style={styles.badgeText}>{theme.label}</Text>
                </View>
                {activeTab === 'LIVE' && liveCapturedAt ? (
                  <Text style={styles.clockBadge}>{liveCapturedAt}</Text>
                ) : activeTab === 'SIMULATOR' ? (
                  <Text style={styles.clockBadge}>Simulación</Text>
                ) : null}
              </View>

              <Text style={styles.headline}>
                {activeTab === 'LIVE' && !liveSnapshot
                  ? 'ESPERANDO OFERTA'
                  : evaluation.displayHeadline}
              </Text>
              <Text style={styles.subline}>
                {activeTab === 'LIVE' && !liveSnapshot
                  ? 'Conéctate en Uber Driver para evaluar ofertas en vivo'
                  : evaluation.displaySubline}
              </Text>

              <View style={styles.metricsRow}>
                <Text style={styles.metricText}>
                  Monto: {formatClpSimple(offer.priceClp)}
                </Text>
                <Text style={styles.metricText}>
                  Dist: {offer.totalKm !== null ? `${offer.totalKm} km` : 'n/d'}
                </Text>
                <Text style={styles.metricText}>
                  Pago: {offer.isCash ? 'Efectivo' : 'Tarjeta'}
                </Text>
              </View>

              <Text style={styles.reasonsText}>{readableReasons}</Text>

              {evaluation.autoRejectDelaySec !== null && (
                <Text style={styles.timerText}>
                  Auto-rechazo en {evaluation.autoRejectDelaySec}s (
                  {settings.dryRunMode ? 'Dry-Run seguro' : 'REAL'})
                </Text>
              )}
            </View>

            {/* Controles exclusivos del Simulador */}
            {activeTab === 'SIMULATOR' && (
              <>
                <View style={styles.simActionsRow}>
                  <TouchableOpacity
                    style={[styles.overlayActionPrimary, styles.simActionHalf]}
                    onPress={handleTestOverlay}>
                    <Text style={styles.overlayActionText}>
                      Probar Semáforo
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.alertTestBtn, styles.simActionHalf]}
                    onPress={handleTestChatAlert}>
                    <Text style={styles.overlayActionText}>
                      Probar Aviso Chat
                    </Text>
                  </TouchableOpacity>
                </View>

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
                        <Text style={styles.presetDesc}>
                          {preset.description}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </>
            )}

            {/* Sección Auto-Rechazo */}
            <Text style={styles.sectionTitle}>Auto-Rechazo</Text>
            <View style={styles.panel}>
              <View style={styles.row}>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowLabel}>Activar Auto-Rechazo</Text>
                  <Text style={styles.rowHint}>
                    Cuenta regresiva y botón CANCELAR en el overlay
                  </Text>
                </View>
                <Switch
                  value={settings.autoRejectEnabled}
                  onValueChange={val =>
                    offerPipeline.updateSettings({autoRejectEnabled: val})
                  }
                />
              </View>

              {settings.autoRejectEnabled && (
                <>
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
                      onValueChange={val =>
                        offerPipeline.updateSettings({dryRunMode: val})
                      }
                    />
                  </View>

                  <View style={styles.divider} />

                  <View style={styles.row}>
                    <View style={styles.rowTextWrap}>
                      <Text style={styles.rowLabel}>Espera en ROJO</Text>
                      <Text style={styles.rowHint}>
                        Rechazo rápido para ofertas descartadas
                      </Text>
                    </View>
                    <View style={styles.stepper}>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() =>
                          offerPipeline.updateSettings({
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
                          offerPipeline.updateSettings({
                            redAutoRejectSeconds: Math.min(
                              15,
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
                      <Text style={styles.rowLabel}>
                        Auto-rechazar AMARILLO y AZUL
                      </Text>
                      <Text style={styles.rowHint}>
                        {settings.enableYellowAutoReject
                          ? `Rechaza en ${settings.yellowAutoRejectSeconds}s si no cancelas`
                          : 'Solo muestra el aviso sin rechazar'}
                      </Text>
                    </View>
                    <Switch
                      value={settings.enableYellowAutoReject}
                      onValueChange={val =>
                        offerPipeline.updateSettings({
                          enableYellowAutoReject: val,
                        })
                      }
                    />
                  </View>

                  {settings.enableYellowAutoReject && (
                    <>
                      <View style={styles.divider} />

                      <View style={styles.row}>
                        <View style={styles.rowTextWrap}>
                          <Text style={styles.rowLabel}>
                            Espera en AMARILLO / AZUL
                          </Text>
                          <Text style={styles.rowHint}>
                            Tiempo extra para revisar ofertas dudosas
                          </Text>
                        </View>
                        <View style={styles.stepper}>
                          <TouchableOpacity
                            style={styles.stepBtn}
                            onPress={() =>
                              offerPipeline.updateSettings({
                                yellowAutoRejectSeconds: Math.max(
                                  3,
                                  settings.yellowAutoRejectSeconds - 1,
                                ),
                              })
                            }>
                            <Text style={styles.stepBtnText}>-1s</Text>
                          </TouchableOpacity>
                          <Text style={styles.stepValue}>
                            {settings.yellowAutoRejectSeconds}s
                          </Text>
                          <TouchableOpacity
                            style={styles.stepBtn}
                            onPress={() =>
                              offerPipeline.updateSettings({
                                yellowAutoRejectSeconds: Math.min(
                                  30,
                                  settings.yellowAutoRejectSeconds + 1,
                                ),
                              })
                            }>
                            <Text style={styles.stepBtnText}>+1s</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    </>
                  )}
                </>
              )}
            </View>

            {/* Sección Alertas de Chat y Avisos */}
            <Text style={styles.sectionTitle}>Alertas de chat y avisos</Text>
            <View style={styles.panel}>
              <View style={styles.row}>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowLabel}>Acceso a notificaciones</Text>
                  <Text style={styles.rowHint}>
                    {notificationListenerEnabled
                      ? 'Activo · Captura mensajes y avisos de Uber'
                      : 'Pendiente · Toca ACTIVAR para leer avisos de Uber'}
                  </Text>
                </View>
                <TouchableOpacity
                  style={[
                    styles.statusPill,
                    notificationListenerEnabled
                      ? styles.statusOn
                      : styles.statusOff,
                  ]}
                  onPress={openNotificationListenerSettings}>
                  <Text style={styles.statusPillText}>
                    {notificationListenerEnabled ? 'ACTIVO' : 'ACTIVAR'}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.divider} />

              <View style={styles.row}>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowLabel}>
                    Tarjeta persistente de mensajes
                  </Text>
                  <Text style={styles.rowHint}>
                    Permanece visible sobre Waze/Uber hasta tocar ENTENDIDO
                  </Text>
                </View>
                <Switch
                  value={settings.chatAlertEnabled}
                  onValueChange={val =>
                    offerPipeline.updateSettings({chatAlertEnabled: val})
                  }
                />
              </View>

              {settings.chatAlertEnabled && (
                <>
                  <View style={styles.divider} />

                  <View style={styles.row}>
                    <View style={styles.rowTextWrap}>
                      <Text style={styles.rowLabel}>Sonido al recibir aviso</Text>
                      <Text style={styles.rowHint}>
                        Emite un doble tono corto con cada mensaje nuevo
                      </Text>
                    </View>
                    <Switch
                      value={settings.chatAlertSoundEnabled}
                      onValueChange={val =>
                        offerPipeline.updateSettings({
                          chatAlertSoundEnabled: val,
                        })
                      }
                    />
                  </View>
                </>
              )}
            </View>

            {/* Sección Zonas y Filtros */}
            <Text style={styles.sectionTitle}>Zonas y filtros</Text>
            <View style={styles.panel}>
              <View style={styles.row}>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowLabel}>Overlay flotante automático</Text>
                  <Text style={styles.rowHint}>
                    Muestra el semáforo encima de Uber Driver
                  </Text>
                </View>
                <Switch
                  value={settings.overlayEnabled}
                  onValueChange={val =>
                    offerPipeline.updateSettings({overlayEnabled: val})
                  }
                />
              </View>

              <View style={styles.divider} />

              <View style={styles.row}>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowLabel}>
                    Rechazar viajes en efectivo
                  </Text>
                  <Text style={styles.rowHint}>
                    {settings.cashFilterEnabled
                      ? 'Bloquea cualquier solicitud en efectivo'
                      : 'Permite solicitudes en efectivo'}
                  </Text>
                </View>
                <Switch
                  value={settings.cashFilterEnabled}
                  onValueChange={val =>
                    offerPipeline.updateSettings({cashFilterEnabled: val})
                  }
                />
              </View>

              <View style={styles.divider} />

              <View style={styles.row}>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowLabel}>Bloquear Zonas Rojas</Text>
                  <Text style={styles.rowHint}>
                    {redZonesSummary.zoneCount} sectores ·{' '}
                    {redZonesSummary.streetCount} calles interiores
                  </Text>
                </View>
                <Switch
                  value={settings.redZonesEnabled}
                  onValueChange={val =>
                    offerPipeline.updateSettings({redZonesEnabled: val})
                  }
                />
              </View>

              <View style={styles.divider} />

              <View style={styles.row}>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowLabel}>
                    Zona Azul ({primaryBlueZoneName})
                  </Text>
                  <Text style={styles.rowHint}>
                    {blueZonesSummary.streetCount} calles · exige +
                    {settings.blueZoneSurchargePercent}% para verde
                  </Text>
                </View>
                <Switch
                  value={settings.blueZonesEnabled}
                  onValueChange={val =>
                    offerPipeline.updateSettings({blueZonesEnabled: val})
                  }
                />
              </View>

              {settings.blueZonesEnabled && (
                <>
                  <View style={styles.divider} />

                  <View style={styles.row}>
                    <View style={styles.rowTextWrap}>
                      <Text style={styles.rowLabel}>Recargo Zona Azul</Text>
                      <Text style={styles.rowHint}>
                        Verde desde $
                        {computeBlueZoneMinRate(
                          settings.minRateClpPerKm,
                          settings.blueZoneSurchargePercent,
                        )}
                        /km
                      </Text>
                    </View>
                    <View style={styles.stepper}>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() =>
                          offerPipeline.updateSettings({
                            blueZoneSurchargePercent: Math.max(
                              10,
                              settings.blueZoneSurchargePercent - 5,
                            ),
                          })
                        }>
                        <Text style={styles.stepBtnText}>-5%</Text>
                      </TouchableOpacity>
                      <Text style={styles.stepValue}>
                        +{settings.blueZoneSurchargePercent}%
                      </Text>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() =>
                          offerPipeline.updateSettings({
                            blueZoneSurchargePercent: Math.min(
                              200,
                              settings.blueZoneSurchargePercent + 5,
                            ),
                          })
                        }>
                        <Text style={styles.stepBtnText}>+5%</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </>
              )}

              <View style={styles.divider} />

              <View style={styles.row}>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowLabel}>Tarifa mínima ($/km)</Text>
                  <Text style={styles.rowHint}>
                    Amarillo desde $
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
                      offerPipeline.updateSettings({
                        minRateClpPerKm: Math.max(
                          200,
                          settings.minRateClpPerKm - 50,
                        ),
                      })
                    }>
                    <Text style={styles.stepBtnText}>-50</Text>
                  </TouchableOpacity>
                  <Text style={styles.stepValue}>
                    ${settings.minRateClpPerKm}
                  </Text>
                  <TouchableOpacity
                    style={styles.stepBtn}
                    onPress={() =>
                      offerPipeline.updateSettings({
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
                    Solo exigir destino en Quilicura
                  </Text>
                  <Text style={styles.rowHint}>
                    {settings.workZoneMode === 'DESTINATION_ONLY'
                      ? 'Acepta recoger fuera si termina en Quilicura'
                      : 'Exige origen y destino dentro de Quilicura'}
                  </Text>
                </View>
                <Switch
                  value={settings.workZoneMode === 'DESTINATION_ONLY'}
                  onValueChange={val =>
                    offerPipeline.updateSettings({
                      workZoneMode: val ? 'DESTINATION_ONLY' : 'BOTH_INSIDE',
                    })
                  }
                />
              </View>

              <View style={styles.divider} />

              <View style={styles.row}>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowLabel}>
                    Incluir distancia de recogida
                  </Text>
                  <Text style={styles.rowHint}>
                    Recogida: {offer.pickupKm ?? 0} km · Viaje:{' '}
                    {offer.tripKm ?? 0} km
                  </Text>
                </View>
                <Switch
                  value={settings.includePickupDistance}
                  onValueChange={val =>
                    offerPipeline.updateSettings({includePickupDistance: val})
                  }
                />
              </View>

              <View style={styles.divider} />

              <TouchableOpacity
                style={styles.resetBtn}
                onPress={confirmResetSettings}>
                <Text style={styles.resetBtnText}>
                  Restaurar valores por defecto
                </Text>
              </TouchableOpacity>
            </View>

            {/* Inspector técnico plegable */}
            <TouchableOpacity
              style={styles.debugBox}
              activeOpacity={0.8}
              onPress={() => setInspectorOpen(prev => !prev)}>
              <View style={styles.debugHeader}>
                <Text style={styles.debugTitle}>
                  Inspector técnico (OfferParser)
                </Text>
                <Text style={styles.debugChevron}>
                  {inspectorOpen ? 'Ocultar ▲' : 'Ver ▼'}
                </Text>
              </View>
              {inspectorOpen && (
                <View style={styles.debugBody}>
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
              )}
            </TouchableOpacity>
          </>
        )}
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
  headerTitleWrap: {
    flex: 1,
    paddingRight: 10,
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
    marginBottom: 14,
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
  simActionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
  },
  simActionHalf: {
    flex: 1,
    marginBottom: 0,
  },
  overlayActionPrimary: {
    backgroundColor: '#0284C7',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    marginBottom: 16,
  },
  alertTestBtn: {
    backgroundColor: '#6D28D9',
    borderRadius: 10,
    paddingVertical: 10,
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
  timerText: {
    color: '#FEF08A',
    fontSize: 13,
    fontWeight: '700',
    marginTop: 6,
  },
  sectionTitle: {
    color: '#CBD5E1',
    fontSize: 13,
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
  debugHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  debugTitle: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '700',
  },
  debugChevron: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '700',
  },
  debugBody: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#1F2937',
  },
  debugLine: {
    color: '#CBD5E1',
    fontSize: 12,
    marginBottom: 2,
  },
  historyTopBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  clearBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#334155',
  },
  clearBtnText: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '700',
  },
  emptyBox: {
    backgroundColor: '#1E293B',
    borderRadius: 14,
    padding: 20,
    alignItems: 'center',
  },
  emptyTitle: {
    color: '#F8FAFC',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 6,
  },
  emptyHint: {
    color: '#94A3B8',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  historyCard: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
    borderLeftWidth: 4,
  },
  historyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  historyBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    marginRight: 8,
  },
  historyBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  historyRate: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  historyTime: {
    color: '#94A3B8',
    fontSize: 11,
  },
  historyMeta: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 4,
  },
  historyAddr: {
    color: '#94A3B8',
    fontSize: 12,
  },
  historyReason: {
    color: '#E2E8F0',
    fontSize: 11,
    marginTop: 5,
    fontWeight: '600',
  },
});
