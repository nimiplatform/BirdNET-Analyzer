import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NimiAppSessionSnapshot, NimiShellElement } from '@nimiplatform/app-shell';
import type { NimiAppIntegrationProvider, NimiLocalAppTextTurnEvent } from '@nimiplatform/sdk/app';
import { PRELOADED_RECORDINGS } from '@/core/species';
import { createDefaultStudioState } from '@/core/storage';
import {
  generateOrnithologyFieldGuide,
  GUIDE_MAX_TOKENS,
  ORNITHOLOGY_GUIDE_SLOT_ID,
  parseOrnithologyGuideResponse,
} from '@/nimi/guide';
import {
  getActiveNimiOperationCount,
  getNimiAccountEpoch,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  registerActiveNimiOperation,
  resetNimiLifecycleStateForTests,
  setRequireRuntimeOverride,
  startPassiveNimiLifecycleObserver,
} from '@/nimi/runtime';
import {
  BIRDNET_SIGHTINGS_EXPORT_EBIRD_OP,
  BIRDNET_SIGHTINGS_INTEGRATION_ID,
  BIRDNET_SIGHTINGS_LIST_OP,
  BIRDNET_SIGHTINGS_OPERATIONS,
  dispatchBirdNetSightingsOperation,
  serveBirdNetSightingsScope,
} from '@/nimi/sightings-provider';

function makeSnapshot(overrides: {
  revoked?: boolean;
  viewKey?: string | null;
  identityStatus?: 'signed-in' | 'signed-out' | 'guest';
}): NimiAppSessionSnapshot {
  const viewKey = overrides.viewKey === undefined ? 'view-alice' : overrides.viewKey;
  return {
    revoked: overrides.revoked ?? false,
    view: viewKey ? ({ viewKey, accountId: viewKey } as unknown as NimiAppSessionSnapshot['view']) : null,
    identity: {
      status: overrides.identityStatus ?? (viewKey ? 'signed-in' : 'guest'),
    } as NimiAppSessionSnapshot['identity'],
  } as NimiAppSessionSnapshot;
}

afterEach(() => {
  resetNimiLifecycleStateForTests();
  setRequireRuntimeOverride(null);
});

describe('Nimi App Shell 0.28.0 Passive Lifecycle, Sightings Integration Provider & AI Ornithologist Guide', () => {
  it('treats snapshot.view === null as non-revocation, preserves epoch on transient disconnect, and advances epoch only on revoked / signed-out / viewKey switch', async () => {
    const shell = new EventTarget() as unknown as NimiShellElement & {
      snapshot?: NimiAppSessionSnapshot;
      scope?: unknown;
    };
    shell.snapshot = makeSnapshot({ viewKey: 'view-alice', revoked: false, identityStatus: 'signed-in' });

    const onTransient = vi.fn();
    const onAccountCleared = vi.fn();

    const stop = startPassiveNimiLifecycleObserver({
      onTransientDisconnect: onTransient,
      onAccountCleared,
      resolveShell: async () => shell,
    });

    await Promise.resolve();
    expect(getNimiAccountEpoch()).toBe(0);

    // 1. snapshot.view === null alone is NOT revocation and does NOT advance accountEpoch
    shell.snapshot = makeSnapshot({ viewKey: null, revoked: false, identityStatus: 'guest' });
    shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: shell.snapshot } }));
    expect(getNimiAccountEpoch()).toBe(0);
    expect(onAccountCleared).not.toHaveBeenCalled();

    // 2. Same-view transient disconnect aborts active AI operations but preserves epoch
    shell.snapshot = makeSnapshot({ viewKey: 'view-alice', revoked: false, identityStatus: 'signed-in' });
    const cancelOp1 = vi.fn();
    registerActiveNimiOperation(cancelOp1);
    expect(getActiveNimiOperationCount()).toBe(1);

    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: { scope: null, viewKey: 'view-alice', retained: true, reason: 'transient-disconnect' },
      }),
    );
    expect(cancelOp1).toHaveBeenCalledTimes(1);
    expect(getActiveNimiOperationCount()).toBe(0);
    expect(onTransient).toHaveBeenCalledTimes(1);
    expect(onAccountCleared).not.toHaveBeenCalled();
    expect(getNimiAccountEpoch()).toBe(0);

    // 3. Explicit snapshot.revoked === true advances accountEpoch and aborts ops
    const cancelOp2 = vi.fn();
    registerActiveNimiOperation(cancelOp2);
    shell.snapshot = makeSnapshot({ viewKey: null, revoked: true, identityStatus: 'signed-out' });
    shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: shell.snapshot } }));
    expect(cancelOp2).toHaveBeenCalledTimes(1);
    expect(getNimiAccountEpoch()).toBe(1);
    expect(onAccountCleared).toHaveBeenCalledWith('revoked', 1);

    // 4. Sign in as Alice, then switch account to Bob -> advances accountEpoch
    shell.snapshot = makeSnapshot({ viewKey: 'view-alice', revoked: false, identityStatus: 'signed-in' });
    shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: shell.snapshot } }));
    expect(getNimiAccountEpoch()).toBe(1);

    shell.snapshot = makeSnapshot({ viewKey: 'view-bob', revoked: false, identityStatus: 'signed-in' });
    shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: shell.snapshot } }));
    expect(getNimiAccountEpoch()).toBe(2);
    expect(onAccountCleared).toHaveBeenCalledWith('session-changed', 2);

    // 5. Explicit sign-out advances accountEpoch
    shell.snapshot = makeSnapshot({ viewKey: null, revoked: false, identityStatus: 'signed-out' });
    shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: shell.snapshot } }));
    expect(getNimiAccountEpoch()).toBe(3);
    expect(onAccountCleared).toHaveBeenCalledWith('signed-out', 3);

    stop();
  });

  it('declares sightings integration operations with retryPolicy none & supportsCancel false and dispatches queries', () => {
    expect(BIRDNET_SIGHTINGS_INTEGRATION_ID).toBe(
      'io.github.nimiplatform.birdnet_analyzer.sightings.v1',
    );
    expect(BIRDNET_SIGHTINGS_OPERATIONS).toHaveLength(2);
    for (const op of BIRDNET_SIGHTINGS_OPERATIONS) {
      expect(op.retryPolicy).toBe('none');
      expect(op.supportsCancel).toBe(false);
      expect(op.effect).toBe('read');
    }

    const state = createDefaultStudioState();
    const listResult = dispatchBirdNetSightingsOperation(
      () => state,
      BIRDNET_SIGHTINGS_LIST_OP,
      JSON.stringify({ habitat: 'forest' }),
    ) as { totalSightings: number; uniqueSpeciesCount: number; sightings: Array<{ habitat: string }> };

    expect(listResult.totalSightings).toBe(2);
    expect(listResult.uniqueSpeciesCount).toBe(2);
    expect(listResult.sightings.every((s) => s.habitat === 'forest')).toBe(true);

    const csvResult = dispatchBirdNetSightingsOperation(
      () => state,
      BIRDNET_SIGHTINGS_EXPORT_EBIRD_OP,
      JSON.stringify({ season: 'summer' }),
    ) as { rowCount: number; csv: string };

    expect(csvResult.rowCount).toBe(1);
    expect(csvResult.csv).toContain('Eurasian Reed Warbler');
    expect(csvResult.csv).toContain('Common Name,Genus,Species');

    expect(() =>
      dispatchBirdNetSightingsOperation(() => state, 'sightings.delete_all', '{}'),
    ).toThrow('BIRDNET_UNSUPPORTED_OPERATION');
    expect(() =>
      dispatchBirdNetSightingsOperation(() => state, BIRDNET_SIGHTINGS_LIST_OP, '{bad'),
    ).toThrow('BIRDNET_INVALID_INPUT');
  });

  it('registers, polls, completes, and unregisters via direct scope.client.integration', async () => {
    const controller = new AbortController();
    const completedCalls: Array<{ callId: string; resultJson: string; errorCode: string }> = [];
    let pollCount = 0;

    const mockProvider: NimiAppIntegrationProvider = {
      registerProvider: vi.fn(async () => ({
        targetRef: 'target-birdnet-1',
        integrationId: BIRDNET_SIGHTINGS_INTEGRATION_ID,
      })),
      unregisterProvider: vi.fn(async () => ({ unregistered: true })),
      pollProvider: vi.fn(async () => {
        pollCount += 1;
        if (pollCount === 1) {
          return {
            calls: [
              {
                callId: 'call-1',
                targetRef: 'target-birdnet-1',
                operation: BIRDNET_SIGHTINGS_LIST_OP,
                inputJson: '{"limit":2}',
              },
            ],
          };
        }
        controller.abort();
        return { calls: [] };
      }),
      completeProvider: vi.fn(async (req) => {
        completedCalls.push(req);
        return { accepted: true };
      }),
    } as unknown as NimiAppIntegrationProvider;

    await serveBirdNetSightingsScope(
      mockProvider,
      () => createDefaultStudioState(),
      controller.signal,
    );

    expect(mockProvider.registerProvider).toHaveBeenCalledTimes(1);
    expect(completedCalls).toHaveLength(1);
    expect(completedCalls[0].errorCode).toBe('');
    const parsed = JSON.parse(completedCalls[0].resultJson) as { sightings: unknown[] };
    expect(parsed.sightings).toHaveLength(2);
    expect(mockProvider.unregisterProvider).toHaveBeenCalledWith({
      targetRef: 'target-birdnet-1',
    });
  });

  it('gates AI Ornithologist Guide without action, streams with maxTokens 2048, and parses JSON cleanly', async () => {
    const receivedOptions: unknown[] = [];
    let receivedTurnInput: unknown = null;

    const mockStreamEvents: NimiLocalAppTextTurnEvent[] = [
      {
        type: 'delta',
        text: '```json\n{"fieldNoteTitle":"Pre-Dawn Blackbird Territory","commonName":"Common Blackbird","scientificName":"Turdus merula","speciesCode":"eurbla","habitat":"woodland","season":"spring","peakFreqHz":2680,"acousticSignature":"Warm fluted slurs between 1.8 and 3.4 kHz","behaviorSummary":"Territorial male announcing canopy boundary before sunrise.","lookAlikes":["Song Thrush repeats phrases 2-4x identically"],"fieldChecklistTips":["Confirm unrepeated melodic phrasing"],"ecologicalTags":["dawn-chorus","turdidae"]}\n```',
      } as NimiLocalAppTextTurnEvent,
      { type: 'completed' } as NimiLocalAppTextTurnEvent,
    ];

    const outcome = await generateOrnithologyFieldGuide({
      recording: PRELOADED_RECORDINGS[0],
      detections: [],
      userPrompt: 'Draft a dawn chorus dossier.',
      requireRuntimeFn: async (opts) => {
        receivedOptions.push(opts);
        const scopeController = new AbortController();
        return {
          ok: true,
          scope: {
            signal: scopeController.signal,
            client: {
              ai: {
                text: {
                  streamTurn: async (turnInput: unknown) => {
                    receivedTurnInput = turnInput;
                    return {
                      cancel: async () => undefined,
                      async *[Symbol.asyncIterator]() {
                        for (const ev of mockStreamEvents) yield ev;
                      },
                    };
                  },
                },
              },
            },
          },
        } as never;
      },
    });

    expect(receivedOptions[0]).toEqual({
      feature: 'AI Ornithologist Guide',
      slotId: ORNITHOLOGY_GUIDE_SLOT_ID,
    });
    expect(receivedOptions[0]).not.toHaveProperty('action');
    expect((receivedTurnInput as { maxTokens: number }).maxTokens).toBe(GUIDE_MAX_TOKENS);
    expect(
      (receivedTurnInput as { selection: { slotId: string } }).selection.slotId,
    ).toBe('ornithology_guide');

    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.data.commonName).toBe('Common Blackbird');
      expect(outcome.data.scientificName).toBe('Turdus merula');
      expect(outcome.data.peakFreqHz).toBe(2680);
      expect(outcome.data.lookAlikes).toHaveLength(1);
    }
  });

  it('returns connection-required when blocked and never fakes success on invalid/failed output', async () => {
    const blocked = await generateOrnithologyFieldGuide({
      recording: PRELOADED_RECORDINGS[0],
      detections: [],
      userPrompt: 'Inspect',
      requireRuntimeFn: async () =>
        ({
          ok: false,
          reason: 'disconnected',
          reasonCode: NIMI_CONNECTION_REQUIRED_REASON_CODE,
          prompted: true,
        }) as never,
    });
    expect(blocked.status).toBe('connection-required');

    expect(
      parseOrnithologyGuideResponse('Just some unparsed prose without JSON', {
        recording: PRELOADED_RECORDINGS[0],
      }),
    ).toBeNull();
    expect(
      parseOrnithologyGuideResponse('{}', {
        recording: PRELOADED_RECORDINGS[0],
      }),
    ).toBeNull();

    const failedOutcome = await generateOrnithologyFieldGuide({
      recording: PRELOADED_RECORDINGS[0],
      detections: [],
      userPrompt: 'Inspect',
      requireRuntimeFn: async () =>
        ({
          ok: true,
          scope: {
            signal: new AbortController().signal,
            client: {
              ai: {
                text: {
                  streamTurn: async () => ({
                    cancel: async () => undefined,
                    async *[Symbol.asyncIterator]() {
                      yield {
                        type: 'failed',
                        reasonCode: 'MODEL_UNAVAILABLE',
                        actionHint: 'Select a local text model in Nimi Center',
                      };
                    },
                  }),
                },
              },
            },
          },
        }) as never,
    });

    expect(failedOutcome.status).toBe('failed');
    if (failedOutcome.status === 'failed') {
      expect(failedOutcome.message).toContain('MODEL_UNAVAILABLE');
    }
  });
});
