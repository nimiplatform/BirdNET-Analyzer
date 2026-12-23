import type {
  NimiLocalAppTextMessage,
  NimiLocalAppTextTurnEvent,
  NimiLocalAppTextTurnInput,
} from '@nimiplatform/sdk/app';
import { formatTimeSec } from '@/core/fft';
import { findSpeciesByName } from '@/core/species';
import type {
  AcousticDetection,
  FieldRecording,
  HabitatType,
  SeasonType,
} from '@/core/types';
import {
  getNimiAccountEpoch,
  guardNimiRuntime,
  isNimiConnectionRequiredResult,
  registerActiveNimiOperation,
  type NimiRequireRuntimeBlockedResult,
  type RequireRuntimeFn,
} from './runtime';

export const ORNITHOLOGY_GUIDE_SLOT_ID = 'ornithology_guide';
export const GUIDE_MAX_TOKENS = 2048;

export const SAMPLE_ORNITHOLOGY_PROMPT =
  'Summarize the dominant vocalization in this recording, distinguish it from acoustic look-alikes in the same frequency band, and draft a structured ecological field note for my ornithology journal.';

export interface OrnithologyFieldDossier {
  readonly fieldNoteTitle: string;
  readonly commonName: string;
  readonly scientificName: string;
  readonly speciesCode: string;
  readonly habitat: HabitatType;
  readonly season: SeasonType;
  readonly peakFreqHz: number | null;
  readonly acousticSignature: string;
  readonly behaviorSummary: string;
  readonly lookAlikes: readonly string[];
  readonly fieldChecklistTips: readonly string[];
  readonly ecologicalTags: readonly string[];
  readonly rawText: string;
}

export type OrnithologyGuideOutcome =
  | { readonly status: 'completed'; readonly data: OrnithologyFieldDossier }
  | { readonly status: 'cancelled'; readonly partialText: string }
  | {
      readonly status: 'connection-required';
      readonly blocked: NimiRequireRuntimeBlockedResult;
    }
  | {
      readonly status: 'failed';
      readonly message: string;
      readonly partialText: string;
    };

const VALID_HABITATS = new Set<HabitatType>([
  'forest',
  'woodland',
  'wetland',
  'garden',
  'meadow',
  'coastal',
]);
const VALID_SEASONS = new Set<SeasonType>(['spring', 'summer', 'autumn', 'winter']);

function tryParseJson(candidate: string): unknown | null {
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    const cleaned = candidate.replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(cleaned) as unknown;
    } catch {
      return null;
    }
  }
}

export function extractStructuredJson(rawText: string): unknown | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const fences: Array<{ lang: string; body: string }> = [];
  const fenceRe = /```([a-zA-Z0-9_-]*)\s*([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(trimmed)) !== null) {
    fences.push({ lang: (m[1] ?? '').toLowerCase(), body: (m[2] ?? '').trim() });
  }
  fences.sort((a, b) => (b.lang === 'json' ? 1 : 0) - (a.lang === 'json' ? 1 : 0));

  for (const fence of fences) {
    const parsed = tryParseJson(fence.body);
    if (parsed !== null) return parsed;
  }

  const direct = tryParseJson(trimmed);
  if (direct !== null) return direct;

  const start = trimmed.indexOf('{');
  if (start !== -1) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < trimmed.length; i += 1) {
      const ch = trimmed[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          const parsed = tryParseJson(trimmed.slice(start, i + 1));
          if (parsed !== null) return parsed;
          break;
        }
      }
    }
  }

  return null;
}

function normalizeList(raw: unknown, maxItems: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    .map((entry) => entry.trim())
    .slice(0, maxItems);
}

export function buildOrnithologyGuideMessages(input: {
  readonly recording: FieldRecording;
  readonly detections: readonly AcousticDetection[];
  readonly userPrompt: string;
}): readonly NimiLocalAppTextMessage[] {
  const systemPrompt = [
    'You are the BirdNET-Analyzer AI Ornithologist Field Guide.',
    'Analyze the bioacoustic detections, frequency bands, habitat context, and user question to produce a precise, field-ready ornithological dossier.',
    'Respond ONLY with valid JSON matching this exact schema:',
    '{"fieldNoteTitle":"Concise ecological field note title","commonName":"Common English species name","scientificName":"Genus species","speciesCode":"6-letter eBird code","habitat":"forest|woodland|wetland|garden|meadow|coastal","season":"spring|summer|autumn|winter","peakFreqHz":3200,"acousticSignature":"Concise spectrogram & vocalization signature description","behaviorSummary":"2-sentence behavioral and habitat ecology summary","lookAlikes":["Acoustic look-alike species + how to separate by frequency or cadence"],"fieldChecklistTips":["Practical field verification or recording tip"],"ecologicalTags":["short-tag-1","short-tag-2"]}',
    'Rules:',
    '- Ground acoustic frequencies, timing, and species names in the provided detections.',
    '- Provide 2–3 lookAlikes, 2–4 fieldChecklistTips, and 2–4 concise kebab-case ecologicalTags.',
  ].join('\n');

  const detSummary =
    input.detections.length > 0
      ? input.detections
          .slice(0, 8)
          .map(
            (d, i) =>
              `${i + 1}. ${d.commonName} (${d.scientificName}, ${d.speciesCode}) · ${Math.round(d.confidence * 100)}% conf · ${formatTimeSec(d.beginTimeSec)}–${formatTimeSec(d.endTimeSec)} · peak ${(d.peakFreqHz / 1000).toFixed(2)} kHz (${(d.lowFreqHz / 1000).toFixed(1)}–${(d.highFreqHz / 1000).toFixed(1)} kHz)`,
          )
          .join('\n')
      : 'No automated detections above the current sensitivity threshold.';

  const userText = [
    `Recording: ${input.recording.title} (${input.recording.fileName})`,
    `Location: ${input.recording.locationName} (${input.recording.latitude.toFixed(4)}, ${input.recording.longitude.toFixed(4)})`,
    `Habitat: ${input.recording.habitat} · Season: ${input.recording.season} · Recorded: ${input.recording.recordedAt}`,
    `Field Context: ${input.recording.notes}`,
    '',
    'Detected Acoustic Segments:',
    detSummary,
    '',
    `Ornithologist Request: ${input.userPrompt.trim() || SAMPLE_ORNITHOLOGY_PROMPT}`,
  ].join('\n');

  return [
    { role: 'system', text: systemPrompt },
    { role: 'user', text: userText },
  ];
}

export function parseOrnithologyGuideResponse(
  rawModelOutput: string,
  context: {
    readonly recording: Pick<FieldRecording, 'title' | 'habitat' | 'season'>;
    readonly topDetection?: AcousticDetection | null;
  },
): OrnithologyFieldDossier | null {
  const trimmed = rawModelOutput.trim();
  if (!trimmed) return null;

  const parsed = extractStructuredJson(trimmed);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  const rawCommon =
    typeof obj.commonName === 'string' && obj.commonName.trim()
      ? obj.commonName.trim()
      : (context.topDetection?.commonName ?? '');
  const rawSci =
    typeof obj.scientificName === 'string' && obj.scientificName.trim()
      ? obj.scientificName.trim()
      : (context.topDetection?.scientificName ?? '');
  const rawAcoustic =
    typeof obj.acousticSignature === 'string' ? obj.acousticSignature.trim() : '';
  const rawBehavior =
    typeof obj.behaviorSummary === 'string' ? obj.behaviorSummary.trim() : '';

  // Require real structured ornithology fields; never fabricate success from empty JSON objects.
  if (!rawCommon || (!rawAcoustic && !rawBehavior)) {
    return null;
  }

  const catalogMatch = findSpeciesByName(rawCommon) ?? findSpeciesByName(rawSci);
  const scientificName = rawSci || catalogMatch?.scientificName || 'Aves sp.';
  const speciesCode =
    typeof obj.speciesCode === 'string' && obj.speciesCode.trim()
      ? obj.speciesCode.trim().toLowerCase().slice(0, 8)
      : (context.topDetection?.speciesCode ??
        catalogMatch?.speciesCode ??
        rawCommon.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6));

  const habitat =
    typeof obj.habitat === 'string' && VALID_HABITATS.has(obj.habitat as HabitatType)
      ? (obj.habitat as HabitatType)
      : (context.topDetection?.habitat ?? context.recording.habitat);

  const season =
    typeof obj.season === 'string' && VALID_SEASONS.has(obj.season as SeasonType)
      ? (obj.season as SeasonType)
      : context.recording.season;

  const peakFreqHz =
    typeof obj.peakFreqHz === 'number' && Number.isFinite(obj.peakFreqHz) && obj.peakFreqHz > 100
      ? Math.round(obj.peakFreqHz)
      : (context.topDetection?.peakFreqHz ?? catalogMatch?.peakFreqHz ?? null);

  const fieldNoteTitle =
    typeof obj.fieldNoteTitle === 'string' && obj.fieldNoteTitle.trim()
      ? obj.fieldNoteTitle.trim()
      : `${rawCommon} — Acoustic Ecology Dossier`;

  const lookAlikes = normalizeList(obj.lookAlikes ?? obj.similarSpecies, 5);
  const fieldChecklistTips = normalizeList(
    obj.fieldChecklistTips ?? obj.tips ?? obj.verificationTips,
    5,
  );
  const ecologicalTags = normalizeList(obj.ecologicalTags ?? obj.tags, 6);

  return {
    fieldNoteTitle,
    commonName: rawCommon,
    scientificName,
    speciesCode,
    habitat,
    season,
    peakFreqHz,
    acousticSignature:
      rawAcoustic || `Primary vocal energy centered near ${peakFreqHz ? `${(peakFreqHz / 1000).toFixed(2)} kHz` : 'mid-avian band'}.`,
    behaviorSummary:
      rawBehavior || `Field observation logged from ${context.recording.title}.`,
    lookAlikes,
    fieldChecklistTips,
    ecologicalTags: ecologicalTags.length > 0 ? ecologicalTags : ['ai-field-note', habitat],
    rawText: trimmed,
  };
}

/**
 * Invokes the Nimi Runtime `ornithology_guide` text.generate slot on demand.
 * Gates with `requireNimiRuntime({ feature: 'AI Ornithologist Guide', slotId: 'ornithology_guide' })`,
 * streams `text.generate` with `maxTokens: 2048`, parses structured JSON strictly,
 * and never fakes success on errors or malformed output.
 */
export async function generateOrnithologyFieldGuide(input: {
  readonly recording: FieldRecording;
  readonly detections: readonly AcousticDetection[];
  readonly userPrompt: string;
  readonly signal?: AbortSignal;
  readonly onDelta?: (delta: string, accumulated: string) => void;
  readonly requireRuntimeFn?: RequireRuntimeFn;
}): Promise<OrnithologyGuideOutcome> {
  const startEpoch = getNimiAccountEpoch();
  const guard = input.requireRuntimeFn
    ? await input.requireRuntimeFn({
        feature: 'AI Ornithologist Guide',
        slotId: ORNITHOLOGY_GUIDE_SLOT_ID,
        ...(input.signal ? { signal: input.signal } : {}),
      })
    : await guardNimiRuntime({
        feature: 'AI Ornithologist Guide',
        slotId: ORNITHOLOGY_GUIDE_SLOT_ID,
        ...(input.signal ? { signal: input.signal } : {}),
      });

  if (isNimiConnectionRequiredResult(guard) || !guard.ok) {
    return { status: 'connection-required', blocked: guard };
  }

  const { scope } = guard;
  if (scope.signal.aborted || input.signal?.aborted || getNimiAccountEpoch() !== startEpoch) {
    return { status: 'cancelled', partialText: '' };
  }

  let cancelled = false;
  let cancelStream: (() => Promise<void>) | null = null;
  const triggerCancel = () => {
    if (cancelled) return;
    cancelled = true;
    void cancelStream?.().catch(() => undefined);
  };

  const unregister = registerActiveNimiOperation(triggerCancel);
  input.signal?.addEventListener('abort', triggerCancel, { once: true });
  scope.signal.addEventListener('abort', triggerCancel, { once: true });

  let accumulated = '';
  let sawTerminal = false;

  try {
    const turnInput: NimiLocalAppTextTurnInput = {
      selection: { slotId: ORNITHOLOGY_GUIDE_SLOT_ID },
      messages: [
        ...buildOrnithologyGuideMessages({
          recording: input.recording,
          detections: input.detections,
          userPrompt: input.userPrompt,
        }),
      ],
      temperature: 0.3,
      maxTokens: GUIDE_MAX_TOKENS,
    };

    const stream = await scope.client.ai.text.streamTurn(turnInput);
    cancelStream = () => stream.cancel();

    if (cancelled || scope.signal.aborted || input.signal?.aborted || getNimiAccountEpoch() !== startEpoch) {
      await stream.cancel().catch(() => undefined);
      return { status: 'cancelled', partialText: '' };
    }

    for await (const event of stream as AsyncIterable<NimiLocalAppTextTurnEvent>) {
      if (cancelled || scope.signal.aborted || input.signal?.aborted || getNimiAccountEpoch() !== startEpoch) {
        await stream.cancel().catch(() => undefined);
        return {
          status: 'cancelled',
          partialText: getNimiAccountEpoch() === startEpoch ? accumulated : '',
        };
      }

      if (event.type === 'delta' && event.text) {
        accumulated += event.text;
        input.onDelta?.(event.text, accumulated);
      } else if (event.type === 'completed') {
        sawTerminal = true;
        break;
      } else if (event.type === 'failed') {
        sawTerminal = true;
        const message = event.actionHint
          ? `${event.reasonCode}: ${event.actionHint}`
          : `AI Ornithologist Guide failed (${event.reasonCode || 'unknown'})`;
        return { status: 'failed', message, partialText: accumulated };
      }
    }

    if ((!sawTerminal && cancelled) || getNimiAccountEpoch() !== startEpoch) {
      return {
        status: 'cancelled',
        partialText: getNimiAccountEpoch() === startEpoch ? accumulated : '',
      };
    }

    const topDetection =
      [...input.detections].sort((a, b) => b.confidence - a.confidence)[0] ?? null;

    const parsed = parseOrnithologyGuideResponse(accumulated, {
      recording: input.recording,
      topDetection,
    });
    if (!parsed) {
      return {
        status: 'failed',
        message:
          'Could not parse a structured ornithology dossier from the model response. Please retry.',
        partialText: accumulated,
      };
    }

    return { status: 'completed', data: parsed };
  } catch (error) {
    if (cancelled || scope.signal.aborted || input.signal?.aborted) {
      return { status: 'cancelled', partialText: accumulated };
    }
    if (isNimiConnectionRequiredResult(error)) {
      return { status: 'connection-required', blocked: error };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
      partialText: accumulated,
    };
  } finally {
    unregister();
    input.signal?.removeEventListener('abort', triggerCancel);
    scope.signal.removeEventListener('abort', triggerCancel);
  }
}
