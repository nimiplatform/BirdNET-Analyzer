import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioWaveform, BookOpen, Sparkles } from 'lucide-react';
import { AiOrnithologistDrawer } from '@/components/AiOrnithologistDrawer';
import { BirdNetLogo } from '@/components/BirdNetLogo';
import { FieldJournalView } from '@/components/FieldJournalView';
import { SpectrogramStudio } from '@/components/SpectrogramStudio';
import {
  fetchBirdNetEngineHealth,
  fetchExampleSoundscapeWav,
  mapEngineDetectionsToAcousticDetections,
  runBirdNetEngineAnalysis,
  type BirdNetEngineHealth,
} from '@/core/birdnetEngine';
import { detectAcousticSpecies, sensitivityToMinConfidence } from '@/core/detector';
import { deriveSeasonFromDate } from '@/core/export-import';
import { computeStftSpectrogram, formatTimeSec } from '@/core/fft';
import { PRELOADED_RECORDINGS } from '@/core/species';
import { loadStudioState, saveStudioState } from '@/core/storage';
import {
  decodeUploadedAudioBuffer,
  encodeMonoWavBuffer,
  synthesizeRecordingPcm,
} from '@/core/synth';
import type {
  AcousticDetection,
  BirdNetStudioState,
  FieldRecording,
  FieldSighting,
  SpectrogramSettings,
} from '@/core/types';
import type { OrnithologyFieldDossier } from '@/nimi/guide';
import { startPassiveNimiLifecycleObserver } from '@/nimi/runtime';
import { attachBirdNetSightingsProvider } from '@/nimi/sightings-provider';

type ActiveTab = 'analyzer' | 'journal';

interface UploadedBufferEntry {
  readonly recording: FieldRecording;
  readonly samples: Float32Array;
  readonly rawAudioBuffer?: ArrayBuffer;
}

interface NeuralAnalysisState {
  readonly recordingId: string;
  readonly modelVersion: string;
  readonly detections: readonly AcousticDetection[];
  readonly ravenTsv: string;
  readonly resultsCsv: string;
}

export default function App() {
  const [studioState, setStudioState] = useState<BirdNetStudioState>(() => loadStudioState());
  const [activeTab, setActiveTab] = useState<ActiveTab>('analyzer');
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [accountSessionNonce, setAccountSessionNonce] = useState(0);
  const [uploadedEntries, setUploadedEntries] = useState<readonly UploadedBufferEntry[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [loggedDetectionIds, setLoggedDetectionIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [engineHealth, setEngineHealth] = useState<BirdNetEngineHealth | null>(null);
  const [neuralBusy, setNeuralBusy] = useState(false);
  const [neuralError, setNeuralError] = useState<string | null>(null);
  const [neuralResultsByRec, setNeuralResultsByRec] = useState<
    Readonly<Record<string, NeuralAnalysisState>>
  >({});

  // Latest state ref for passive integration provider queries
  const stateRef = useRef(studioState);
  stateRef.current = studioState;

  // Persist local studio state on every change
  useEffect(() => {
    saveStudioState(studioState);
  }, [studioState]);

  // Passively detect embedded Python BirdNET 3.0 ONNX engine health
  useEffect(() => {
    let active = true;
    void fetchBirdNetEngineHealth().then((health) => {
      if (active && health) setEngineHealth(health);
    });
    return () => {
      active = false;
    };
  }, []);

  // Passive App Shell 0.28.0 lifecycle & sightings integration provider (zero startup prompts)
  useEffect(() => {
    const stopLifecycle = startPassiveNimiLifecycleObserver({
      onAccountCleared: () => {
        setAccountSessionNonce((n) => n + 1);
      },
    });
    const stopProvider = attachBirdNetSightingsProvider({
      readState: () => stateRef.current,
    });
    return () => {
      stopProvider();
      stopLifecycle();
    };
  }, []);

  const allRecordings = useMemo<readonly FieldRecording[]>(
    () => [...PRELOADED_RECORDINGS, ...uploadedEntries.map((u) => u.recording)],
    [uploadedEntries],
  );

  const activeRecording = useMemo<FieldRecording>(() => {
    return (
      allRecordings.find((r) => r.id === studioState.activeRecordingId) ??
      PRELOADED_RECORDINGS[0]
    );
  }, [allRecordings, studioState.activeRecordingId]);

  // Synthesize or retrieve local decoded PCM samples
  const pcmSamples = useMemo<Float32Array>(() => {
    const uploaded = uploadedEntries.find((u) => u.recording.id === activeRecording.id);
    if (uploaded) return uploaded.samples;
    return synthesizeRecordingPcm(activeRecording);
  }, [activeRecording, uploadedEntries]);

  // Compute real client-side Cooley-Tukey FFT STFT spectrogram
  const spectrogram = useMemo(
    () =>
      computeStftSpectrogram(pcmSamples, activeRecording.sampleRate, {
        fftSize: 512,
        hopSize: 256,
      }),
    [pcmSamples, activeRecording.sampleRate],
  );

  // Deterministic acoustic peak detections (fallback preview) OR real BirdNET 3.0 ONNX neural detections
  const activeNeuralResult = neuralResultsByRec[activeRecording.id] ?? null;

  const detections = useMemo(() => {
    if (activeNeuralResult) {
      return activeNeuralResult.detections;
    }
    return detectAcousticSpecies(spectrogram, {
      sensitivity: studioState.settings.sensitivity,
      minFreqHz: studioState.settings.minFreqHz,
      maxFreqHz: studioState.settings.maxFreqHz,
      recording: activeRecording,
    });
  }, [activeNeuralResult, spectrogram, studioState.settings, activeRecording]);

  const handleSelectRecording = useCallback((id: string) => {
    setUploadError(null);
    setNeuralError(null);
    setStudioState((prev) => ({ ...prev, activeRecordingId: id }));
  }, []);

  const handleUpdateSettings = useCallback((patch: Partial<SpectrogramSettings>) => {
    setStudioState((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  }, []);

  const handleUploadAudioFile = useCallback(async (file: File) => {
    setUploadError(null);
    setNeuralError(null);
    try {
      const buf = await file.arrayBuffer();
      const decoded = await decodeUploadedAudioBuffer(buf.slice(0));
      const now = new Date();
      const isoDate = now.toISOString().slice(0, 10);
      const id = `upload-${Date.now()}`;
      const newRecording: FieldRecording = {
        id,
        title: file.name.replace(/\.[^.]+$/, ''),
        subtitle: `Local upload · ${(decoded.sampleRate / 1000).toFixed(1)} kHz · ${decoded.durationSec.toFixed(1)}s`,
        fileName: file.name,
        locationName: 'Local Field Recording',
        latitude: 0,
        longitude: 0,
        habitat: 'woodland',
        season: deriveSeasonFromDate(isoDate),
        recordedAt: `${isoDate} ${now.toTimeString().slice(0, 5)}`,
        durationSec: decoded.durationSec,
        sampleRate: decoded.sampleRate,
        sourceType: 'upload',
        notes: `Decoded locally from ${file.name} (${decoded.samples.length.toLocaleString()} mono PCM samples).`,
      };
      setUploadedEntries((prev) => [
        ...prev,
        { recording: newRecording, samples: decoded.samples, rawAudioBuffer: buf },
      ]);
      setStudioState((prev) => ({ ...prev, activeRecordingId: id }));
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Unable to decode uploaded audio file.',
      );
    }
  }, []);

  const handleRunBirdNetNeural = useCallback(async () => {
    setNeuralBusy(true);
    setNeuralError(null);
    try {
      const uploaded = uploadedEntries.find((u) => u.recording.id === activeRecording.id);
      const wavBuffer =
        uploaded?.rawAudioBuffer ?? encodeMonoWavBuffer(pcmSamples, spectrogram.sampleRate);
      const minConf = sensitivityToMinConfidence(studioState.settings.sensitivity);
      const result = await runBirdNetEngineAnalysis({
        audioBuffer: wavBuffer,
        fileName: activeRecording.fileName,
        minConf,
        fmin: studioState.settings.minFreqHz,
        fmax: studioState.settings.maxFreqHz,
      });
      const mapped = mapEngineDetectionsToAcousticDetections(
        result.detections,
        activeRecording.id,
        activeRecording.habitat,
      );
      setNeuralResultsByRec((prev) => ({
        ...prev,
        [activeRecording.id]: {
          recordingId: activeRecording.id,
          modelVersion: result.modelVersion,
          detections: mapped,
          ravenTsv: result.ravenTsv,
          resultsCsv: result.resultsCsv,
        },
      }));
    } catch (err) {
      setNeuralError(
        err instanceof Error ? err.message : 'BirdNET neural analysis failed.',
      );
    } finally {
      setNeuralBusy(false);
    }
  }, [activeRecording, pcmSamples, spectrogram.sampleRate, studioState.settings, uploadedEntries]);

  const handleAnalyzeExampleSoundscape = useCallback(async () => {
    setNeuralBusy(true);
    setNeuralError(null);
    setUploadError(null);
    try {
      const exampleId = 'upstream-example-soundscape';
      let targetRec = uploadedEntries.find((u) => u.recording.id === exampleId)?.recording;
      if (!targetRec) {
        const wavBuf = await fetchExampleSoundscapeWav();
        const decoded = await decodeUploadedAudioBuffer(wavBuf.slice(0));
        targetRec = {
          id: exampleId,
          title: 'Cornell Example Soundscape (soundscape.wav)',
          subtitle: `Upstream BirdNET fixture · ${(decoded.sampleRate / 1000).toFixed(1)} kHz · ${decoded.durationSec.toFixed(1)}s`,
          fileName: 'soundscape.wav',
          locationName: 'Cornell Lab BirdNET Reference Soundscape',
          latitude: 42.4796,
          longitude: -76.4514,
          habitat: 'woodland',
          season: 'spring',
          recordedAt: '2024-05-15 06:00',
          durationSec: decoded.durationSec,
          sampleRate: decoded.sampleRate,
          sourceType: 'upload',
          notes: 'Official upstream BirdNET-Analyzer reference recording (birdnet_analyzer/example/soundscape.wav).',
        };
        setUploadedEntries((prev) => [
          ...prev.filter((u) => u.recording.id !== exampleId),
          { recording: targetRec!, samples: decoded.samples, rawAudioBuffer: wavBuf },
        ]);
      }
      setStudioState((prev) => ({ ...prev, activeRecordingId: exampleId }));

      const minConf = sensitivityToMinConfidence(studioState.settings.sensitivity);
      const result = await runBirdNetEngineAnalysis({
        example: true,
        minConf,
        fmin: studioState.settings.minFreqHz,
        fmax: studioState.settings.maxFreqHz,
      });
      const mapped = mapEngineDetectionsToAcousticDetections(
        result.detections,
        exampleId,
        'woodland',
      );
      setNeuralResultsByRec((prev) => ({
        ...prev,
        [exampleId]: {
          recordingId: exampleId,
          modelVersion: result.modelVersion,
          detections: mapped,
          ravenTsv: result.ravenTsv,
          resultsCsv: result.resultsCsv,
        },
      }));
    } catch (err) {
      setNeuralError(
        err instanceof Error ? err.message : 'Failed to analyze upstream soundscape.wav.',
      );
    } finally {
      setNeuralBusy(false);
    }
  }, [studioState.settings, uploadedEntries]);

  const handleLogDetection = useCallback(
    (det: AcousticDetection, recording: FieldRecording) => {
      const now = new Date();
      const dateStr = recording.recordedAt.slice(0, 10) || now.toISOString().slice(0, 10);
      const timeStr = recording.recordedAt.slice(11, 16) || now.toTimeString().slice(0, 5);
      const windowLabel = `${formatTimeSec(det.beginTimeSec)} – ${formatTimeSec(det.endTimeSec)}`;

      const sighting: FieldSighting = {
        id: `acoustic-${Date.now()}-${det.speciesCode}`,
        speciesCode: det.speciesCode,
        commonName: det.commonName,
        scientificName: det.scientificName,
        count: 1,
        confidence: det.confidence,
        observedDate: dateStr,
        observedTime: timeStr,
        season: recording.season,
        habitat: recording.habitat,
        locationName: recording.locationName,
        latitude: recording.latitude,
        longitude: recording.longitude,
        peakFreqHz: det.peakFreqHz,
        timeWindowLabel: windowLabel,
        recordingName: recording.fileName,
        source: 'acoustic',
        notes: `Acoustic detection (${Math.round(det.confidence * 100)}% conf) at ${(det.peakFreqHz / 1000).toFixed(2)} kHz during ${windowLabel} in ${recording.title}.`,
        ecologicalTags: [recording.habitat, 'acoustic-detection'],
        createdAt: now.toISOString(),
      };

      setStudioState((prev) => ({
        ...prev,
        sightings: [sighting, ...prev.sightings],
      }));
      setLoggedDetectionIds((prev) => {
        const next = new Set(prev);
        next.add(det.id);
        return next;
      });
    },
    [],
  );

  const handleSaveAiDossier = useCallback(
    (dossier: OrnithologyFieldDossier, recording: FieldRecording) => {
      const now = new Date();
      const dateStr = now.toISOString().slice(0, 10);
      const timeStr = now.toTimeString().slice(0, 5);

      const noteSegments = [
        `${dossier.fieldNoteTitle}: ${dossier.behaviorSummary}`,
        `Acoustic signature: ${dossier.acousticSignature}`,
        dossier.lookAlikes.length > 0
          ? `Look-alikes: ${dossier.lookAlikes.join('; ')}`
          : '',
      ].filter(Boolean);

      const sighting: FieldSighting = {
        id: `ai-note-${Date.now()}-${dossier.speciesCode}`,
        speciesCode: dossier.speciesCode,
        commonName: dossier.commonName,
        scientificName: dossier.scientificName,
        count: 1,
        confidence: null,
        observedDate: dateStr,
        observedTime: timeStr,
        season: dossier.season,
        habitat: dossier.habitat,
        locationName: recording.locationName,
        latitude: recording.latitude,
        longitude: recording.longitude,
        peakFreqHz: dossier.peakFreqHz,
        timeWindowLabel: `00:00.0 – ${formatTimeSec(recording.durationSec)}`,
        recordingName: recording.fileName,
        source: 'ai-guide',
        notes: noteSegments.join(' '),
        ecologicalTags: [...dossier.ecologicalTags],
        createdAt: now.toISOString(),
      };

      setStudioState((prev) => ({
        ...prev,
        sightings: [sighting, ...prev.sightings],
      }));
    },
    [],
  );

  const handleAddManualSighting = useCallback((sighting: FieldSighting) => {
    setStudioState((prev) => ({
      ...prev,
      sightings: [sighting, ...prev.sightings],
    }));
  }, []);

  const handleImportSightings = useCallback((incoming: readonly FieldSighting[]) => {
    setStudioState((prev) => {
      const existingIds = new Set(prev.sightings.map((s) => s.id));
      const uniqueIncoming = incoming.filter((s) => !existingIds.has(s.id));
      return {
        ...prev,
        sightings: [...uniqueIncoming, ...prev.sightings],
      };
    });
  }, []);

  const handleDeleteSighting = useCallback((id: string) => {
    setStudioState((prev) => ({
      ...prev,
      sightings: prev.sightings.filter((s) => s.id !== id),
    }));
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bn-bg)] text-[var(--bn-text)]">
      {/* Clean Studio Header — zero Nimi status bars, badges, or login cards */}
      <header className="sticky top-0 z-20 border-b border-[var(--bn-border)] bg-[var(--bn-bg-elevated)]/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand Crest */}
          <div className="flex items-center gap-3">
            <BirdNetLogo className="h-9 w-9 shrink-0" />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-[var(--bn-text)]">
                  BirdNET-Analyzer
                </h1>
                <span className="hidden rounded-full bg-[var(--bn-accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--bn-accent-strong)] sm:inline">
                  Bioacoustics Studio
                </span>
              </div>
              <p className="text-[11px] text-[var(--bn-text-muted)]">
                Local-First Spectrogram Analysis &amp; Ornithology Field Journal
              </p>
            </div>
          </div>

          {/* Primary Navigation Tabs + On-Demand AI Ornithologist Trigger */}
          <nav className="flex items-center gap-2" aria-label="BirdNET workspace navigation">
            <button
              type="button"
              data-testid="bn-nav-analyzer"
              aria-current={activeTab === 'analyzer' ? 'page' : undefined}
              onClick={() => setActiveTab('analyzer')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                activeTab === 'analyzer'
                  ? 'bg-[var(--bn-accent)] text-white shadow-xs'
                  : 'border border-[var(--bn-border)] bg-[var(--bn-bg)] text-[var(--bn-text-secondary)] hover:bg-[var(--bn-bg-subtle)]'
              }`}
            >
              <AudioWaveform className="h-3.5 w-3.5" />
              <span>Spectrogram Studio</span>
            </button>

            <button
              type="button"
              data-testid="bn-nav-journal"
              aria-current={activeTab === 'journal' ? 'page' : undefined}
              onClick={() => setActiveTab('journal')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                activeTab === 'journal'
                  ? 'bg-[var(--bn-accent)] text-white shadow-xs'
                  : 'border border-[var(--bn-border)] bg-[var(--bn-bg)] text-[var(--bn-text-secondary)] hover:bg-[var(--bn-bg-subtle)]'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>Field Journal</span>
              <span
                data-testid="bn-sighting-count"
                className={`ml-0.5 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                  activeTab === 'journal'
                    ? 'bg-white/20 text-white'
                    : 'bg-[var(--bn-amber-soft)] text-[var(--bn-amber)]'
                }`}
              >
                {studioState.sightings.length}
              </span>
            </button>

            <button
              type="button"
              data-testid="bn-open-ai-btn"
              onClick={() => setAiDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--bn-amber)]/45 bg-[var(--bn-amber-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--bn-amber)] transition hover:opacity-85"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>AI Ornithologist</span>
            </button>
          </nav>
        </div>
      </header>

      {/* Main Content Workspace */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 sm:px-6">
        {activeTab === 'analyzer' ? (
          <SpectrogramStudio
            recordings={allRecordings}
            activeRecording={activeRecording}
            pcmSamples={pcmSamples}
            spectrogram={spectrogram}
            detections={detections}
            settings={studioState.settings}
            loggedDetectionIds={loggedDetectionIds}
            uploadError={uploadError}
            engineHealth={engineHealth}
            neuralBusy={neuralBusy}
            neuralError={neuralError}
            neuralActiveModel={activeNeuralResult?.modelVersion ?? null}
            neuralRavenTsv={activeNeuralResult?.ravenTsv ?? null}
            neuralResultsCsv={activeNeuralResult?.resultsCsv ?? null}
            onRunBirdNetNeural={handleRunBirdNetNeural}
            onAnalyzeExampleSoundscape={handleAnalyzeExampleSoundscape}
            onSelectRecording={handleSelectRecording}
            onUploadAudioFile={handleUploadAudioFile}
            onUpdateSettings={handleUpdateSettings}
            onLogDetection={handleLogDetection}
          />
        ) : (
          <FieldJournalView
            sightings={studioState.sightings}
            onAddSighting={handleAddManualSighting}
            onImportSightings={handleImportSightings}
            onDeleteSighting={handleDeleteSighting}
          />
        )}
      </main>

      {/* On-Demand AI Ornithologist Field Guide Slide-Over Drawer */}
      {aiDrawerOpen && (
        <AiOrnithologistDrawer
          key={accountSessionNonce}
          recording={activeRecording}
          detections={detections}
          onClose={() => setAiDrawerOpen(false)}
          onSaveDossier={handleSaveAiDossier}
        />
      )}
    </div>
  );
}
