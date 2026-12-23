import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const localNimiDir = path.join(appRoot, '.nimi', 'local');
const runtimeRootDir = path.join(localNimiDir, 'birdnet-runtime');
const stagedPythonDir = path.join(runtimeRootDir, 'python');
const stagedExampleDir = path.join(runtimeRootDir, 'example');
const runtimeManifestPath = path.join(runtimeRootDir, 'runtime-manifest.json');
const pipCacheDir = path.join(localNimiDir, 'pip-cache');
const isWindows = process.platform === 'win32';

const RUNTIME_SCHEMA_VERSION = 1;
const PYTHON_MINOR_TAG = '3.12';

/**
 * Pinned, SHA256-verified Astral python-build-standalone `install_only_stripped`
 * archives for relocatable Windows x64 and macOS arm64 desktop execution.
 */
export const PORTABLE_PYTHON_BUILDS = Object.freeze({
  'win32-x64': Object.freeze({
    releaseTag: '20261215',
    pythonVersion: '3.12.16',
    filename: 'cpython-3.12.16+20261215-x86_64-pc-windows-msvc-install_only_stripped.tar.gz',
    url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.12.16%2B20261215-x86_64-pc-windows-msvc-install_only_stripped.tar.gz',
    sha256: '51ce1061f62891598a63d3adefd55d4e6381ac82f2d2dbc7fe352511789831da',
  }),
  'darwin-arm64': Object.freeze({
    releaseTag: '20261215',
    pythonVersion: '3.12.16',
    filename: 'cpython-3.12.16+20261215-aarch64-apple-darwin-install_only_stripped.tar.gz',
    url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.12.16%2B20261215-aarch64-apple-darwin-install_only_stripped.tar.gz',
    sha256: '608715a9847420a9928bdf8d2fb8138b85fdd688880a5f957c25513160597255',
  }),
});

/**
 * Real upstream BirdNET 3.0 ONNX inference runtime dependencies
 * (without heavyweight TensorFlow/Keras training or Gradio web server stacks).
 */
export const BIRDNET_RUNTIME_REQUIREMENTS = Object.freeze([
  'birdnet>=1.7.0',
  'onnxruntime>=1.18.0',
  'soundfile>=0.12.1',
  'soxr>=1.0.0',
  'numpy',
  'scipy',
  'pandas',
  'pyarrow',
  'tqdm',
  'truststore',
  'scikit-learn',
]);

function getTargetPlatformKey() {
  return `${process.platform}-${process.arch}`;
}

function getPinnedPythonSpec() {
  const key = getTargetPlatformKey();
  const spec = PORTABLE_PYTHON_BUILDS[key];
  if (!spec) {
    throw new Error(
      `Unsupported host platform for portable BirdNET Python runtime: ${key}. Supported targets: ${Object.keys(PORTABLE_PYTHON_BUILDS).join(', ')}.`,
    );
  }
  return spec;
}

export function resolvePortablePythonExecutable(pythonRoot) {
  if (isWindows) {
    return path.join(pythonRoot, 'python.exe');
  }
  const versioned = path.join(pythonRoot, 'bin', `python${PYTHON_MINOR_TAG}`);
  if (existsSync(versioned)) return versioned;
  return path.join(pythonRoot, 'bin', 'python3');
}

export function resolvePortableSitePackagesDir(pythonRoot) {
  return isWindows
    ? path.join(pythonRoot, 'Lib', 'site-packages')
    : path.join(pythonRoot, 'lib', `python${PYTHON_MINOR_TAG}`, 'site-packages');
}

export function resolveStagedRuntimePaths(root = appRoot) {
  const runtimeDir = path.join(root, '.nimi', 'local', 'birdnet-runtime');
  const pythonDir = path.join(runtimeDir, 'python');
  const exampleDir = path.join(runtimeDir, 'example');
  return {
    runtimeDir,
    pythonDir,
    exampleDir,
    exampleWavPath: path.join(exampleDir, 'soundscape.wav'),
    pythonExe: resolvePortablePythonExecutable(pythonDir),
    sitePackagesDir: resolvePortableSitePackagesDir(pythonDir),
    manifestPath: path.join(runtimeDir, 'runtime-manifest.json'),
  };
}

function runChecked(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    windowsHide: true,
    ...options,
  });
  if (result.error) {
    throw new Error(`Failed to execute ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with status ${String(result.status)}`);
  }
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function maxMtimeMs(targetPath, ignoreNames = new Set()) {
  if (!existsSync(targetPath)) return 0;
  const stats = statSync(targetPath);
  if (stats.isFile()) return Math.floor(stats.mtimeMs);
  let latest = 0;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    if (ignoreNames.has(entry.name) || entry.name.endsWith('.pyc') || entry.name.endsWith('.pyo')) {
      continue;
    }
    const childMax = maxMtimeMs(path.join(targetPath, entry.name), ignoreNames);
    if (childMax > latest) latest = childMax;
  }
  return latest;
}

function computeRuntimeFingerprint(spec) {
  const pkgMtime = maxMtimeMs(path.join(appRoot, 'birdnet_analyzer'), new Set(['__pycache__', 'gui']));
  const pyprojectMtime = maxMtimeMs(path.join(appRoot, 'pyproject.toml'));
  const payload = JSON.stringify({
    schema: RUNTIME_SCHEMA_VERSION,
    target: getTargetPlatformKey(),
    pythonSha256: spec.sha256,
    requirements: BIRDNET_RUNTIME_REQUIREMENTS,
    pkgMtime,
    pyprojectMtime,
  });
  return createHash('sha256').update(payload).digest('hex');
}

async function ensureStandalonePythonArchive(spec) {
  const explicitArchive = process.env.NIMI_PYTHON_STANDALONE_ARCHIVE?.trim();
  if (explicitArchive) {
    const resolved = path.resolve(explicitArchive);
    if (!existsSync(resolved)) {
      throw new Error(`NIMI_PYTHON_STANDALONE_ARCHIVE does not exist: ${resolved}`);
    }
    const actualSha = sha256File(resolved);
    if (actualSha !== spec.sha256) {
      throw new Error(`SHA256 mismatch for NIMI_PYTHON_STANDALONE_ARCHIVE (${resolved})`);
    }
    return resolved;
  }

  const cacheDir = process.env.NIMI_PYTHON_STANDALONE_CACHE_DIR?.trim()
    ? path.resolve(process.env.NIMI_PYTHON_STANDALONE_CACHE_DIR.trim())
    : path.join(localNimiDir, 'python-standalone');
  mkdirSync(cacheDir, { recursive: true });
  const archivePath = path.join(cacheDir, spec.filename);

  if (existsSync(archivePath)) {
    const actualSha = sha256File(archivePath);
    if (actualSha === spec.sha256) {
      process.stdout.write(`[birdnet-runtime] Reusing verified standalone Python archive: ${spec.filename}\n`);
      return archivePath;
    }
    rmSync(archivePath, { force: true });
  }

  process.stdout.write(
    `[birdnet-runtime] Downloading pinned standalone CPython ${spec.pythonVersion} (${spec.releaseTag})...\n`,
  );
  const response = await fetch(spec.url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'nimi-birdnet-runtime-builder' },
  });
  if (!response.ok) {
    throw new Error(`Failed to download standalone Python (${response.status} ${response.statusText}): ${spec.url}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const actualSha = createHash('sha256').update(bytes).digest('hex');
  if (actualSha !== spec.sha256) {
    throw new Error(`SHA256 verification failed for ${spec.filename}: expected ${spec.sha256}, got ${actualSha}`);
  }
  const tempPart = `${archivePath}.${process.pid}.part`;
  writeFileSync(tempPart, bytes);
  renameSync(tempPart, archivePath);
  process.stdout.write(
    `[birdnet-runtime] Verified standalone Python archive SHA256 (${(bytes.length / (1024 * 1024)).toFixed(1)} MB).\n`,
  );
  return archivePath;
}

function buildInstallEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.PYTHONHOME;
  delete env.PYTHONPATH;
  delete env.PYTHONSTARTUP;
  delete env.VIRTUAL_ENV;
  env.PYTHONNOUSERSITE = '1';
  env.PYTHONUTF8 = '1';
  env.PIP_DISABLE_PIP_VERSION_CHECK = '1';
  env.PIP_NO_PYTHON_VERSION_WARNING = '1';
  return env;
}

function walkTree(dirPath, visitor) {
  if (!existsSync(dirPath)) return;
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    const lstat = lstatSync(fullPath);
    visitor(fullPath, entry.name, lstat);
    if (lstat.isDirectory()) {
      walkTree(fullPath, visitor);
    }
  }
}

function prunePortablePythonTree(pythonRoot) {
  const sitePackages = resolvePortableSitePackagesDir(pythonRoot);
  const stdlibDir = isWindows
    ? path.join(pythonRoot, 'Lib')
    : path.join(pythonRoot, 'lib', `python${PYTHON_MINOR_TAG}`);

  const removablePaths = [
    path.join(pythonRoot, 'include'),
    path.join(pythonRoot, 'libs'),
    path.join(pythonRoot, 'tcl'),
    path.join(pythonRoot, 'share'),
    path.join(pythonRoot, 'pythonw.exe'),
    path.join(stdlibDir, 'tkinter'),
    path.join(stdlibDir, 'idlelib'),
    path.join(stdlibDir, 'ensurepip'),
    path.join(stdlibDir, 'turtledemo'),
    path.join(stdlibDir, 'turtle.py'),
    path.join(stdlibDir, 'test'),
    path.join(stdlibDir, 'pydoc_data'),
  ];
  if (isWindows) {
    removablePaths.push(path.join(pythonRoot, 'Scripts'));
  }
  for (const target of removablePaths) {
    rmSync(target, { recursive: true, force: true });
  }

  if (!isWindows) {
    const binDir = path.join(pythonRoot, 'bin');
    if (existsSync(binDir)) {
      const keepBinNames = new Set(['python3', `python${PYTHON_MINOR_TAG}`]);
      for (const entry of readdirSync(binDir)) {
        if (!keepBinNames.has(entry)) {
          rmSync(path.join(binDir, entry), { recursive: true, force: true });
        }
      }
    }
  }

  if (existsSync(sitePackages)) {
    for (const entry of readdirSync(sitePackages)) {
      if (entry === 'pip' || /^pip-.*\.dist-info$/u.test(entry)) {
        rmSync(path.join(sitePackages, entry), { recursive: true, force: true });
      }
      if (entry.endsWith('.dist-info')) {
        rmSync(path.join(sitePackages, entry, 'direct_url.json'), { force: true });
      }
    }
  }

  const toDelete = [];
  walkTree(pythonRoot, (fullPath, name, lstat) => {
    if (lstat.isDirectory() && name === '__pycache__') {
      toDelete.push(fullPath);
    } else if (lstat.isFile() && (name.endsWith('.pyc') || name.endsWith('.pyo'))) {
      toDelete.push(fullPath);
    }
  });
  for (const target of toDelete) {
    rmSync(target, { recursive: true, force: true });
  }
}

function stageExampleAudioFiles() {
  mkdirSync(stagedExampleDir, { recursive: true });
  const srcExampleDir = path.join(appRoot, 'birdnet_analyzer', 'example');
  for (const name of ['soundscape.wav', 'species_list.txt']) {
    const src = path.join(srcExampleDir, name);
    const dst = path.join(stagedExampleDir, name);
    if (existsSync(src)) {
      copyFileSync(src, dst);
    }
  }
}

export function verifyPortablePythonRuntime(pythonRoot) {
  const resolvedRoot = path.resolve(pythonRoot);
  const pythonExe = resolvePortablePythonExecutable(resolvedRoot);
  if (!existsSync(pythonExe)) {
    throw new Error(`Portable Python executable not found at ${pythonExe}`);
  }

  const tempVerifyDir = mkdtempSync(path.join(os.tmpdir(), 'birdnet-portable-verify-'));
  try {
    const verifyScript = [
      'import importlib.metadata as md, json, pathlib, sys',
      'expected_root = pathlib.Path(sys.argv[1]).resolve()',
      'def is_inside(candidate, root):',
      '    try:',
      '        pathlib.Path(candidate).resolve().relative_to(root)',
      '        return True',
      '    except Exception:',
      '        return False',
      'assert is_inside(sys.executable, expected_root), f"executable outside runtime: {sys.executable}"',
      'import birdnet, birdnet_analyzer, onnxruntime, soundfile, soxr, pandas, numpy',
      'from birdnet_analyzer.analyze.core import analyze',
      'assert callable(analyze)',
      'assert is_inside(birdnet.__file__, expected_root), f"birdnet outside runtime: {birdnet.__file__}"',
      'assert is_inside(birdnet_analyzer.__file__, expected_root), f"birdnet_analyzer outside runtime: {birdnet_analyzer.__file__}"',
      'print(json.dumps({',
      '    "ok": True,',
      '    "python": f"{sys.version_info[0]}.{sys.version_info[1]}.{sys.version_info[2]}",',
      '    "birdnet": md.version("birdnet"),',
      '    "birdnet_analyzer": birdnet_analyzer.__version__,',
      '    "onnxruntime": onnxruntime.__version__,',
      '}))',
    ].join('\n');

    const scrubbedEnv = {
      PATH: '',
      PYTHONHOME: '',
      PYTHONPATH: '',
      PYTHONNOUSERSITE: '1',
      BIRDNET_APP_DATA: tempVerifyDir,
      APPDATA: tempVerifyDir,
      LOCALAPPDATA: tempVerifyDir,
      XDG_DATA_HOME: tempVerifyDir,
      ...(isWindows && process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
    };

    const result = spawnSync(
      pythonExe,
      ['-I', '-B', '-X', 'utf8', '-c', verifyScript, resolvedRoot],
      {
        cwd: tempVerifyDir,
        env: scrubbedEnv,
        encoding: 'utf8',
        windowsHide: true,
      },
    );

    if (result.error) {
      throw new Error(`Failed to execute portable Python verification (${pythonExe}): ${result.error.message}`);
    }
    if (result.status !== 0) {
      throw new Error(
        `Portable Python verification failed (exit ${String(result.status)}):\nSTDOUT: ${result.stdout || ''}\nSTDERR: ${result.stderr || ''}`,
      );
    }

    return {
      ...JSON.parse(result.stdout.trim()),
      pythonRoot: resolvedRoot,
      pythonExe,
    };
  } finally {
    rmSync(tempVerifyDir, { recursive: true, force: true });
  }
}

function readExistingManifest() {
  if (!existsSync(runtimeManifestPath)) return null;
  try {
    return JSON.parse(readFileSync(runtimeManifestPath, 'utf8'));
  } catch {
    return null;
  }
}

export async function ensureBirdNetRuntimePrepared(options = {}) {
  const forceRebuild = options.force === true || process.env.BIRDNET_REBUILD_RUNTIME === '1';
  const spec = getPinnedPythonSpec();

  stageExampleAudioFiles();

  const expectedFingerprint = computeRuntimeFingerprint(spec);
  const existingManifest = readExistingManifest();
  if (
    !forceRebuild
    && existingManifest?.fingerprint === expectedFingerprint
    && existsSync(resolvePortablePythonExecutable(stagedPythonDir))
  ) {
    try {
      const verified = verifyPortablePythonRuntime(stagedPythonDir);
      process.stdout.write(
        `[birdnet-runtime] Verified portable runtime: Python ${verified.python}, birdnet ${verified.birdnet}, birdnet_analyzer ${verified.birdnet_analyzer}, onnxruntime ${verified.onnxruntime}\n`,
      );
      return { ...resolveStagedRuntimePaths(appRoot), verified };
    } catch (error) {
      process.stdout.write(
        `[birdnet-runtime] Existing staged runtime failed verification (${error instanceof Error ? error.message : String(error)}); rebuilding...\n`,
      );
    }
  }

  const archivePath = await ensureStandalonePythonArchive(spec);
  mkdirSync(runtimeRootDir, { recursive: true });
  mkdirSync(pipCacheDir, { recursive: true });

  const stagingWorkDir = mkdtempSync(path.join(runtimeRootDir, 'staging-'));
  try {
    process.stdout.write(`[birdnet-runtime] Extracting standalone Python ${spec.pythonVersion}...\n`);
    runChecked('tar', ['-xzf', archivePath, '-C', stagingWorkDir], { cwd: appRoot });

    const stagingPythonRoot = path.join(stagingWorkDir, 'python');
    const stagingPythonExe = resolvePortablePythonExecutable(stagingPythonRoot);
    if (!existsSync(stagingPythonExe)) {
      throw new Error(`Extracted standalone Python archive did not contain ${stagingPythonExe}`);
    }

    const installEnv = buildInstallEnv();

    process.stdout.write('[birdnet-runtime] Installing birdnet, onnxruntime, soundfile, soxr, pandas, and scipy...\n');
    runChecked(
      stagingPythonExe,
      [
        '-I',
        '-X',
        'utf8',
        '-m',
        'pip',
        'install',
        '--cache-dir',
        pipCacheDir,
        '--no-compile',
        '--no-warn-script-location',
        '--prefer-binary',
        ...BIRDNET_RUNTIME_REQUIREMENTS,
      ],
      { cwd: appRoot, env: installEnv },
    );

    process.stdout.write('[birdnet-runtime] Installing non-editable local birdnet_analyzer wheel...\n');
    runChecked(
      stagingPythonExe,
      [
        '-I',
        '-X',
        'utf8',
        '-m',
        'pip',
        'install',
        '--cache-dir',
        pipCacheDir,
        '--no-compile',
        '--no-warn-script-location',
        '--no-deps',
        '.',
      ],
      { cwd: appRoot, env: installEnv },
    );

    process.stdout.write('[birdnet-runtime] Pruning build-only metadata, wrappers, and bytecode caches...\n');
    prunePortablePythonTree(stagingPythonRoot);

    const verifiedStaging = verifyPortablePythonRuntime(stagingPythonRoot);
    rmSync(stagedPythonDir, { recursive: true, force: true });
    renameSync(stagingPythonRoot, stagedPythonDir);

    const verified = verifyPortablePythonRuntime(stagedPythonDir);
    writeFileSync(
      runtimeManifestPath,
      `${JSON.stringify(
        {
          schemaVersion: RUNTIME_SCHEMA_VERSION,
          fingerprint: expectedFingerprint,
          target: getTargetPlatformKey(),
          pythonReleaseTag: spec.releaseTag,
          pythonVersion: verified.python,
          pythonArchiveSha256: spec.sha256,
          birdnetVersion: verified.birdnet,
          birdnetAnalyzerVersion: verified.birdnet_analyzer,
          onnxruntimeVersion: verified.onnxruntime,
          stagingVerifiedPython: verifiedStaging.python,
          preparedAt: new Date().toISOString(),
        },
        null,
        2,
      )}\n`,
      'utf8',
    );

    process.stdout.write(
      `[birdnet-runtime] Ready (portable): Python ${verified.python}, birdnet ${verified.birdnet}, birdnet_analyzer ${verified.birdnet_analyzer}, onnxruntime ${verified.onnxruntime}\n`,
    );
    return { ...resolveStagedRuntimePaths(appRoot), verified };
  } finally {
    rmSync(stagingWorkDir, { recursive: true, force: true });
    rmSync(path.join(appRoot, 'build'), { recursive: true, force: true });
    rmSync(path.join(appRoot, 'birdnet_analyzer.egg-info'), { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  await ensureBirdNetRuntimePrepared();
}
