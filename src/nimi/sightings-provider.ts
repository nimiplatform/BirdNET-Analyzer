import {
  getNimiShell,
  waitForNimiShell,
  type NimiAppScope,
  type NimiAppSessionSnapshot,
  type NimiShellElement,
} from '@nimiplatform/app-shell';
import type {
  NimiAppIntegrationProvider,
  NimiIntegrationProviderOperation,
} from '@nimiplatform/sdk/app';
import { exportSightingsToEbirdCsv } from '@/core/export-import';
import { loadStudioState } from '@/core/storage';
import type {
  BirdNetStudioState,
  FieldSighting,
  HabitatType,
  SeasonType,
} from '@/core/types';

export const BIRDNET_SIGHTINGS_INTEGRATION_ID =
  'io.github.nimiplatform.birdnet_analyzer.sightings.v1';
export const BIRDNET_SIGHTINGS_DISPLAY_NAME =
  'BirdNET-Analyzer · Ornithology Field Sightings';
export const BIRDNET_SIGHTINGS_LIST_OP = 'sightings.list';
export const BIRDNET_SIGHTINGS_EXPORT_EBIRD_OP = 'sightings.export_ebird_csv';

export interface SightingsListInput {
  readonly habitat?: HabitatType;
  readonly season?: SeasonType;
  readonly query?: string;
  readonly limit?: number;
}

export interface ExportedSightingSummary {
  readonly id: string;
  readonly speciesCode: string;
  readonly commonName: string;
  readonly scientificName: string;
  readonly count: number;
  readonly confidence: number | null;
  readonly observedDate: string;
  readonly observedTime: string;
  readonly season: SeasonType;
  readonly habitat: HabitatType;
  readonly locationName: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly peakFreqHz: number | null;
  readonly timeWindowLabel: string;
  readonly source: string;
  readonly notes: string;
}

export interface SightingsListOutput {
  readonly totalSightings: number;
  readonly uniqueSpeciesCount: number;
  readonly sightings: readonly ExportedSightingSummary[];
}

export interface ExportEbirdCsvInput {
  readonly habitat?: HabitatType;
  readonly season?: SeasonType;
  readonly query?: string;
}

export interface ExportEbirdCsvOutput {
  readonly rowCount: number;
  readonly uniqueSpeciesCount: number;
  readonly csv: string;
  readonly generatedAt: string;
}

const VALID_HABITATS = new Set<HabitatType>([
  'forest',
  'woodland',
  'wetland',
  'garden',
  'meadow',
  'coastal',
]);
const VALID_SEASONS = new Set<SeasonType>(['spring', 'summer', 'autumn', 'winter']);

const SIGHTINGS_LIST_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    habitat: {
      type: 'string',
      enum: ['forest', 'woodland', 'wetland', 'garden', 'meadow', 'coastal'],
    },
    season: {
      type: 'string',
      enum: ['spring', 'summer', 'autumn', 'winter'],
    },
    query: { type: 'string', maxLength: 120 },
    limit: { type: 'integer', minimum: 1, maximum: 200 },
  },
});

const SIGHTINGS_LIST_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    totalSightings: { type: 'integer' },
    uniqueSpeciesCount: { type: 'integer' },
    sightings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          speciesCode: { type: 'string' },
          commonName: { type: 'string' },
          scientificName: { type: 'string' },
          count: { type: 'integer' },
          confidence: { type: ['number', 'null'] },
          observedDate: { type: 'string' },
          observedTime: { type: 'string' },
          season: { type: 'string' },
          habitat: { type: 'string' },
          locationName: { type: 'string' },
          latitude: { type: 'number' },
          longitude: { type: 'number' },
          peakFreqHz: { type: ['integer', 'null'] },
          timeWindowLabel: { type: 'string' },
          source: { type: 'string' },
          notes: { type: 'string' },
        },
        required: [
          'id',
          'speciesCode',
          'commonName',
          'scientificName',
          'count',
          'confidence',
          'observedDate',
          'observedTime',
          'season',
          'habitat',
          'locationName',
          'latitude',
          'longitude',
          'peakFreqHz',
          'timeWindowLabel',
          'source',
          'notes',
        ],
      },
    },
  },
  required: ['totalSightings', 'uniqueSpeciesCount', 'sightings'],
});

const EXPORT_EBIRD_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    habitat: {
      type: 'string',
      enum: ['forest', 'woodland', 'wetland', 'garden', 'meadow', 'coastal'],
    },
    season: {
      type: 'string',
      enum: ['spring', 'summer', 'autumn', 'winter'],
    },
    query: { type: 'string', maxLength: 120 },
  },
});

const EXPORT_EBIRD_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    rowCount: { type: 'integer' },
    uniqueSpeciesCount: { type: 'integer' },
    csv: { type: 'string' },
    generatedAt: { type: 'string' },
  },
  required: ['rowCount', 'uniqueSpeciesCount', 'csv', 'generatedAt'],
});

export const BIRDNET_SIGHTINGS_OPERATIONS: readonly NimiIntegrationProviderOperation[] =
  Object.freeze([
    {
      name: BIRDNET_SIGHTINGS_LIST_OP,
      displayName: 'List local ornithology field sightings',
      description:
        'List BirdNET-Analyzer local field journal sightings with optional habitat, season, and species/location query filters, plus total count and life-list species count.',
      inputSchemaJson: SIGHTINGS_LIST_INPUT_SCHEMA,
      outputSchemaJson: SIGHTINGS_LIST_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
    {
      name: BIRDNET_SIGHTINGS_EXPORT_EBIRD_OP,
      displayName: 'Export field sightings as eBird CSV',
      description:
        'Export local BirdNET-Analyzer field journal sightings (optionally filtered by habitat, season, or query) in eBird Record Format CSV.',
      inputSchemaJson: EXPORT_EBIRD_INPUT_SCHEMA,
      outputSchemaJson: EXPORT_EBIRD_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
  ]);

function filterSightings(
  sightings: readonly FieldSighting[],
  filters: {
    readonly habitat?: HabitatType;
    readonly season?: SeasonType;
    readonly query?: string;
  },
): FieldSighting[] {
  const needle = filters.query?.trim().toLowerCase() ?? '';
  return sightings.filter((item) => {
    if (filters.habitat && item.habitat !== filters.habitat) return false;
    if (filters.season && item.season !== filters.season) return false;
    if (needle) {
      const hay =
        `${item.commonName} ${item.scientificName} ${item.speciesCode} ${item.locationName} ${item.notes}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

export function selectSightingsListPayload(
  state: BirdNetStudioState,
  input: SightingsListInput = {},
): SightingsListOutput {
  const rawLimit =
    typeof input.limit === 'number' && Number.isFinite(input.limit)
      ? Math.trunc(input.limit)
      : 100;
  const limit = Math.max(1, Math.min(200, rawLimit));

  const matched = filterSightings(state.sightings, input);
  const uniqueSpecies = new Set(matched.map((s) => s.speciesCode.toLowerCase()));

  return {
    totalSightings: matched.length,
    uniqueSpeciesCount: uniqueSpecies.size,
    sightings: matched.slice(0, limit).map((s) => ({
      id: s.id,
      speciesCode: s.speciesCode,
      commonName: s.commonName,
      scientificName: s.scientificName,
      count: s.count,
      confidence: s.confidence,
      observedDate: s.observedDate,
      observedTime: s.observedTime,
      season: s.season,
      habitat: s.habitat,
      locationName: s.locationName,
      latitude: s.latitude,
      longitude: s.longitude,
      peakFreqHz: s.peakFreqHz,
      timeWindowLabel: s.timeWindowLabel,
      source: s.source,
      notes: s.notes,
    })),
  };
}

export function selectExportEbirdCsvPayload(
  state: BirdNetStudioState,
  input: ExportEbirdCsvInput = {},
): ExportEbirdCsvOutput {
  const matched = filterSightings(state.sightings, input);
  const uniqueSpecies = new Set(matched.map((s) => s.speciesCode.toLowerCase()));
  return {
    rowCount: matched.length,
    uniqueSpeciesCount: uniqueSpecies.size,
    csv: exportSightingsToEbirdCsv(matched),
    generatedAt: new Date().toISOString(),
  };
}

export function dispatchBirdNetSightingsOperation(
  readState: () => BirdNetStudioState,
  operation: string,
  inputJson: string,
): unknown {
  let parsed: unknown = {};
  if (inputJson && inputJson.trim().length > 0) {
    try {
      parsed = JSON.parse(inputJson) as unknown;
    } catch {
      throw new Error('BIRDNET_INVALID_INPUT');
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('BIRDNET_INVALID_INPUT');
  }

  const obj = parsed as Record<string, unknown>;
  const habitat =
    typeof obj.habitat === 'string' && VALID_HABITATS.has(obj.habitat as HabitatType)
      ? (obj.habitat as HabitatType)
      : undefined;
  const season =
    typeof obj.season === 'string' && VALID_SEASONS.has(obj.season as SeasonType)
      ? (obj.season as SeasonType)
      : undefined;
  const query = typeof obj.query === 'string' ? obj.query : undefined;

  if (operation === BIRDNET_SIGHTINGS_LIST_OP) {
    return selectSightingsListPayload(readState(), {
      habitat,
      season,
      query,
      limit: typeof obj.limit === 'number' ? obj.limit : undefined,
    });
  }

  if (operation === BIRDNET_SIGHTINGS_EXPORT_EBIRD_OP) {
    return selectExportEbirdCsvPayload(readState(), {
      habitat,
      season,
      query,
    });
  }

  throw new Error('BIRDNET_UNSUPPORTED_OPERATION');
}

export async function serveBirdNetSightingsScope(
  provider: NimiAppIntegrationProvider,
  readState: () => BirdNetStudioState,
  signal: AbortSignal,
): Promise<void> {
  const target = await provider.registerProvider({
    integrationId: BIRDNET_SIGHTINGS_INTEGRATION_ID,
    displayName: BIRDNET_SIGHTINGS_DISPLAY_NAME,
    skill:
      'Query local BirdNET-Analyzer ornithology field sightings (species, peak frequency, habitat, season, coordinates) and export eBird Record Format CSV checklists.',
    operations: [...BIRDNET_SIGHTINGS_OPERATIONS],
  });

  try {
    while (!signal.aborted) {
      let batch;
      try {
        batch = await provider.pollProvider({ waitMs: 25_000 });
      } catch {
        if (signal.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }

      for (const call of batch.calls) {
        if (signal.aborted) return;
        let resultJson = '';
        let errorCode = '';
        try {
          if (call.targetRef !== target.targetRef) {
            throw new Error('BIRDNET_TARGET_MISMATCH');
          }
          const payload = dispatchBirdNetSightingsOperation(
            readState,
            call.operation,
            call.inputJson,
          );
          resultJson = JSON.stringify(payload);
        } catch (cause) {
          resultJson = '';
          errorCode =
            cause instanceof Error && /^BIRDNET_[A-Z_]+$/.test(cause.message)
              ? cause.message
              : 'BIRDNET_OPERATION_FAILED';
        }

        if (!signal.aborted) {
          await provider
            .completeProvider({
              callId: call.callId,
              resultJson,
              errorCode,
            })
            .catch(() => undefined);
        }
      }
    }
  } finally {
    await provider
      .unregisterProvider({ targetRef: target.targetRef })
      .catch(() => undefined);
  }
}

export function resolveIntegrationProviderFromScope(
  scope: NimiAppScope,
): NimiAppIntegrationProvider | null {
  const candidate = (
    scope.client as { integration?: Partial<NimiAppIntegrationProvider> }
  ).integration;
  if (
    candidate &&
    typeof candidate.registerProvider === 'function' &&
    typeof candidate.unregisterProvider === 'function' &&
    typeof candidate.pollProvider === 'function' &&
    typeof candidate.completeProvider === 'function'
  ) {
    return candidate as NimiAppIntegrationProvider;
  }
  return null;
}

/**
 * Passively attaches to `<nimi-shell>` and exposes
 * `io.github.nimiplatform.birdnet_analyzer.sightings.v1` via direct
 * `scope.client.integration` whenever a connected Runtime scope is active.
 */
export function attachBirdNetSightingsProvider(
  options: {
    readonly shell?: NimiShellElement | null;
    readonly readState?: () => BirdNetStudioState;
  } = {},
): () => void {
  const readState = options.readState ?? (() => loadStudioState());
  let disposed = false;
  let activeController: AbortController | null = null;
  let activeScopeRef: NimiAppScope | null = null;
  let boundShell: NimiShellElement | null = null;

  const stopCurrent = (): void => {
    activeController?.abort();
    activeController = null;
    activeScopeRef = null;
  };

  const startForScope = (scope: NimiAppScope | null | undefined): void => {
    if (disposed) return;
    if (!scope || scope.signal.aborted) {
      stopCurrent();
      return;
    }
    if (activeScopeRef === scope) return;
    stopCurrent();

    const provider = resolveIntegrationProviderFromScope(scope);
    if (!provider) return;

    const controller = new AbortController();
    activeController = controller;
    activeScopeRef = scope;

    const onScopeAbort = () => controller.abort();
    scope.signal.addEventListener('abort', onScopeAbort, { once: true });

    void serveBirdNetSightingsScope(provider, readState, controller.signal)
      .catch(() => {
        // Provider unavailable or integration.provide not active on this session.
      })
      .finally(() => {
        scope.signal.removeEventListener('abort', onScopeAbort);
        if (activeController === controller) {
          activeController = null;
          activeScopeRef = null;
        }
      });
  };

  const onStateChange = (event: Event): void => {
    const detail = (event as CustomEvent<{ readonly snapshot?: NimiAppSessionSnapshot }>).detail;
    const snapshot = detail?.snapshot ?? boundShell?.snapshot;
    if (!snapshot) return;
    if (snapshot.revoked || snapshot.identity.status === 'signed-out') {
      stopCurrent();
      return;
    }
    if (snapshot.view?.scope) {
      startForScope(snapshot.view.scope);
    } else if (snapshot.runtime?.status !== 'connected') {
      stopCurrent();
    }
  };

  const onScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<{ scope?: NimiAppScope | null }>).detail;
    if (boundShell?.snapshot?.revoked) {
      stopCurrent();
      return;
    }
    startForScope(detail?.scope ?? null);
  };

  const onDisconnected = (): void => stopCurrent();
  const onRevoked = (): void => stopCurrent();

  const bind = (shell: NimiShellElement): void => {
    if (disposed || boundShell === shell) return;
    boundShell = shell;
    shell.addEventListener('nimi:state-change', onStateChange);
    shell.addEventListener('nimi:scope-change', onScopeChange);
    shell.addEventListener('nimi:disconnected', onDisconnected);
    shell.addEventListener('nimi:revoked', onRevoked);
    if (!shell.snapshot?.revoked) {
      startForScope(shell.snapshot?.view?.scope ?? shell.scope);
    }
  };

  const immediate = options.shell ?? getNimiShell();
  if (immediate) {
    bind(immediate);
  } else if (typeof document !== 'undefined') {
    void waitForNimiShell({ timeoutMs: 15_000 })
      .then((shell) => bind(shell))
      .catch(() => undefined);
  }

  return () => {
    disposed = true;
    stopCurrent();
    if (boundShell) {
      boundShell.removeEventListener('nimi:state-change', onStateChange);
      boundShell.removeEventListener('nimi:scope-change', onScopeChange);
      boundShell.removeEventListener('nimi:disconnected', onDisconnected);
      boundShell.removeEventListener('nimi:revoked', onRevoked);
      boundShell = null;
    }
  };
}
