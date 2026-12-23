import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export const NIMI_BIRDNET_API_PREFIX = '/api/nimi-birdnet/';

export function isNimiBirdNetApiPath(pathname: string): boolean {
  return pathname.startsWith(NIMI_BIRDNET_API_PREFIX);
}

export function resolveRendererAssetPath(baseDir: string, pathname: string): string | null {
  const decoded = decodeURIComponent(pathname || '/');
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(baseDir, relative);
  const root = path.resolve(baseDir);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    return null;
  }
  return resolved;
}

export interface BirdNetBackendReadyInfo {
  readonly host: string;
  readonly port: number;
  readonly origin: string;
  readonly token: string;
  readonly modelDir: string;
}

export interface BirdNetBackendPaths {
  readonly pythonExe: string;
  readonly serverScript: string;
  readonly exampleWav: string;
}

export function resolveBirdNetBackendPaths(
  appRoot: string,
  resourcesPath?: string,
): BirdNetBackendPaths {
  const isWin = process.platform === 'win32';
  const pyRel = isWin ? 'python.exe' : path.join('bin', 'python3');

  // 1. Packaged Electron production layout (extraResource: birdnet-runtime)
  if (resourcesPath) {
    const prodRuntime = path.join(resourcesPath, 'birdnet-runtime');
    const prodPy = path.join(prodRuntime, 'python', pyRel);
    const prodScript = path.join(prodRuntime, 'birdnet-server.py');
    const prodExample = path.join(prodRuntime, 'example', 'soundscape.wav');
    if (existsSync(prodPy) && existsSync(prodScript)) {
      return {
        pythonExe: prodPy,
        serverScript: prodScript,
        exampleWav: prodExample,
      };
    }
  }

  // 2. Local dev / test staged portable runtime under .nimi/local/birdnet-runtime
  const devRuntime = path.join(appRoot, '.nimi', 'local', 'birdnet-runtime');
  const devPy = path.join(devRuntime, 'python', pyRel);
  const devScript = path.join(appRoot, 'src-electron', 'birdnet-server.py');
  const devExample = existsSync(path.join(devRuntime, 'example', 'soundscape.wav'))
    ? path.join(devRuntime, 'example', 'soundscape.wav')
    : path.join(appRoot, 'birdnet_analyzer', 'example', 'soundscape.wav');

  return {
    pythonExe: devPy,
    serverScript: devScript,
    exampleWav: devExample,
  };
}

export class BirdNetPythonBackend {
  private readonly paths: BirdNetBackendPaths;
  private readonly modelDir: string;
  private readonly token: string;
  private child: ChildProcess | null = null;
  private readyInfo: BirdNetBackendReadyInfo | null = null;
  private startPromise: Promise<BirdNetBackendReadyInfo> | null = null;

  constructor(appRoot: string, userDataDir: string, resourcesPath?: string) {
    this.paths = resolveBirdNetBackendPaths(appRoot, resourcesPath);
    this.modelDir = path.join(userDataDir, 'birdnet-models');
    this.token = crypto.randomBytes(24).toString('hex');
  }

  public getModelDir(): string {
    return this.modelDir;
  }

  public async waitForReady(): Promise<BirdNetBackendReadyInfo> {
    if (this.readyInfo) return this.readyInfo;
    if (!this.startPromise) {
      this.startPromise = this.spawnServer();
    }
    return this.startPromise;
  }

  private async spawnServer(): Promise<BirdNetBackendReadyInfo> {
    if (!existsSync(this.paths.pythonExe)) {
      throw new Error(
        `Portable BirdNET Python runtime not found at ${this.paths.pythonExe}. Run pnpm run build:birdnet-runtime first.`,
      );
    }
    if (!existsSync(this.paths.serverScript)) {
      throw new Error(`BirdNET Python sidecar script not found at ${this.paths.serverScript}.`);
    }

    mkdirSync(this.modelDir, { recursive: true });

    const env: NodeJS.ProcessEnv = {
      PYTHONNOUSERSITE: '1',
      PYTHONUTF8: '1',
      BIRDNET_APP_DATA: this.modelDir,
      APPDATA: this.modelDir,
      LOCALAPPDATA: this.modelDir,
      XDG_DATA_HOME: this.modelDir,
      ...(process.platform === 'win32'
        ? {
            SYSTEMROOT: process.env.SYSTEMROOT,
            TEMP: process.env.TEMP,
            TMP: process.env.TMP,
          }
        : {
            HOME: process.env.HOME,
            TMPDIR: process.env.TMPDIR,
          }),
    };

    const child = spawn(
      this.paths.pythonExe,
      [
        '-I',
        '-B',
        '-X',
        'utf8',
        '-u',
        this.paths.serverScript,
        '--host',
        '127.0.0.1',
        '--port',
        '0',
        '--token',
        this.token,
        '--model-dir',
        this.modelDir,
        '--example-wav',
        this.paths.exampleWav,
      ],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
        windowsHide: true,
      },
    );
    this.child = child;

    return new Promise<BirdNetBackendReadyInfo>((resolve, reject) => {
      let stdoutBuf = '';
      let stderrBuf = '';
      let settled = false;

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          void this.stop();
          reject(
            new Error(
              `BirdNET Python sidecar timed out during startup.\nSTDERR: ${stderrBuf}`,
            ),
          );
        }
      }, 30_000);

      child.stderr?.on('data', (chunk: Buffer) => {
        stderrBuf += chunk.toString('utf8');
      });

      child.stdout?.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString('utf8');
        const newlineIdx = stdoutBuf.indexOf('\n');
        if (newlineIdx === -1 || settled) return;
        const firstLine = stdoutBuf.slice(0, newlineIdx).trim();
        try {
          const parsed = JSON.parse(firstLine) as { ready?: boolean; host?: string; port?: number };
          if (parsed.ready && typeof parsed.port === 'number' && parsed.port > 0) {
            settled = true;
            clearTimeout(timeout);
            const host = parsed.host || '127.0.0.1';
            const info: BirdNetBackendReadyInfo = {
              host,
              port: parsed.port,
              origin: `http://${host}:${parsed.port}`,
              token: this.token,
              modelDir: this.modelDir,
            };
            this.readyInfo = info;
            resolve(info);
          }
        } catch {
          // Wait for JSON line
        }
      });

      child.once('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(err);
        }
      });

      child.once('exit', (code, signal) => {
        this.child = null;
        this.readyInfo = null;
        this.startPromise = null;
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(
            new Error(
              `BirdNET Python sidecar exited early (code=${String(code)}, signal=${String(signal)}).\nSTDERR: ${stderrBuf}`,
            ),
          );
        }
      });
    });
  }

  public async requestJson<T = unknown>(
    apiPath: string,
    options: { readonly method?: 'GET' | 'POST'; readonly body?: unknown } = {},
  ): Promise<{ readonly status: number; readonly data: T }> {
    const info = await this.waitForReady();
    const res = await fetch(`${info.origin}${apiPath}`, {
      method: options.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${info.token}`,
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
    const data = (await res.json()) as T;
    return { status: res.status, data };
  }

  public async requestBinary(apiPath: string): Promise<Response> {
    const info = await this.waitForReady();
    return fetch(`${info.origin}${apiPath}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${info.token}`,
      },
    });
  }

  public async stop(): Promise<void> {
    const info = this.readyInfo;
    const child = this.child;
    this.readyInfo = null;
    this.startPromise = null;
    this.child = null;

    if (info) {
      try {
        await fetch(`${info.origin}/shutdown`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${info.token}` },
          signal: AbortSignal.timeout(2000),
        });
      } catch {
        // Fallback to process kill below
      }
    }

    if (child && !child.killed && child.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
          resolve();
        }, 2500);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        try {
          child.kill('SIGTERM');
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }
  }
}
