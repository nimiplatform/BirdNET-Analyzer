import { PRELOADED_RECORDINGS, SEED_FIELD_SIGHTINGS } from './species';
import type { BirdNetStudioState, ColorMapName, SpectrogramSettings } from './types';

export const BIRDNET_STORAGE_KEY = 'birdnet-analyzer-nimi-state-v1';

export const DEFAULT_SPECTROGRAM_SETTINGS: SpectrogramSettings = Object.freeze({
  minFreqHz: 0,
  maxFreqHz: 10000,
  sensitivity: 0.62,
  colorMap: 'dawn-slate',
});

export function createDefaultStudioState(): BirdNetStudioState {
  return {
    version: 1,
    activeRecordingId: PRELOADED_RECORDINGS[0].id,
    sightings: [...SEED_FIELD_SIGHTINGS],
    settings: { ...DEFAULT_SPECTROGRAM_SETTINGS },
  };
}

const VALID_COLOR_MAPS = new Set<ColorMapName>(['inferno', 'viridis', 'dawn-slate']);

export function loadStudioState(storage?: Pick<Storage, 'getItem'> | null): BirdNetStudioState {
  const store =
    storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return createDefaultStudioState();

  try {
    const raw = store.getItem(BIRDNET_STORAGE_KEY);
    if (!raw) return createDefaultStudioState();
    const parsed = JSON.parse(raw) as Partial<BirdNetStudioState>;
    if (!parsed || typeof parsed !== 'object') {
      return createDefaultStudioState();
    }

    const activeRecordingId =
      typeof parsed.activeRecordingId === 'string' &&
      PRELOADED_RECORDINGS.some((r) => r.id === parsed.activeRecordingId)
        ? parsed.activeRecordingId
        : PRELOADED_RECORDINGS[0].id;

    const sightings = Array.isArray(parsed.sightings)
      ? parsed.sightings.filter(
          (item) =>
            item &&
            typeof item === 'object' &&
            typeof item.id === 'string' &&
            typeof item.commonName === 'string',
        )
      : [...SEED_FIELD_SIGHTINGS];

    const s = parsed.settings;
    const settings: SpectrogramSettings = {
      minFreqHz:
        typeof s?.minFreqHz === 'number' && Number.isFinite(s.minFreqHz)
          ? Math.max(0, Math.min(6000, s.minFreqHz))
          : DEFAULT_SPECTROGRAM_SETTINGS.minFreqHz,
      maxFreqHz:
        typeof s?.maxFreqHz === 'number' && Number.isFinite(s.maxFreqHz)
          ? Math.max(4000, Math.min(12000, s.maxFreqHz))
          : DEFAULT_SPECTROGRAM_SETTINGS.maxFreqHz,
      sensitivity:
        typeof s?.sensitivity === 'number' && Number.isFinite(s.sensitivity)
          ? Math.max(0.1, Math.min(0.95, s.sensitivity))
          : DEFAULT_SPECTROGRAM_SETTINGS.sensitivity,
      colorMap:
        typeof s?.colorMap === 'string' && VALID_COLOR_MAPS.has(s.colorMap as ColorMapName)
          ? (s.colorMap as ColorMapName)
          : DEFAULT_SPECTROGRAM_SETTINGS.colorMap,
    };

    return {
      version: 1,
      activeRecordingId,
      sightings,
      settings,
    };
  } catch {
    return createDefaultStudioState();
  }
}

export function saveStudioState(
  state: BirdNetStudioState,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  const store =
    storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return;
  try {
    store.setItem(BIRDNET_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-mode errors gracefully.
  }
}
