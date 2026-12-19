import { useEffect, useRef, useState } from 'react';
import {
  AudioWaveform,
  BookmarkCheck,
  Compass,
  Feather,
  Loader2,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import type { AcousticDetection, FieldRecording } from '@/core/types';
import {
  generateOrnithologyFieldGuide,
  ORNITHOLOGY_GUIDE_SLOT_ID,
  SAMPLE_ORNITHOLOGY_PROMPT,
  type OrnithologyFieldDossier,
} from '@/nimi/guide';

interface AiOrnithologistDrawerProps {
  readonly recording: FieldRecording;
  readonly detections: readonly AcousticDetection[];
  readonly onClose: () => void;
  readonly onSaveDossier: (dossier: OrnithologyFieldDossier, recording: FieldRecording) => void;
}

export function AiOrnithologistDrawer({
  recording,
  detections,
  onClose,
  onSaveDossier,
}: AiOrnithologistDrawerProps) {
  const [prompt, setPrompt] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamPreview, setStreamPreview] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [dossier, setDossier] = useState<OrnithologyFieldDossier | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleLoadSample = () => {
    setErrorMessage(null);
    setSavedNotice(false);
    setPrompt(SAMPLE_ORNITHOLOGY_PROMPT);
  };

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  };

  const handleGenerate = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStreaming(true);
    setErrorMessage(null);
    setStreamPreview('');
    setDossier(null);
    setSavedNotice(false);

    const outcome = await generateOrnithologyFieldGuide({
      recording,
      detections,
      userPrompt: prompt.trim() || SAMPLE_ORNITHOLOGY_PROMPT,
      signal: controller.signal,
      onDelta: (_delta, accumulated) => setStreamPreview(accumulated),
    });

    if (abortRef.current === controller) {
      abortRef.current = null;
    }
    setStreaming(false);

    if (outcome.status === 'completed') {
      setDossier(outcome.data);
    } else if (outcome.status === 'failed') {
      setErrorMessage(outcome.message);
    }
    // connection-required & cancelled exit cleanly without showing fake errors.
  };

  const handleSave = () => {
    if (!dossier) return;
    onSaveDossier(dossier, recording);
    setSavedNotice(true);
  };

  const topDetections = [...detections]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3);

  return (
    <aside
      data-testid="bn-ai-drawer"
      aria-label="AI Ornithologist Field Guide"
      className="fixed inset-y-0 right-0 z-30 flex w-full max-w-md flex-col border-l border-[var(--bn-drawer-border)] bg-[var(--bn-drawer-bg)] text-[var(--bn-text)] shadow-2xl"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-[var(--bn-drawer-border)] px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[var(--bn-amber)]" />
            <h2 className="text-sm font-bold text-[var(--bn-text)]">
              AI Ornithologist Field Guide
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-[var(--bn-text-muted)]">
            On-demand acoustic look-alike analysis, habitat ecology, and structured field notes.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close AI Ornithologist Field Guide"
          className="rounded-lg p-1.5 text-[var(--bn-text-muted)] hover:bg-emerald-500/10"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Model Pill — mounted exclusively inside the on-demand AI drawer */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--bn-drawer-border)] bg-[var(--bn-bg-subtle)]/50 px-4 py-2">
        <span className="text-[11px] font-medium text-[var(--bn-text-muted)]">Model Slot</span>
        <nimi-model-pill slot-id={ORNITHOLOGY_GUIDE_SLOT_ID}></nimi-model-pill>
      </div>

      {/* Body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {/* Grounded Recording & Detections Summary */}
        <div className="rounded-2xl border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] p-3">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--bn-accent-strong)]">
            <span className="inline-flex items-center gap-1">
              <AudioWaveform className="h-3.5 w-3.5" />
              Active Recording Context
            </span>
            <span className="capitalize">
              {recording.habitat} · {recording.season}
            </span>
          </div>
          <div className="mt-1 text-xs font-bold text-[var(--bn-text)]">{recording.title}</div>
          <div className="mt-0.5 text-[11px] text-[var(--bn-text-muted)]">
            {recording.locationName}
          </div>
          {topDetections.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {topDetections.map((det) => (
                <span
                  key={det.id}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--bn-accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--bn-accent-strong)]"
                >
                  <span>{det.commonName}</span>
                  <span className="opacity-75">
                    {Math.round(det.confidence * 100)}% · {(det.peakFreqHz / 1000).toFixed(1)} kHz
                  </span>
                </span>
              ))}
            </div>
          ) : (
            <div className="mt-1.5 text-[11px] text-[var(--bn-text-muted)]">
              No detections above current sensitivity threshold.
            </div>
          )}
        </div>

        {/* Prompt Section */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="bn-ai-input"
              className="text-xs font-semibold text-[var(--bn-text-secondary)]"
            >
              Field Identification or Acoustic Question
            </label>
            <button
              type="button"
              data-testid="bn-ai-sample-btn"
              onClick={handleLoadSample}
              className="rounded-full bg-[var(--bn-amber-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--bn-amber)] transition hover:opacity-85"
            >
              Load Sample Prompt
            </button>
          </div>
          <textarea
            id="bn-ai-input"
            data-testid="bn-ai-input"
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="e.g., Compare this 2.6 kHz woodland flute phrase against Song Thrush and draft a seasonal field journal note..."
            className="w-full rounded-2xl border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] p-3 text-xs text-[var(--bn-text)] outline-none focus:border-[var(--bn-accent)]"
          />
        </div>

        {/* Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="bn-ai-generate-btn"
            disabled={streaming}
            onClick={() => void handleGenerate()}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--bn-accent)] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[var(--bn-accent-strong)] disabled:opacity-50"
          >
            {streaming ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Consulting Ornithologist…</span>
              </>
            ) : (
              <>
                <Wand2 className="h-3.5 w-3.5" />
                <span>Analyze &amp; Draft Field Note</span>
              </>
            )}
          </button>

          {streaming && (
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--bn-border)] px-3 py-2.5 text-xs font-semibold text-[var(--bn-text-secondary)] hover:bg-emerald-500/10"
            >
              <Square className="h-3 w-3" />
              <span>Stop</span>
            </button>
          )}
        </div>

        {/* Error Alert */}
        {errorMessage && (
          <div
            data-testid="bn-ai-error"
            role="alert"
            className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
          >
            {errorMessage}
          </div>
        )}

        {/* Live Stream Preview */}
        {streaming && streamPreview && (
          <div className="rounded-2xl border border-[var(--bn-border)] bg-[var(--bn-bg-elevated)] p-3">
            <div className="mb-1 text-[11px] font-semibold text-[var(--bn-text-muted)]">
              Streaming ecological field synthesis…
            </div>
            <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] text-[var(--bn-text-secondary)]">
              {streamPreview}
            </pre>
          </div>
        )}

        {/* Structured Dossier Card */}
        {dossier && (
          <div className="space-y-3 rounded-2xl border border-[var(--bn-border-strong)] bg-[var(--bn-bg-elevated)] p-4">
            <div>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[var(--bn-text)]">
                    {dossier.fieldNoteTitle}
                  </h3>
                  <div className="mt-0.5 text-xs text-[var(--bn-accent-strong)]">
                    <span className="font-semibold">{dossier.commonName}</span>{' '}
                    <span className="italic opacity-85">({dossier.scientificName})</span>
                  </div>
                </div>
                {dossier.peakFreqHz && (
                  <span className="shrink-0 rounded-full bg-[var(--bn-amber-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--bn-amber)]">
                    {(dossier.peakFreqHz / 1000).toFixed(2)} kHz
                  </span>
                )}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[var(--bn-text-secondary)]">
                {dossier.behaviorSummary}
              </p>
            </div>

            <div className="rounded-xl bg-[var(--bn-bg-subtle)]/70 p-2.5">
              <h4 className="flex items-center gap-1 text-[11px] font-semibold tracking-wide text-[var(--bn-accent-strong)] uppercase">
                <Feather className="h-3 w-3" />
                <span>Acoustic Signature</span>
              </h4>
              <p className="mt-1 text-xs leading-relaxed text-[var(--bn-text-secondary)]">
                {dossier.acousticSignature}
              </p>
            </div>

            {dossier.lookAlikes.length > 0 && (
              <div>
                <h4 className="flex items-center gap-1 text-[11px] font-semibold tracking-wide text-[var(--bn-text-muted)] uppercase">
                  <Compass className="h-3 w-3" />
                  <span>Acoustic Look-Alikes</span>
                </h4>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-[var(--bn-text-secondary)]">
                  {dossier.lookAlikes.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            {dossier.fieldChecklistTips.length > 0 && (
              <div>
                <h4 className="text-[11px] font-semibold tracking-wide text-[var(--bn-text-muted)] uppercase">
                  Field Verification Tips
                </h4>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-[var(--bn-text-secondary)]">
                  {dossier.fieldChecklistTips.map((tip, idx) => (
                    <li key={idx}>{tip}</li>
                  ))}
                </ul>
              </div>
            )}

            {dossier.ecologicalTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {dossier.ecologicalTags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full border border-[var(--bn-border)] px-2 py-0.5 text-[10px] font-medium text-[var(--bn-text-muted)]"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}

            <button
              type="button"
              data-testid="bn-ai-save-btn"
              onClick={handleSave}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--bn-accent)] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[var(--bn-accent-strong)]"
            >
              <BookmarkCheck className="h-4 w-4" />
              <span>
                {savedNotice
                  ? 'Saved to Field Journal'
                  : 'Save Ecological Field Note & Sighting'}
              </span>
            </button>
          </div>
        )}

        <p className="text-[11px] leading-relaxed text-[var(--bn-text-muted)]">
          AI ornithology notes are generated by your selected Nimi model — cross-check rare or
          out-of-range detections against regional field guides before eBird submission.
        </p>
      </div>
    </aside>
  );
}
