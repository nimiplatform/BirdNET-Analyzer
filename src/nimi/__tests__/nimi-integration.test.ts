import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NimiShellElement } from '@nimiplatform/app-shell';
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
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  registerActiveNimiOperation,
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

afterEach(() => {
  setRequireRuntimeOverride(null);
});

describe('Nimi v2 Passive Lifecycle, Sightings Integration Provider & AI Ornithologist Guide', () => {
  it('retains local workspace on transient disconnect and aborts active AI operations', () => {
    const target = new EventTarget() as unknown as NimiShellElement;
    const onTransient = vi.fn();
    const onRevoked = vi.fn();

    const stop = startPassiveNimiLifecycleObserver({
      onTransientDisconnect: onTransient,
      onRevokedOrDisconnected: onRevoked,
      resolveShell: async () => target,
    });

    const cancelOp = vi.fn();
    registerActiveNimiOperation(cancelOp);
    expect(getActiveNimiOperationCount()).toBe(1);

    // Wait microtask for resolveShell to bind
    return Promise.resolve().then(() => {
      target.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: { scope: null, retained: true, reason: 'transient-disconnect' },
        }),
      );
      expect(cancelOp).toHaveBeenCalledTimes(1);
      expect(getActiveNimiOperationCount()).toBe(0);
      expect(onTransient).toHaveBeenCalledTimes(1);
      expect(onRevoked).not.toHaveBeenCalled();

      target.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: { scope: null, retained: false, reason: 'revoked' },
        }),
      );
      expect(onRevoked).toHaveBeenCalledTimes(1);
      stop();
    });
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

    // Malformed plain text must NOT fake success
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
