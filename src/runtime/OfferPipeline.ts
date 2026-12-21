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
}

type StateListener = (state: PipelineState) => void;

class OfferPipelineController {
  private readonly storage: HydratableStorage | InMemoryStorage;
  private readonly store: SettingsStore;
  private readonly historyStore: OfferHistoryStore;
  private readonly listeners = new Set<StateListener>();

  private state: PipelineState;
  private started = false;
  private overlayVisible = false;

  constructor() {
    const nativeDriver = createNativeStorageDriver();
    this.storage = nativeDriver
      ? new HydratableStorage(nativeDriver)
      : new InMemoryStorage();
    this.store = new SettingsStore(this.storage);
    this.historyStore = new OfferHistoryStore(this.storage);
    this.state = {
      settings: this.store.getAll(),
      serviceConnected: false,
      notificationListenerEnabled: false,
      liveSnapshot: null,
      history: this.historyStore.getAll(),
    };
  }

  start(): void {
    if (this.started || !isNativeBridgeAvailable()) {
      return;
    }
    this.started = true;

    if (this.storage instanceof HydratableStorage) {
      this.storage
        .hydrate([SETTINGS_STORAGE_KEY, HISTORY_STORAGE_KEY])
        .then(() => {
          this.setState({
            settings: this.store.getAll(),
            history: this.historyStore.getAll(),
          });
        })
        .catch(() => {});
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

  resetSettings(): void {
    const defaults = this.store.reset();
    this.setState({settings: defaults});
    this.hideOverlayIfVisible();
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

    const evaluated = evaluateOffer(parsed, currentSettings, {now});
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
