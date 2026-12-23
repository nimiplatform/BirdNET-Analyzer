"""
Localhost-only Python inference sidecar wrapping the genuine upstream
`birdnet_analyzer` engine (BirdNET 3.0 ONNX Runtime) for Nimi Native Electron.

Runs strictly bound to 127.0.0.1 on an ephemeral port with per-launch Bearer token auth.
"""

from __future__ import annotations

import argparse
import base64
import csv
import importlib.metadata as importlib_metadata
import io
import json
import multiprocessing
import os
import pathlib
import sys
import tempfile
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any


class _ServerConfig:
    host: str = "127.0.0.1"
    port: int = 0
    token: str = ""
    model_dir: str = ""
    example_wav: str = ""


CONFIG = _ServerConfig()
ANALYSIS_LOCK = threading.Lock()
_EBIRD_CODES_CACHE: dict[str, str] | None = None


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="BirdNET-Analyzer Nimi local inference sidecar")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--token", required=True)
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--example-wav", default="")
    return parser.parse_args()


def load_ebird_codes() -> dict[str, str]:
    global _EBIRD_CODES_CACHE
    if _EBIRD_CODES_CACHE is not None:
        return _EBIRD_CODES_CACHE
    try:
        import birdnet_analyzer

        pkg_dir = pathlib.Path(birdnet_analyzer.__file__).resolve().parent
        codes_path = pkg_dir / "eBird_taxonomy_codes_2024E.json"
        if codes_path.is_file():
            _EBIRD_CODES_CACHE = json.loads(codes_path.read_text(encoding="utf-8"))
            return _EBIRD_CODES_CACHE
    except Exception:
        pass
    _EBIRD_CODES_CACHE = {}
    return _EBIRD_CODES_CACHE


def resolve_species_code(scientific_name: str, common_name: str) -> str:
    ebird_codes = load_ebird_codes()
    label = f"{scientific_name}_{common_name}"
    if label in ebird_codes:
        return str(ebird_codes[label])
    sci_lower = scientific_name.strip().lower()
    for key, code in ebird_codes.items():
        if key.lower().startswith(f"{sci_lower}_"):
            return str(code)
    cleaned = "".join(ch for ch in common_name.lower() if ch.isalnum())
    return (cleaned[:6] or "aves01")


def read_audio_metadata(audio_path: pathlib.Path) -> tuple[float, int]:
    try:
        import soundfile as sf

        info = sf.info(str(audio_path))
        return float(info.duration), int(info.samplerate)
    except Exception:
        return 0.0, 48000


def run_birdnet_analysis(payload: dict[str, Any]) -> dict[str, Any]:
    import birdnet_analyzer
    from birdnet_analyzer.analyze.core import analyze as birdnet_analyze

    use_example = bool(payload.get("example", False))
    min_conf = float(payload.get("minConf", 0.25))
    min_conf = max(0.01, min(0.99, min_conf))
    sensitivity = float(payload.get("sensitivity", 1.0))
    sensitivity = max(0.5, min(1.5, sensitivity))
    fmin = int(payload.get("fmin", 0))
    fmax = int(payload.get("fmax", 15000))
    overlap = float(payload.get("overlap", 0.0))
    overlap = max(0.0, min(2.9, overlap))
    locale = str(payload.get("locale", "en_us") or "en_us")
    birdnet_ver = str(payload.get("birdnetVersion", "3.0") or "3.0")

    lat_raw = payload.get("lat")
    lon_raw = payload.get("lon")
    week_raw = payload.get("week")
    lat = float(lat_raw) if lat_raw is not None and lat_raw != "" else None
    lon = float(lon_raw) if lon_raw is not None and lon_raw != "" else None
    week = int(week_raw) if week_raw is not None and week_raw != "" else None
    if (lat is None) != (lon is None):
        lat = None
        lon = None

    with tempfile.TemporaryDirectory(prefix="birdnet-run-") as tmp_dir_str:
        tmp_dir = pathlib.Path(tmp_dir_str)
        output_dir = tmp_dir / "out"
        output_dir.mkdir(parents=True, exist_ok=True)

        if use_example:
            example_path = pathlib.Path(CONFIG.example_wav)
            if not example_path.is_file():
                raise FileNotFoundError(f"Upstream example audio not found: {example_path}")
            audio_path = tmp_dir / "soundscape.wav"
            audio_path.write_bytes(example_path.read_bytes())
            display_file_name = "soundscape.wav"
        else:
            audio_b64 = payload.get("audioBase64")
            if not isinstance(audio_b64, str) or not audio_b64.strip():
                raise ValueError("Request must set example=true or provide audioBase64.")
            raw_name = str(payload.get("fileName") or "recording.wav")
            safe_name = pathlib.Path(raw_name).name or "recording.wav"
            if "." not in safe_name:
                safe_name = f"{safe_name}.wav"
            audio_path = tmp_dir / safe_name
            audio_path.write_bytes(base64.b64decode(audio_b64))
            display_file_name = safe_name

        duration_sec, sample_rate = read_audio_metadata(audio_path)

        with ANALYSIS_LOCK:
            birdnet_analyze(
                str(audio_path),
                str(output_dir),
                model="birdnet",
                birdnet=birdnet_ver,  # type: ignore[arg-type]
                min_conf=min_conf,
                lat=lat,
                lon=lon,
                week=week,
                sensitivity=sensitivity,
                overlap=overlap,
                fmin=fmin,
                fmax=fmax,
                batch_size=1,
                n_workers=1,
                n_producers=1,
                device="CPU",
                rtype=["table", "csv"],
                split_tables=True,
                locale=locale,  # type: ignore[arg-type]
            )

        raven_files = sorted(output_dir.glob("*.selection.table.txt")) or sorted(
            output_dir.glob("*.txt")
        )
        csv_files = sorted(output_dir.glob("*.results.csv")) or sorted(
            output_dir.glob("*.csv")
        )

        raven_tsv = raven_files[0].read_text(encoding="utf-8") if raven_files else ""
        results_csv = csv_files[0].read_text(encoding="utf-8") if csv_files else ""

        detections: list[dict[str, Any]] = []
        if results_csv:
            reader = csv.DictReader(io.StringIO(results_csv))
            for idx, row in enumerate(reader, start=1):
                start_s = float(row.get("Start (s)") or 0.0)
                end_s = float(row.get("End (s)") or (start_s + 3.0))
                sci_name = (row.get("Scientific name") or "").strip()
                common_name = (row.get("Common name") or "").strip() or sci_name
                conf = float(row.get("Confidence") or 0.0)
                sp_code = resolve_species_code(sci_name, common_name)
                low_hz = max(0, fmin)
                high_hz = min(15000, fmax if fmax > low_hz else 15000)
                peak_hz = int((low_hz + high_hz) / 2)
                detections.append(
                    {
                        "id": f"birdnet-{idx}-{sp_code}-{int(round(start_s * 10))}",
                        "speciesCode": sp_code,
                        "commonName": common_name,
                        "scientificName": sci_name or "Aves sp.",
                        "confidence": round(conf, 4),
                        "beginTimeSec": round(start_s, 2),
                        "endTimeSec": round(end_s, 2),
                        "lowFreqHz": low_hz,
                        "highFreqHz": high_hz,
                        "peakFreqHz": peak_hz,
                        "recordingFileName": display_file_name,
                    }
                )

        detections.sort(key=lambda d: (d["beginTimeSec"], -d["confidence"]))

        return {
            "ok": True,
            "engine": "birdnet_analyzer",
            "modelVersion": birdnet_ver,
            "birdnetVersion": importlib_metadata.version("birdnet"),
            "birdnetAnalyzerVersion": birdnet_analyzer.__version__,
            "fileName": display_file_name,
            "durationSec": round(duration_sec, 2),
            "sampleRate": sample_rate,
            "detections": detections,
            "ravenTsv": raven_tsv,
            "resultsCsv": results_csv,
        }


class BirdNetHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        return

    def _authorized(self) -> bool:
        auth = self.headers.get("Authorization", "")
        return auth == f"Bearer {CONFIG.token}"

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:
        if not self._authorized():
            self._send_json(401, {"ok": False, "error": "Unauthorized"})
            return

        if self.path == "/health":
            import birdnet_analyzer
            import onnxruntime

            example_ok = bool(CONFIG.example_wav and pathlib.Path(CONFIG.example_wav).is_file())
            self._send_json(
                200,
                {
                    "ok": True,
                    "python": f"{sys.version_info[0]}.{sys.version_info[1]}.{sys.version_info[2]}",
                    "birdnetVersion": importlib_metadata.version("birdnet"),
                    "birdnetAnalyzerVersion": birdnet_analyzer.__version__,
                    "onnxruntimeVersion": onnxruntime.__version__,
                    "modelVersion": "3.0",
                    "exampleWavAvailable": example_ok,
                    "modelDir": CONFIG.model_dir,
                },
            )
            return

        if self.path == "/example-audio":
            example_path = pathlib.Path(CONFIG.example_wav)
            if not example_path.is_file():
                self._send_json(404, {"ok": False, "error": "Example soundscape.wav not found."})
                return
            raw = example_path.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return

        self._send_json(404, {"ok": False, "error": "Not found"})

    def do_POST(self) -> None:
        if not self._authorized():
            self._send_json(401, {"ok": False, "error": "Unauthorized"})
            return

        if self.path == "/shutdown":
            self._send_json(200, {"ok": True})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return

        if self.path == "/analyze":
            try:
                content_len = int(self.headers.get("Content-Length", "0"))
                if content_len <= 0 or content_len > 80 * 1024 * 1024:
                    self._send_json(400, {"ok": False, "error": "Invalid request body size."})
                    return
                body = self.rfile.read(content_len)
                payload = json.loads(body.decode("utf-8"))
                if not isinstance(payload, dict):
                    self._send_json(400, {"ok": False, "error": "JSON object body expected."})
                    return
                result = run_birdnet_analysis(payload)
                self._send_json(200, result)
            except Exception as exc:
                traceback.print_exc(file=sys.stderr)
                self._send_json(500, {"ok": False, "error": str(exc)})
            return

        self._send_json(404, {"ok": False, "error": "Not found"})


def main() -> None:
    args = parse_args()
    CONFIG.host = args.host
    CONFIG.port = args.port
    CONFIG.token = args.token
    CONFIG.model_dir = args.model_dir
    CONFIG.example_wav = args.example_wav

    os.makedirs(CONFIG.model_dir, exist_ok=True)
    os.environ["BIRDNET_APP_DATA"] = CONFIG.model_dir
    os.environ["BIRDNET_ANALYZER_MODEL_DIR"] = CONFIG.model_dir

    # Warm core imports once in main process so /health is immediate.
    import birdnet  # noqa: F401
    import birdnet_analyzer  # noqa: F401
    import onnxruntime  # noqa: F401
    import soundfile  # noqa: F401

    load_ebird_codes()

    server = ThreadingHTTPServer((CONFIG.host, CONFIG.port), BirdNetHandler)
    bound_port = server.server_address[1]
    sys.stdout.write(json.dumps({"ready": True, "host": CONFIG.host, "port": bound_port}) + "\n")
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
