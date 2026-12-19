# BirdNET-Analyzer

Inspect real-time time-frequency birdsong spectrograms, analyze preloaded field recordings or your own WAV/MP3/OGG audio files, log ornithology sightings with seasonal phenology tracking, export authentic BirdNET Raven Selection Tables (`.tsv`) and eBird CSV checklists, and consult an optional on-demand AI Ornithologist Field Guide.

## What you can do today

- **Analyze birdsong immediately offline with zero login**: Launch directly into four playable harmonic field recordings (*Dawn Chorus — Common Blackbird*, *Pine Ridge — Great Tit & Chaffinch*, *Wetland Dusk — Eurasian Reed Warbler*, and *Backyard — European Robin*), synthesized locally with Web Audio API and rendered on a live HTML5 `<canvas>` spectrogram using client-side Cooley-Tukey FFT/STFT math.
- **Upload and inspect your own field recordings**: Drop or select local `.wav`, `.mp3`, `.ogg`, or `.flac` recordings to decode audio entirely in your browser (`AudioContext.decodeAudioData`), render its full time-frequency spectrogram, inspect frequency-band crosshairs, audition detected segments, and review acoustic peak/chirp detections.
- **Tune spectrogram and detector controls live**: Adjust the displayed frequency ceiling (`0–12 kHz`), detection sensitivity threshold, and perceptual color map (`Inferno`, `Viridis`, or `Dawn-Slate`). Each detection row displays common name, scientific binomial, confidence percentage, time window, and peak frequency in kHz—with one-click **Log Sighting to Field Journal**.
- **Maintain a persistent Species Ledger & Seasonal Checklist**: Track your personal life list, filter sightings by habitat and season, inspect the 12-month migration phenology bar chart, record GPS coordinates and field notes, and import or export authentic BirdNET **Raven Selection Tables (`.tsv`)**, **eBird Record Format CSV**, or **Studio JSON** backups.
- **Consult the on-demand AI Ornithologist Field Guide (`ornithology_guide`)**: Open **AI Ornithologist** from the studio header to ask your configured Nimi model for habitat ecology, vocalization diagnostics, look-alike distinctions, and structured field notes grounded in your active recording's detections—then append the resulting ecological dossier directly into your Field Journal in one click.
- **Share sightings with authorized local Nimi apps (`io.github.nimiplatform.birdnet_analyzer.sightings.v1`)**: When granted under Nimi Home Integrations, connected local Nimi apps can query your local sightings ledger (`sightings.list`) or request an eBird-formatted CSV export (`sightings.export_ebird_csv`).

## Setup and sign-in

- No sign-in, cloud API key, or Nimi PC connection is required to synthesize and play field recordings, decode uploaded audio files, compute FFT/STFT spectrograms, run local acoustic peak detection, manage the Species Ledger, or import/export Raven `.tsv`, eBird CSV, and JSON files.
- Connecting to Nimi PC is requested only on demand when you invoke the **AI Ornithologist Field Guide** (`ornithology_guide` text slot). Model selection is managed inside Nimi Center, and cross-app sightings sharing is controlled under Nimi Home Integrations.

## Data and storage

- All field journal sightings, habitat and location tags, notes, and spectrogram display preferences are stored locally in your browser's `localStorage` and remain private on your device. Uploaded audio buffers stay strictly in local browser memory for the active session and are never uploaded to external servers.
- The app makes zero publisher network requests and sends no analytics or telemetry.
- When you invoke the **AI Ornithologist Field Guide**, only your ornithology question and a compact text summary of the active recording's detected species, peak frequencies, and time windows are sent to your chosen Nimi Runtime model.

## Limits and help

- This local-first Nimi web adaptation brings BirdNET-Analyzer's interactive spectrogram inspection, acoustic segment review, and Raven Selection Table / eBird workflows to Nimi Desktop and Web carriers. Batch-processing multi-gigabyte SD card folders with full Python TensorFlow/TFLite BirdNET 3.0 deep-learning checkpoints or training custom classifiers remains available in the upstream desktop/CLI Python suite.
- Client-side acoustic peak detection uses deterministic spectral-band and modulation heuristics on browser-decoded PCM audio; verify rare or regionally unusual species identifications and AI Ornithologist notes with local field guides before submitting records to citizen-science databases.
- Adapted under the MIT License from [BirdNET-Analyzer](https://github.com/birdnet-team/BirdNET-Analyzer) by the K. Lisa Yang Center for Conservation Bioacoustics at the Cornell Lab of Ornithology and Chemnitz University of Technology. Report Nimi adaptation issues at [nimiplatform/BirdNET-Analyzer](https://github.com/nimiplatform/BirdNET-Analyzer/issues).
