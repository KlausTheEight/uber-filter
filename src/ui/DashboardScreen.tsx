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
import {
  getBaseBlueZonesForEdition,
  getBaseRedZonesForEdition,
} from '../config/editionConfig';
import {OfferHistoryEntry} from '../data/offerHistoryStore';
import {
  getEffectiveBlueZonesSummary,
  getEffectiveRedZonesSummary,
} from '../data/zoneOverridesStore';
import {buildOverlayPayload} from '../domain/OverlayMapper';
import {parseOfferFromTextNodes} from '../domain/parser/OfferParser';
import {inspectAddressZoneStatus} from '../domain/parser/StreetExtractor';
import {
  computeBlueZoneMinRate,
  DEFAULT_BLUE_ZONES,
} from '../domain/rules/BlueZoneRule';
import {evaluateOffer, formatRuleReason} from '../domain/RulesEngine';
import {MetricTone, TrafficLight} from '../domain/types';
import {
  openAccessibilitySettings,
  openAppDetailsSettings,
  openBatteryOptimizationSettings,
  openNotificationListenerSettings,
  showNativeOverlay,
  showPersistentAlert,
} from '../native/AccessibilityBridge';
import {offerPipeline, PipelineState} from '../runtime/OfferPipeline';
import {getSimulatorPresetsForEdition} from './OfferSimulatorPresets';
import {OnboardingModal, shouldAutoShowOnboarding} from './OnboardingModal';
import {ZoneStreetsModal, ZoneTab} from './ZoneStreetsModal';

type DashboardTab = 'LIVE' | 'HISTORY' | 'SIMULATOR';

const LIGHT_THEME: Record<
  TrafficLight,
  {accent: string; badgeBg: string; label: string}
> = {
  GREEN: {accent: '#22C55E', badgeBg: '#15803D', label: 'VERDE'},
  YELLOW: {accent: '#EAB308', badgeBg: '#A16207', label: 'AMARILLO'},
  BLUE: {accent: '#3B82F6', badgeBg: '#1D4ED8', label: 'AZUL'},
  RED: {accent: '#EF4444', badgeBg: '#B91C1C', label: 'ROJO'},
  UNKNOWN: {accent: '#64748B', badgeBg: '#334155', label: 'REVISAR'},
};

const TONE_THEME: Record<
  MetricTone,
  {bg: string; border: string; value: string; label: string}
> = {
  GREEN: {
    bg: 'rgba(21, 128, 61, 0.24)',
    border: '#22C55E',
    value: '#86EFAC',
    label: '#BBF7D0',
  },
  YELLOW: {
    bg: 'rgba(161, 98, 7, 0.28)',
    border: '#EAB308',
    value: '#FDE047',
    label: '#FEF08A',
  },
  BLUE: {
    bg: 'rgba(29, 78, 216, 0.28)',
    border: '#3B82F6',
    value: '#93C5FD',
    label: '#BFDBFE',
  },
  RED: {
    bg: 'rgba(185, 28, 28, 0.28)',
    border: '#EF4444',
    value: '#FCA5A5',
    label: '#FECACA',
  },
  NEUTRAL: {
    bg: 'rgba(30, 41, 59, 0.45)',
    border: '#334155',
    value: '#94A3B8',
    label: '#64748B',
  },
};

function formatTimeShort(timestampMs: number): string {
  return new Date(timestampMs).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatClpSimple(value: number | null | undefined): string {
  if (value === null || value === undefined) {
    return 'n/d';
  }
  const rounded = Math.round(value);
  return `$${rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

function formatClpCompactHour(value: number | null | undefined): string {
  if (value === null || value === undefined) {
    return '--/h';
  }
  return `${formatClpSimple(value)}/h`;
}

export function DashboardScreen(): React.JSX.Element {
  const [pipelineState, setPipelineState] = useState<PipelineState>(() =>
    offerPipeline.getState(),
  );
  const [activeTab, setActiveTab] = useState<DashboardTab>('LIVE');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(() => {
    const initialPresets = getSimulatorPresetsForEdition(
      offerPipeline.getState().edition.edition,
    );
    return initialPresets[0].id;
  });
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);
  const [streetsModalOpen, setStreetsModalOpen] = useState<boolean>(false);
  const [streetsModalTab, setStreetsModalTab] = useState<ZoneTab>('RED');
  const [onboardingManualOpen, setOnboardingManualOpen] = useState<boolean>(false);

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
    zoneOverrides,
    edition,
    storageHydrated,
  } = pipelineState;

  const onboardingVisible =
    onboardingManualOpen ||
    shouldAutoShowOnboarding({
      showOnboarding: edition.showOnboarding,
      storageHydrated,
      onboardingCompleted: settings.onboardingCompleted,
    });

  const baseRedZones = useMemo(
    () => getBaseRedZonesForEdition(edition),
    [edition],
  );
  const baseBlueZones = useMemo(
    () => getBaseBlueZonesForEdition(edition),
    [edition],
  );
  const redZonesSummary = useMemo(
    () => getEffectiveRedZonesSummary(zoneOverrides, baseRedZones),
    [zoneOverrides, baseRedZones],
  );
  const blueZonesSummary = useMemo(
    () => getEffectiveBlueZonesSummary(zoneOverrides, baseBlueZones),
    [zoneOverrides, baseBlueZones],
  );
  const primaryBlueZoneName = useMemo(
    () =>
      edition.useQuilicuraBaseZones
        ? DEFAULT_BLUE_ZONES.find(z => z.enabled)?.name ?? 'Zona Azul'
        : 'Recargo',
    [edition.useQuilicuraBaseZones],
  );

  const simulatorPresets = useMemo(
    () => getSimulatorPresetsForEdition(edition.edition),
    [edition.edition],
  );
  const selectedPreset =
    simulatorPresets.find(item => item.id === selectedPresetId) ??
    simulatorPresets[0];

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
    const evaluated = evaluateOffer(parsed, settings, {
      zoneOverrides,
      useDefaultBaseZones: edition.useQuilicuraBaseZones,
    });
    return {offer: parsed, evaluation: evaluated};
  }, [
    activeTextNodes,
    settings,
    activeTab,
    liveSnapshot,
    zoneOverrides,
    edition.useQuilicuraBaseZones,
  ]);

  const theme = LIGHT_THEME[evaluation.light];
  const tariffChip = TONE_THEME[evaluation.tariffTone ?? 'NEUTRAL'];
  const hourlyChip = TONE_THEME[evaluation.hourlyTone ?? 'NEUTRAL'];
  const durationChip = TONE_THEME[evaluation.durationTone ?? 'NEUTRAL'];

  const liveCapturedAt = liveSnapshot
    ? formatTimeShort(liveSnapshot.timestampMs)
    : null;

  const headerSubtitle = useMemo(() => {
    const parts = [
      `Mín $${settings.minRateClpPerKm}/km`,
      `Ref $${Math.round(settings.minRateClpPerHour / 1000)}k/h`,
    ];
    if (settings.autoRejectEnabled) {
      const slowPart = settings.enableYellowAutoReject
        ? `/${settings.yellowAutoRejectSeconds}s`
        : '';
      parts.push(`Auto ${settings.redAutoRejectSeconds}s${slowPart}`);
    } else {
      parts.push('Auto OFF');
    }
    return parts.join(' · ');
  }, [settings]);

  const durationMainLabel = useMemo(() => {
    const mins = evaluation.totalMinutes;
    const tier = evaluation.durationTier ?? 'UNKNOWN';
    if (mins === null || mins === undefined) {
      return '-- min';
    }
    return tier !== 'UNKNOWN' ? `${tier} · ${mins}m` : `${mins} min`;
  }, [evaluation.totalMinutes, evaluation.durationTier]);

  const durationSubLabel = useMemo(() => {
    if (offer.pickupMinutes != null && offer.tripMinutes != null) {
      return `Rec ${offer.pickupMinutes} + ${offer.tripMinutes}m`;
    }
    if (evaluation.durationTier === 'S') {
      return 'Viaje corto';
    }
    if (evaluation.durationTier === 'M') {
      return 'Viaje mediano';
    }
    if (evaluation.durationTier === 'L') {
      return 'Viaje largo';
    }
    return 'Duración';
  }, [offer.pickupMinutes, offer.tripMinutes, evaluation.durationTier]);

  const formatOverrideDelta = (added: number, excluded: number): string => {
    const bits: string[] = [];
    if (added > 0) {
      bits.push(`+${added}`);
    }
    if (excluded > 0) {
      bits.push(`-${excluded}`);
    }
    return bits.length > 0 ? ` (${bits.join(' / ')})` : '';
  };

  const confirmAddRedStreet = (street: string, isMoveFromBlue = false) => {
    Alert.alert(
      isMoveFromBlue ? 'Mover a Zona Roja' : 'Agregar a Zona Roja',
      `¿Bloquear "${street}" como Zona Roja?${
        isMoveFromBlue ? '\n(Se quitará de Zona Azul personalizada)' : ''
      }\nAplicará de inmediato en ofertas en vivo.`,
      [
        {text: 'Cancelar', style: 'cancel'},
        {
          text: 'Bloquear',
          style: 'destructive',
          onPress: () => {
            offerPipeline.addRedZoneStreet(street);
          },
        },
      ],
    );
  };

  const confirmExcludeRedStreet = (matchedStreet: string) => {
    Alert.alert(
      'Quitar de Zona Roja',
      `¿Excluir "${matchedStreet}" de Zona Roja?\nDejará de bloquear ofertas con esa calle.`,
      [
        {text: 'Cancelar', style: 'cancel'},
        {
          text: 'Quitar',
          onPress: () => {
            offerPipeline.excludeRedZoneStreet(matchedStreet);
          },
        },
      ],
    );
  };

  const confirmAddBlueStreet = (street: string) => {
    Alert.alert(
      'Agregar a Zona Azul',
      `¿Marcar "${street}" como Zona Azul (+${settings.blueZoneSurchargePercent}% para verde)?`,
      [
        {text: 'Cancelar', style: 'cancel'},
        {
          text: 'Agregar',
          onPress: () => {
            offerPipeline.addBlueZoneStreet(street);
          },
        },
      ],
    );
  };

  const confirmExcludeBlueStreet = (matchedStreet: string) => {
    Alert.alert(
      'Quitar de Zona Azul',
      `¿Excluir "${matchedStreet}" de Zona Azul?\nVolverá a evaluarse con tarifa normal.`,
      [
        {text: 'Cancelar', style: 'cancel'},
        {
          text: 'Quitar',
          onPress: () => {
            offerPipeline.excludeBlueZoneStreet(matchedStreet);
          },
        },
      ],
    );
  };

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
          badgePrefix: edition.badgePrefix,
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

  const totalOverridesCount =
    zoneOverrides.redAdded.length +
    zoneOverrides.redExcluded.length +
    zoneOverrides.blueAdded.length +
    zoneOverrides.blueExcluded.length;

  const openStreetsModal = (tab: ZoneTab = 'RED') => {
    setStreetsModalTab(tab);
    setStreetsModalOpen(true);
  };

  const readableReasons = evaluation.allReasons
    .map(formatRuleReason)
    .join(' · ');

  const renderHistoryAddressBlock = (
    prefix: 'Origen' | 'Destino',
    rawAddress: string | null,
  ) => {
    if (!rawAddress) {
      return null;
    }
    const status = inspectAddressZoneStatus(rawAddress, zoneOverrides, {
      baseRedZones,
      baseBlueZones,
    });
    const street = status.cleanedStreet;

    return (
      <View style={styles.historyAddrBlock}>
        <Text style={styles.historyAddr} numberOfLines={1}>
          {prefix}: {rawAddress}
        </Text>
        {(status.redMatchedValue || status.blueMatchedValue || street) && (
          <View style={styles.historyActionsRow}>
            {status.redMatchedValue ? (
              <>
                <View style={[styles.zoneTag, styles.zoneTagRed]}>
                  <Text style={styles.zoneTagRedText} numberOfLines={1}>
                    Roja: {status.redMatchedValue}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.quickActionNeutral}
                  onPress={() =>
                    confirmExcludeRedStreet(status.redMatchedValue!)
                  }>
                  <Text style={styles.quickActionNeutralText}>
                    Quitar de Roja
                  </Text>
                </TouchableOpacity>
              </>
            ) : status.blueMatchedValue ? (
              <>
                <View style={[styles.zoneTag, styles.zoneTagBlue]}>
                  <Text style={styles.zoneTagBlueText} numberOfLines={1}>
                    Azul: {status.blueMatchedValue}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.quickActionNeutral}
                  onPress={() =>
                    confirmExcludeBlueStreet(status.blueMatchedValue!)
                  }>
                  <Text style={styles.quickActionNeutralText}>
                    Quitar de Azul
                  </Text>
                </TouchableOpacity>
                {street && (
                  <TouchableOpacity
                    style={styles.quickActionRed}
                    onPress={() => confirmAddRedStreet(street, true)}>
                    <Text style={styles.quickActionRedText}>Mover a Roja</Text>
                  </TouchableOpacity>
                )}
              </>
            ) : street ? (
              <>
                <TouchableOpacity
                  style={styles.quickActionRed}
                  onPress={() => confirmAddRedStreet(street)}>
                  <Text style={styles.quickActionRedText}>+ Roja</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.quickActionBlue}
                  onPress={() => confirmAddBlueStreet(street)}>
                  <Text style={styles.quickActionBlueText}>+ Azul</Text>
                </TouchableOpacity>
                {!edition.useQuilicuraBaseZones &&
                  status.cleanedSector &&
                  status.cleanedSector.toLowerCase() !== street.toLowerCase() && (
                    <TouchableOpacity
                      style={styles.quickActionRed}
                      onPress={() => confirmAddRedStreet(status.cleanedSector!)}>
                      <Text style={styles.quickActionRedText}>
                        + {status.cleanedSector} (Roja)
                      </Text>
                    </TouchableOpacity>
                  )}
              </>
            ) : null}
          </View>
        )}
      </View>
    );
  };

  const renderHistoryCard = (item: OfferHistoryEntry) => {
    const itemTheme = LIGHT_THEME[item.light];
    const reasons = item.allReasons.map(formatRuleReason).join(' · ');
    const durTone = TONE_THEME[item.durationTone ?? 'NEUTRAL'];
    const hrTone = TONE_THEME[item.hourlyTone ?? 'NEUTRAL'];
    const hasDuration =
      item.totalMinutes !== null && item.totalMinutes !== undefined;
    const tierPrefix =
      item.durationTier && item.durationTier !== 'UNKNOWN'
        ? `${item.durationTier} · `
        : '';

    return (
      <View
        key={`${item.offerHash}_${item.timestampMs}`}
        style={[
          styles.historyCard,
          {borderLeftColor: itemTheme.accent},
        ]}>
        <View style={styles.historyHeader}>
          <View
            style={[styles.historyBadge, {backgroundColor: itemTheme.badgeBg}]}>
            <Text style={styles.historyBadgeText}>{itemTheme.label}</Text>
          </View>
          <Text style={styles.historyRate}>
            {item.rateClpPerKm !== null
              ? `${formatClpSimple(item.rateClpPerKm)}/km`
              : 'Sin tarifa'}
          </Text>
          {hasDuration && (
            <View
              style={[
                styles.historyPill,
                {backgroundColor: durTone.bg, borderColor: durTone.border},
              ]}>
              <Text style={[styles.historyPillText, {color: durTone.value}]}>
                {tierPrefix}
                {item.totalMinutes}m
              </Text>
            </View>
          )}
          <Text style={styles.historyTime}>
            {formatTimeShort(item.timestampMs)}
          </Text>
        </View>

        <View style={styles.historyMetaRow}>
          <Text style={styles.historyMeta}>
            {formatClpSimple(item.priceClp)} ·{' '}
            {item.totalKm !== null ? `${item.totalKm} km` : 'km n/d'} ·{' '}
            {item.isCash ? 'Efectivo' : 'Tarjeta'}
          </Text>
          {item.rateClpPerHour != null && (
            <Text style={[styles.historyHourly, {color: hrTone.value}]}>
              {formatClpCompactHour(item.rateClpPerHour)}
            </Text>
          )}
        </View>

        {renderHistoryAddressBlock('Origen', item.originText)}
        {renderHistoryAddressBlock('Destino', item.destinationText)}
        <Text style={styles.historyReason}>{reasons}</Text>
      </View>
    );
  };

  const isWaitingLive = activeTab === 'LIVE' && !liveSnapshot;

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}>
        <View style={styles.headerRow}>
          <View style={styles.headerTitleWrap}>
            <Text style={styles.appTitle}>{edition.headerTitle}</Text>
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

        {/* Aviso rápido de permisos pendientes en edición pública */}
        {edition.showOnboarding && !serviceConnected && (
          <TouchableOpacity
            style={styles.setupBanner}
            onPress={() => setOnboardingManualOpen(true)}>
            <Text style={styles.setupBannerTitle}>
              Falta activar Accesibilidad
            </Text>
            <Text style={styles.setupBannerHint}>
              Toca aquí para ver la guía paso a paso (incluye "Ajustes restringidos") →
            </Text>
          </TouchableOpacity>
        )}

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
              <View style={styles.historyHeaderActions}>
                <TouchableOpacity
                  style={styles.managePillBtn}
                  onPress={() => openStreetsModal('RED')}>
                  <Text style={styles.managePillBtnText}>
                    Calles{totalOverridesCount > 0 ? ` (${totalOverridesCount})` : ''}
                  </Text>
                </TouchableOpacity>
                {history.length > 0 && (
                  <TouchableOpacity
                    style={styles.clearBtn}
                    onPress={confirmClearHistory}>
                    <Text style={styles.clearBtnText}>Limpiar</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>

            {history.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>Sin ofertas registradas</Text>
                <Text style={styles.emptyHint}>
                  Las solicitudes que recibas en Uber Driver quedarán guardadas
                  aquí (máximo 20) para que puedas revisar calles, tarifas y
                  ajustar Zonas Rojas/Azules con un toque al terminar tu turno.
                </Text>
              </View>
            ) : (
              history.map(renderHistoryCard)
            )}
          </View>
        ) : (
          <>
            {/* Tarjeta HUD Semáforo */}
            <View
              style={[
                styles.hudCard,
                {borderLeftColor: isWaitingLive ? '#475569' : theme.accent},
              ]}>
              <View style={styles.lightCardHeader}>
                <View
                  style={[
                    styles.badge,
                    {
                      backgroundColor: isWaitingLive
                        ? '#334155'
                        : theme.badgeBg,
                    },
                  ]}>
                  <Text style={styles.badgeText}>
                    {isWaitingLive ? 'EN ESPERA' : theme.label}
                  </Text>
                </View>
                {activeTab === 'LIVE' && liveCapturedAt ? (
                  <Text style={styles.clockBadge}>{liveCapturedAt}</Text>
                ) : activeTab === 'SIMULATOR' ? (
                  <Text style={styles.clockBadge}>Simulación</Text>
                ) : null}
              </View>

              <Text style={styles.headline}>
                {isWaitingLive ? 'ESPERANDO OFERTA' : evaluation.displayHeadline}
              </Text>
              <Text style={styles.subline}>
                {isWaitingLive
                  ? 'Conéctate en Uber Driver para evaluar ofertas en vivo'
                  : evaluation.displaySubline}
              </Text>

              {/* 3 Chips KPI independientes */}
              <View style={styles.kpiRow}>
                <View
                  style={[
                    styles.kpiChip,
                    {
                      backgroundColor: tariffChip.bg,
                      borderColor: tariffChip.border,
                    },
                  ]}>
                  <Text
                    style={[styles.kpiValue, {color: tariffChip.value}]}
                    numberOfLines={1}>
                    {evaluation.rateClpPerKm !== null
                      ? `${formatClpSimple(evaluation.rateClpPerKm)}/km`
                      : '--/km'}
                  </Text>
                  <Text style={[styles.kpiLabel, {color: tariffChip.label}]}>
                    Tarifa km
                  </Text>
                </View>

                <View
                  style={[
                    styles.kpiChip,
                    {
                      backgroundColor: hourlyChip.bg,
                      borderColor: hourlyChip.border,
                    },
                  ]}>
                  <Text
                    style={[styles.kpiValue, {color: hourlyChip.value}]}
                    numberOfLines={1}>
                    {formatClpCompactHour(evaluation.rateClpPerHour)}
                  </Text>
                  <Text style={[styles.kpiLabel, {color: hourlyChip.label}]}>
                    Proy. hora
                  </Text>
                </View>

                <View
                  style={[
                    styles.kpiChip,
                    {
                      backgroundColor: durationChip.bg,
                      borderColor: durationChip.border,
                    },
                  ]}>
                  <Text
                    style={[styles.kpiValue, {color: durationChip.value}]}
                    numberOfLines={1}>
                    {durationMainLabel}
                  </Text>
                  <Text
                    style={[styles.kpiLabel, {color: durationChip.label}]}
                    numberOfLines={1}>
                    {durationSubLabel}
                  </Text>
                </View>
              </View>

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

              {!isWaitingLive && (
                <Text style={styles.reasonsText}>{readableReasons}</Text>
              )}

              {!isWaitingLive && evaluation.autoRejectDelaySec !== null && (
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
                  {simulatorPresets.map(preset => {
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

            {/* Sección Métricas de tiempo (informativo) */}
            <Text style={styles.sectionTitle}>
              Métricas de tiempo (informativo)
            </Text>
            <View style={styles.panel}>
              <View style={styles.row}>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowLabel}>Referencia ganancia/hora</Text>
                  <Text style={styles.rowHint}>
                    Verde desde {formatClpSimple(settings.minRateClpPerHour)}/h
                    (no rechaza)
                  </Text>
                </View>
                <View style={styles.stepper}>
                  <TouchableOpacity
                    style={styles.stepBtn}
                    onPress={() =>
                      offerPipeline.updateSettings({
                        minRateClpPerHour: Math.max(
                          5000,
                          settings.minRateClpPerHour - 1000,
                        ),
                      })
                    }>
                    <Text style={styles.stepBtnText}>-1k</Text>
                  </TouchableOpacity>
                  <Text style={styles.stepValue}>
                    ${Math.round(settings.minRateClpPerHour / 1000)}k
                  </Text>
                  <TouchableOpacity
                    style={styles.stepBtn}
                    onPress={() =>
                      offerPipeline.updateSettings({
                        minRateClpPerHour: Math.min(
                          30000,
                          settings.minRateClpPerHour + 1000,
                        ),
                      })
                    }>
                    <Text style={styles.stepBtnText}>+1k</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.divider} />

              <View style={styles.row}>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowLabel}>Viaje corto S (menor a)</Text>
                  <Text style={styles.rowHint}>
                    Recogida + viaje por debajo de{' '}
                    {settings.shortTripLimitMinutes} min
                  </Text>
                </View>
                <View style={styles.stepper}>
                  <TouchableOpacity
                    style={styles.stepBtn}
                    onPress={() =>
                      offerPipeline.updateSettings({
                        shortTripLimitMinutes: Math.max(
                          5,
                          settings.shortTripLimitMinutes - 1,
                        ),
                      })
                    }>
                    <Text style={styles.stepBtnText}>-1m</Text>
                  </TouchableOpacity>
                  <Text style={styles.stepValue}>
                    {settings.shortTripLimitMinutes}m
                  </Text>
                  <TouchableOpacity
                    style={styles.stepBtn}
                    onPress={() => {
                      const nextShort = Math.min(
                        25,
                        settings.shortTripLimitMinutes + 1,
                      );
                      offerPipeline.updateSettings({
                        shortTripLimitMinutes: nextShort,
                        mediumTripLimitMinutes: Math.max(
                          settings.mediumTripLimitMinutes,
                          nextShort + 2,
                        ),
                      });
                    }}>
                    <Text style={styles.stepBtnText}>+1m</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.divider} />

              <View style={styles.row}>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowLabel}>Viaje mediano M (hasta)</Text>
                  <Text style={styles.rowHint}>
                    Largo (L): más de {settings.mediumTripLimitMinutes} min
                  </Text>
                </View>
                <View style={styles.stepper}>
                  <TouchableOpacity
                    style={styles.stepBtn}
                    onPress={() =>
                      offerPipeline.updateSettings({
                        mediumTripLimitMinutes: Math.max(
                          settings.shortTripLimitMinutes + 2,
                          settings.mediumTripLimitMinutes - 1,
                        ),
                      })
                    }>
                    <Text style={styles.stepBtnText}>-1m</Text>
                  </TouchableOpacity>
                  <Text style={styles.stepValue}>
                    {settings.mediumTripLimitMinutes}m
                  </Text>
                  <TouchableOpacity
                    style={styles.stepBtn}
                    onPress={() =>
                      offerPipeline.updateSettings({
                        mediumTripLimitMinutes: Math.min(
                          45,
                          settings.mediumTripLimitMinutes + 1,
                        ),
                      })
                    }>
                    <Text style={styles.stepBtnText}>+1m</Text>
                  </TouchableOpacity>
                </View>
              </View>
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
                    {edition.useQuilicuraBaseZones
                      ? `${redZonesSummary.zoneCount} sectores · ${redZonesSummary.activeStreetCount} calles activas${formatOverrideDelta(
                          redZonesSummary.addedCount,
                          redZonesSummary.excludedCount,
                        )}`
                      : redZonesSummary.activeStreetCount > 0
                        ? `${redZonesSummary.activeStreetCount} calles o sectores bloqueados`
                        : 'Sin calles ni sectores bloqueados aún'}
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
                    {edition.useQuilicuraBaseZones
                      ? `${blueZonesSummary.activeStreetCount} calles activas${formatOverrideDelta(
                          blueZonesSummary.addedCount,
                          blueZonesSummary.excludedCount,
                        )} · exige +${settings.blueZoneSurchargePercent}%`
                      : blueZonesSummary.activeStreetCount > 0
                        ? `${blueZonesSummary.activeStreetCount} zonas · exige +${settings.blueZoneSurchargePercent}%`
                        : `Sin zonas cargadas · exige +${settings.blueZoneSurchargePercent}%`}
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

              <TouchableOpacity
                style={styles.manageStreetsBtn}
                onPress={() => openStreetsModal('RED')}>
                <Text style={styles.manageStreetsBtnText}>
                  {edition.useQuilicuraBaseZones
                    ? 'Gestionar calles (Roja / Azul)'
                    : '+ Agregar / gestionar zonas (Roja y Azul)'}
                  {totalOverridesCount > 0
                    ? ` · ${totalOverridesCount}`
                    : ''}
                </Text>
              </TouchableOpacity>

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

              {edition.showWorkZoneSettings && (
                <>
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
                </>
              )}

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

              {edition.showOnboarding && (
                <>
                  <TouchableOpacity
                    style={styles.guideBtn}
                    onPress={() => setOnboardingManualOpen(true)}>
                    <Text style={styles.guideBtnText}>
                      Guía de permisos y configuración inicial
                    </Text>
                  </TouchableOpacity>

                  <View style={styles.divider} />
                </>
              )}

              <TouchableOpacity
                style={styles.resetBtn}
                onPress={confirmResetSettings}>
                <Text style={styles.resetBtnText}>
                  Restaurar valores por defecto
                </Text>
              </TouchableOpacity>
            </View>

            {/* Inspector técnico plegable (solo edición personal) */}
            {edition.showTechnicalInspector && (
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
                      Tiempos: Recogida {offer.pickupMinutes ?? '-'}m · Viaje{' '}
                      {offer.tripMinutes ?? '-'}m · Total{' '}
                      {offer.totalMinutes ?? '-'}m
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
            )}
          </>
        )}
      </ScrollView>

      <ZoneStreetsModal
        visible={streetsModalOpen}
        initialTab={streetsModalTab}
        edition={edition}
        zoneOverrides={zoneOverrides}
        onImportJson={(rawText, mode) =>
          offerPipeline.importZoneOverrides(rawText, mode)
        }
        onClose={() => setStreetsModalOpen(false)}
        onAddRed={street => offerPipeline.addRedZoneStreet(street)}
        onExcludeRed={street => offerPipeline.excludeRedZoneStreet(street)}
        onRestoreRed={street => offerPipeline.restoreRedZoneStreet(street)}
        onRemoveCustomRed={street =>
          offerPipeline.removeCustomRedZoneStreet(street)
        }
        onAddBlue={street => offerPipeline.addBlueZoneStreet(street)}
        onExcludeBlue={street => offerPipeline.excludeBlueZoneStreet(street)}
        onRestoreBlue={street => offerPipeline.restoreBlueZoneStreet(street)}
        onRemoveCustomBlue={street =>
          offerPipeline.removeCustomBlueZoneStreet(street)
        }
        onResetAll={() => offerPipeline.resetZoneOverrides()}
      />

      <OnboardingModal
        visible={onboardingVisible}
        appName={edition.appName}
        settings={settings}
        serviceConnected={serviceConnected}
        notificationListenerEnabled={notificationListenerEnabled}
        onUpdateSettings={partial => offerPipeline.updateSettings(partial)}
        onOpenAppDetails={openAppDetailsSettings}
        onOpenAccessibility={openAccessibilitySettings}
        onOpenNotifications={openNotificationListenerSettings}
        onOpenBatterySettings={openBatteryOptimizationSettings}
        onRefreshPermissions={() => {
          void offerPipeline.syncNativeState();
        }}
        onComplete={() => {
          setOnboardingManualOpen(false);
          offerPipeline.completeOnboarding();
        }}
      />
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
  hudCard: {
    backgroundColor: '#111827',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#1F2937',
    borderLeftWidth: 6,
    padding: 15,
    marginBottom: 18,
  },
  lightCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 11,
    letterSpacing: 0.6,
  },
  clockBadge: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '600',
  },
  headline: {
    color: '#F8FAFC',
    fontSize: 20,
    fontWeight: '800',
  },
  subline: {
    color: '#CBD5E1',
    fontSize: 13,
    marginTop: 3,
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  kpiChip: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  kpiValue: {
    fontSize: 14,
    fontWeight: '800',
  },
  kpiLabel: {
    fontSize: 10,
    fontWeight: '600',
    marginTop: 2,
  },
  metricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#1F2937',
  },
  metricText: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '600',
  },
  reasonsText: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 6,
  },
  timerText: {
    color: '#FDE047',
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
  manageStreetsBtn: {
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#172554',
    borderWidth: 1,
    borderColor: '#38BDF8',
    alignItems: 'center',
  },
  manageStreetsBtnText: {
    color: '#7DD3FC',
    fontSize: 13,
    fontWeight: '700',
  },
  historyHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  managePillBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#172554',
    borderWidth: 1,
    borderColor: '#38BDF8',
  },
  managePillBtnText: {
    color: '#7DD3FC',
    fontSize: 12,
    fontWeight: '700',
  },
  setupBanner: {
    backgroundColor: 'rgba(185, 28, 28, 0.22)',
    borderWidth: 1,
    borderColor: '#EF4444',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  setupBannerTitle: {
    color: '#FCA5A5',
    fontSize: 13,
    fontWeight: '800',
  },
  setupBannerHint: {
    color: '#FECACA',
    fontSize: 12,
    marginTop: 2,
  },
  guideBtn: {
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#64748B',
    alignItems: 'center',
  },
  guideBtnText: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '700',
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
    gap: 6,
  },
  historyBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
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
  historyPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  historyPillText: {
    fontSize: 10,
    fontWeight: '800',
  },
  historyTime: {
    color: '#94A3B8',
    fontSize: 11,
  },
  historyMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  historyMeta: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '600',
  },
  historyHourly: {
    fontSize: 12,
    fontWeight: '800',
  },
  historyAddrBlock: {
    marginBottom: 6,
  },
  historyAddr: {
    color: '#CBD5E1',
    fontSize: 12,
  },
  historyActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  zoneTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    maxWidth: '58%',
  },
  zoneTagRed: {
    backgroundColor: 'rgba(185, 28, 28, 0.25)',
    borderColor: '#EF4444',
  },
  zoneTagRedText: {
    color: '#FCA5A5',
    fontSize: 10,
    fontWeight: '700',
  },
  zoneTagBlue: {
    backgroundColor: 'rgba(29, 78, 216, 0.25)',
    borderColor: '#3B82F6',
  },
  zoneTagBlueText: {
    color: '#93C5FD',
    fontSize: 10,
    fontWeight: '700',
  },
  quickActionRed: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(185, 28, 28, 0.35)',
    borderWidth: 1,
    borderColor: '#DC2626',
  },
  quickActionRedText: {
    color: '#FECACA',
    fontSize: 10,
    fontWeight: '800',
  },
  quickActionBlue: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(29, 78, 216, 0.35)',
    borderWidth: 1,
    borderColor: '#2563EB',
  },
  quickActionBlueText: {
    color: '#BFDBFE',
    fontSize: 10,
    fontWeight: '800',
  },
  quickActionNeutral: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: '#334155',
    borderWidth: 1,
    borderColor: '#475569',
  },
  quickActionNeutralText: {
    color: '#E2E8F0',
    fontSize: 10,
    fontWeight: '700',
  },
  historyReason: {
    color: '#94A3B8',
    fontSize: 11,
    marginTop: 4,
    fontWeight: '600',
  },
});
