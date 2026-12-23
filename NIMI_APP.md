# BirdNET-Analyzer

Run real avian species identification locally with the embedded upstream Python **BirdNET-Analyzer 3.0 (ONNX Runtime)** engine, inspect live STFT birdsong spectrograms, analyze the official Cornell reference `soundscape.wav` or your own `.wav`/`.mp3`/`.ogg`/`.flac` field recordings, export authentic BirdNET **Raven Selection Tables (`.tsv`)**, **BirdNET CSV**, and **eBird CSV** checklists, and consult an optional on-demand AI Ornithologist Field Guide.

## What you can do today

- **Run genuine BirdNET 3.0 ONNX species identification locally**: Click **Analyze soundscape.wav** to run the embedded upstream Python `birdnet_analyzer` engine (`birdnet` + `onnxruntime`) on the official upstream Cornell reference recording, or upload any local `.wav`, `.mp3`, `.ogg`, or `.flac` field recording and click **Run BirdNET 3.0 (ONNX)** to detect species with real timestamps, scientific binomials, eBird species codes, and confidence scores.
- **Inspect live STFT spectrograms immediately with zero login**: Explore four preloaded playable harmonic field recordings (*Dawn Chorus — Common Blackbird*, *Pine Ridge — Great Tit & Chaffinch*, *Wetland Dusk — Eurasian Reed Warbler*, and *Backyard — European Robin*) or uploaded recordings rendered on a real-time HTML5 `<canvas>` spectrogram using client-side Cooley-Tukey FFT/STFT math, adjustable frequency ceilings (`0–12 kHz`), detection sensitivity, and perceptual color maps (`Inferno`, `Viridis`, `Dawn-Slate`).
- **Export authentic bioacoustic formats**: Download genuine upstream BirdNET-Analyzer **Raven Selection Tables (`.tsv`)** and **BirdNET Results CSV (`.csv`)** generated directly by `birdnet_analyzer`, or manage a persistent **Species Ledger & Seasonal Checklist** with 12-month migration phenology, habitat filters, and bidirectional **Raven `.tsv`**, **eBird Record Format CSV**, and **Studio JSON** import/export.
- **Consult the on-demand AI Ornithologist Field Guide (`ornithology_guide`)**: Open **AI Ornithologist** from the studio header to ask your configured Nimi model for habitat ecology, vocalization diagnostics, look-alike distinctions, and structured field notes grounded in your active recording's detections—then save the ecological dossier straight into your Field Journal.
- **Share sightings with authorized local Nimi apps (`io.github.nimiplatform.birdnet_analyzer.sightings.v1`)**: When granted under Nimi Home Integrations, connected local Nimi apps can query your local sightings ledger (`sightings.list`) or request an eBird-formatted CSV export (`sightings.export_ebird_csv`).

## Setup and sign-in

- No sign-in, cloud API key, or Nimi PC connection is required to run the embedded Python BirdNET 3.0 ONNX engine, inspect spectrograms, manage the Field Journal, or export Raven `.tsv`, BirdNET CSV, and eBird CSV files.
- **First-run model cache**: The first time you invoke **Run BirdNET 3.0 (ONNX)** or **Analyze soundscape.wav**, the embedded upstream `birdnet` library downloads the open-weight BirdNET 3.0 ONNX acoustic model checkpoint once into your local Nimi Electron host profile (`userData/birdnet-models/`). Every subsequent analysis runs completely offline using that local cache.
- Connecting to Nimi PC is requested only on demand when you invoke the **AI Ornithologist Field Guide** (`ornithology_guide` text slot). Model selection is managed inside Nimi Center, and cross-app sightings sharing is controlled under Nimi Home Integrations.

## Data and storage

- All uploaded audio files are processed strictly on your device inside the local Electron host and localhost-only Python sidecar (`127.0.0.1` with per-launch Bearer token authentication). Audio recordings are never uploaded to external servers.
- Cached BirdNET 3.0 ONNX models are stored in `userData/birdnet-models/` inside the Nimi desktop host profile; sightings, notes, and spectrogram preferences are stored in local host storage and are never deleted on Nimi sign-out, revocation, or disconnect.
- When you invoke the **AI Ornithologist Field Guide**, only your ornithology question and a compact text summary of detected species, frequencies, and time windows are sent to your chosen Nimi Runtime model.

## Architecture and differences from upstream

- **Embedded upstream engine (`upstream_engine_embedded`)**: The packaged Nimi Native Electron app bundles a self-contained portable Python 3.12 runtime with upstream `birdnet_analyzer` 3.0, `birdnet`, and `onnxruntime` (CPU ONNX inference—no TensorFlow installation required) alongside the upstream `soundscape.wav` reference recording and eBird taxonomy code map.
- **Differences from upstream CLI/Gradio**: This desktop adaptation focuses on interactive single-recording bioacoustic inspection, BirdNET 3.0 ONNX inference, Raven/CSV/eBird workflows, and a persistent Field Journal inside Nimi's Electron shell. Multi-terabyte folder batch jobs, GPU CUDA execution, Perch models, and custom TensorFlow classifier training remain available via the upstream Python CLI (`birdnet-analyzer`).
- Before running **Run BirdNET 3.0 (ONNX)** on a recording, the studio displays an instant client-side FFT/STFT spectral-peak preview so you can audition recordings immediately; click **Run BirdNET 3.0 (ONNX)** for full neural species classification. Verify rare or regionally unusual species identifications and AI notes against regional field guides before submitting records to eBird.
- Adapted under the MIT License from [BirdNET-Analyzer](https://github.com/birdnet-team/BirdNET-Analyzer) by the K. Lisa Yang Center for Conservation Bioacoustics at the Cornell Lab of Ornithology and Chemnitz University of Technology. Report Nimi adaptation issues at [nimiplatform/BirdNET-Analyzer](https://github.com/nimiplatform/BirdNET-Analyzer/issues).
