import {
  EditionConfig,
  getActiveEditionConfig,
  getBaseBlueZonesForEdition,
  getBaseRedZonesForEdition,
  getDefaultSettingsForEdition,
} from '../config/editionConfig';
import {
  HISTORY_STORAGE_KEY,
  OfferHistoryEntry,
  OfferHistoryStore,
} from '../data/offerHistoryStore';
import {
  HydratableStorage,
  InMemoryStorage,
  SETTINGS_STORAGE_KEY,
  SettingsStore,
} from '../data/settingsStore';
import {
  ZONE_OVERRIDES_STORAGE_KEY,
  ZoneImportMode,
  ZoneOverrides,
  ZoneOverridesImportResult,
  ZoneOverridesStore,
} from '../data/zoneOverridesStore';
import {buildOverlayPayload, isOfferCandidate} from '../domain/OverlayMapper';
import {parseOfferFromTextNodes} from '../domain/parser/OfferParser';
import {evaluateOffer} from '../domain/RulesEngine';
import {AppSettings} from '../domain/types';
import {
  createNativeStorageDriver,
  getLastScreenSnapshot,
  hideNativeOverlay,
  isAccessibilityServiceEnabled,
  isNotificationListenerEnabled,
  isNativeBridgeAvailable,
  NativeScreenSnapshot,
  showNativeOverlay,
  subscribeToScreenSnapshots,
} from '../native/AccessibilityBridge';

export interface PipelineState {
  settings: AppSettings;
  serviceConnected: boolean;
  notificationListenerEnabled: boolean;
  liveSnapshot: NativeScreenSnapshot | null;
  history: OfferHistoryEntry[];
  zoneOverrides: ZoneOverrides;
  edition: EditionConfig;
  storageHydrated: boolean;
}

type StateListener = (state: PipelineState) => void;

class OfferPipelineController {
  private readonly edition: EditionConfig;
  private readonly storage: HydratableStorage | InMemoryStorage;
  private readonly store: SettingsStore;
  private readonly historyStore: OfferHistoryStore;
  private readonly zoneOverridesStore: ZoneOverridesStore;
  private readonly listeners = new Set<StateListener>();

  private state: PipelineState;
  private started = false;
  private overlayVisible = false;

  constructor() {
    this.edition = getActiveEditionConfig();
    const nativeDriver = createNativeStorageDriver();
    this.storage = nativeDriver
      ? new HydratableStorage(nativeDriver)
      : new InMemoryStorage();
    this.store = new SettingsStore(
      this.storage,
      getDefaultSettingsForEdition(this.edition),
    );
    this.historyStore = new OfferHistoryStore(this.storage);
    this.zoneOverridesStore = new ZoneOverridesStore(
      this.storage,
      getBaseRedZonesForEdition(this.edition),
      getBaseBlueZonesForEdition(this.edition),
    );
    this.state = {
      settings: this.store.getAll(),
      serviceConnected: false,
      notificationListenerEnabled: false,
      liveSnapshot: null,
      history: this.historyStore.getAll(),
      zoneOverrides: this.zoneOverridesStore.load(),
      edition: this.edition,
      storageHydrated: !(this.storage instanceof HydratableStorage),
    };
  }

  start(): void {
    if (this.started || !isNativeBridgeAvailable()) {
      return;
    }
    this.started = true;

    if (this.storage instanceof HydratableStorage) {
      this.storage
        .hydrate([
          SETTINGS_STORAGE_KEY,
          HISTORY_STORAGE_KEY,
          ZONE_OVERRIDES_STORAGE_KEY,
        ])
        .then(() => {
          this.setState({
            settings: this.store.getAll(),
            history: this.historyStore.getAll(),
            zoneOverrides: this.zoneOverridesStore.load(),
            storageHydrated: true,
          });
        })
        .catch(() => {
          this.setState({storageHydrated: true});
        });
    }

    subscribeToScreenSnapshots(snapshot => {
      this.handleIncomingSnapshot(snapshot);
    });

    void this.syncNativeState();
  }

  getState(): PipelineState {
    return this.state;
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async syncNativeState(): Promise<void> {
    if (!isNativeBridgeAvailable()) {
      return;
    }
    const [enabled, notifEnabled, last] = await Promise.all([
      isAccessibilityServiceEnabled(),
      isNotificationListenerEnabled(),
      getLastScreenSnapshot(),
    ]);

    const patch: Partial<PipelineState> = {
      serviceConnected: enabled,
      notificationListenerEnabled: notifEnabled,
    };
    if (last) {
      const parsed = parseOfferFromTextNodes(last.textNodes, {
        includePickupDistance: this.state.settings.includePickupDistance,
      });
      if (
        isOfferCandidate(parsed, {
          packageName: last.packageName,
          textNodes: last.textNodes,
          rejectButtonBounds: last.rejectButtonBounds,
        })
      ) {
        patch.liveSnapshot = last;
      }
    }
    this.setState(patch);
  }

  updateSettings(partial: Partial<AppSettings>): void {
    const next = this.store.update(partial);
    this.setState({settings: next});
    if (partial.overlayEnabled === false) {
      this.hideOverlayIfVisible();
    }
  }

  completeOnboarding(): void {
    const next = this.store.update({onboardingCompleted: true});
    this.setState({settings: next});
  }

  resetSettings(): void {
    const wasOnboarded = this.state.settings.onboardingCompleted === true;
    const defaults = this.store.reset();
    const next = wasOnboarded
      ? this.store.update({onboardingCompleted: true})
      : defaults;
    this.setState({settings: next});
    this.hideOverlayIfVisible();
  }

  addRedZoneStreet(street: string): ZoneOverrides {
    const next = this.zoneOverridesStore.addRedStreet(street);
    this.setState({zoneOverrides: next});
    return next;
  }

  excludeRedZoneStreet(street: string): ZoneOverrides {
    const next = this.zoneOverridesStore.excludeRedStreet(street);
    this.setState({zoneOverrides: next});
    return next;
  }

  restoreRedZoneStreet(street: string): ZoneOverrides {
    const next = this.zoneOverridesStore.restoreRedStreet(street);
    this.setState({zoneOverrides: next});
    return next;
  }

  removeCustomRedZoneStreet(street: string): ZoneOverrides {
    const next = this.zoneOverridesStore.removeCustomRedStreet(street);
    this.setState({zoneOverrides: next});
    return next;
  }

  addBlueZoneStreet(street: string): ZoneOverrides {
    const next = this.zoneOverridesStore.addBlueStreet(street);
    this.setState({zoneOverrides: next});
    return next;
  }

  excludeBlueZoneStreet(street: string): ZoneOverrides {
    const next = this.zoneOverridesStore.excludeBlueStreet(street);
    this.setState({zoneOverrides: next});
    return next;
  }

  restoreBlueZoneStreet(street: string): ZoneOverrides {
    const next = this.zoneOverridesStore.restoreBlueStreet(street);
    this.setState({zoneOverrides: next});
    return next;
  }

  removeCustomBlueZoneStreet(street: string): ZoneOverrides {
    const next = this.zoneOverridesStore.removeCustomBlueStreet(street);
    this.setState({zoneOverrides: next});
    return next;
  }

  importZoneOverrides(
    rawText: string,
    mode: ZoneImportMode = 'MERGE',
  ): ZoneOverridesImportResult {
    const result = this.zoneOverridesStore.importFromJson(rawText, mode);
    if (result.ok && result.overrides) {
      this.setState({zoneOverrides: result.overrides});
    }
    return result;
  }

  resetZoneOverrides(): ZoneOverrides {
    const next = this.zoneOverridesStore.reset();
    this.setState({zoneOverrides: next});
    return next;
  }

  clearHistory(): void {
    const empty = this.historyStore.clear();
    this.setState({history: empty});
  }

  hideOverlay(): void {
    this.overlayVisible = false;
    hideNativeOverlay();
  }

  private hideOverlayIfVisible(): void {
    if (!this.overlayVisible) {
      return;
    }
    this.overlayVisible = false;
    hideNativeOverlay();
  }

  private handleIncomingSnapshot(snapshot: NativeScreenSnapshot): void {
    const currentSettings = this.state.settings;
    const now = new Date();
    const parsed = parseOfferFromTextNodes(snapshot.textNodes, {
      includePickupDistance: currentSettings.includePickupDistance,
      detectedAtIso: now.toISOString(),
      rejectButtonBounds: snapshot.rejectButtonBounds ?? undefined,
    });

    if (
      !isOfferCandidate(parsed, {
        packageName: snapshot.packageName,
        textNodes: snapshot.textNodes,
        rejectButtonBounds: snapshot.rejectButtonBounds,
      })
    ) {
      if (!this.state.serviceConnected) {
        this.setState({serviceConnected: true});
      }
      if (currentSettings.overlayEnabled) {
        this.hideOverlayIfVisible();
      }
      return;
    }

    const evaluated = evaluateOffer(parsed, currentSettings, {
      now,
      zoneOverrides: this.state.zoneOverrides,
      useDefaultBaseZones: this.edition.useQuilicuraBaseZones,
    });
    const nextHistory = this.historyStore.record({
      offerHash: parsed.offerHash,
      timestampMs: snapshot.timestampMs || now.getTime(),
      light: evaluated.light,
      rateClpPerKm: evaluated.rateClpPerKm,
      rateClpPerHour: evaluated.rateClpPerHour ?? null,
      totalMinutes: evaluated.totalMinutes ?? null,
      durationTier: evaluated.durationTier ?? 'UNKNOWN',
      hourlyTone: evaluated.hourlyTone ?? 'NEUTRAL',
      durationTone: evaluated.durationTone ?? 'NEUTRAL',
      priceClp: parsed.priceClp,
      totalKm: parsed.totalKm,
      isCash: parsed.isCash,
      originText: parsed.originText,
      destinationText: parsed.destinationText,
      primaryReason: evaluated.primaryReason,
      allReasons: evaluated.allReasons,
      displayHeadline: evaluated.displayHeadline,
      displaySubline: evaluated.displaySubline,
      packageName: snapshot.packageName,
    });

    this.setState({
      serviceConnected: true,
      liveSnapshot: snapshot,
      history: nextHistory,
    });

    if (currentSettings.overlayEnabled) {
      this.overlayVisible = true;
      void showNativeOverlay(
        buildOverlayPayload(parsed, evaluated, {
          autoHideMs: 15000,
          dryRun: currentSettings.dryRunMode,
          targetPackage: snapshot.packageName,
        }),
      );
    }
  }

  private setState(partial: Partial<PipelineState>): void {
    this.state = {...this.state, ...partial};
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}

export const offerPipeline = new OfferPipelineController();
