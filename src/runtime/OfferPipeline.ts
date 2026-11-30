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
  isNativeBridgeAvailable,
  NativeScreenSnapshot,
  showNativeOverlay,
  subscribeToScreenSnapshots,
} from '../native/AccessibilityBridge';

export interface PipelineState {
  settings: AppSettings;
  serviceConnected: boolean;
  liveSnapshot: NativeScreenSnapshot | null;
  simulateNight: boolean;
}

type StateListener = (state: PipelineState) => void;

export function buildEvaluationDate(forceNight: boolean): Date {
  if (forceNight) {
    return new Date(2026, 10, 28, 22, 0, 0);
  }
  return new Date();
}

class OfferPipelineController {
  private readonly storage: HydratableStorage | InMemoryStorage;
  private readonly store: SettingsStore;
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
    this.state = {
      settings: this.store.getAll(),
      serviceConnected: false,
      liveSnapshot: null,
      simulateNight: false,
    };
  }

  start(): void {
    if (this.started || !isNativeBridgeAvailable()) {
      return;
    }
    this.started = true;

    if (this.storage instanceof HydratableStorage) {
      this.storage
        .hydrate([SETTINGS_STORAGE_KEY])
        .then(() => {
          this.setState({settings: this.store.getAll()});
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
    const [enabled, last] = await Promise.all([
      isAccessibilityServiceEnabled(),
      getLastScreenSnapshot(),
    ]);

    const patch: Partial<PipelineState> = {serviceConnected: enabled};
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
    this.setState({settings: defaults, simulateNight: false});
    this.hideOverlayIfVisible();
  }

  setSimulateNight(value: boolean): void {
    this.setState({simulateNight: value});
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
    const evalDate = buildEvaluationDate(this.state.simulateNight);
    const parsed = parseOfferFromTextNodes(snapshot.textNodes, {
      includePickupDistance: currentSettings.includePickupDistance,
      detectedAtIso: evalDate.toISOString(),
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

    this.setState({
      serviceConnected: true,
      liveSnapshot: snapshot,
    });

    if (currentSettings.overlayEnabled) {
      const evaluated = evaluateOffer(parsed, currentSettings, {
        now: evalDate,
      });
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
