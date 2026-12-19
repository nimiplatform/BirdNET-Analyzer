import {
  getNimiShell,
  isNimiConnectionRequiredResult,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  requireNimiRuntime,
  waitForNimiShell,
  type NimiRequireRuntimeBlockedResult,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
  type NimiShellElement,
} from '@nimiplatform/app-shell';

export { isNimiConnectionRequiredResult, NIMI_CONNECTION_REQUIRED_REASON_CODE };
export type {
  NimiRequireRuntimeBlockedResult,
  NimiRequireRuntimeOptions,
  NimiRequireRuntimeResult,
};

export type RequireRuntimeFn = (
  options?: NimiRequireRuntimeOptions,
) => Promise<NimiRequireRuntimeResult>;

let customRequireRuntime: RequireRuntimeFn | null = null;
const activeCancelHandlers = new Set<() => void>();

export function setRequireRuntimeOverride(fn: RequireRuntimeFn | null): void {
  customRequireRuntime = fn;
}

/**
 * On-demand runtime guard. Deliberately omits `action` so `<nimi-shell>`
 * handles contextual connection/slot readiness cleanly.
 */
export async function guardNimiRuntime(options: {
  readonly feature: string;
  readonly slotId?: string;
  readonly silent?: boolean;
  readonly signal?: AbortSignal;
}): Promise<NimiRequireRuntimeResult> {
  const fn = customRequireRuntime ?? requireNimiRuntime;
  return fn({
    feature: options.feature,
    ...(options.slotId ? { slotId: options.slotId } : {}),
    ...(options.silent !== undefined ? { silent: options.silent } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

export function registerActiveNimiOperation(cancel: () => void): () => void {
  activeCancelHandlers.add(cancel);
  return () => {
    activeCancelHandlers.delete(cancel);
  };
}

export function abortAllActiveNimiOperations(): number {
  const handlers = [...activeCancelHandlers];
  activeCancelHandlers.clear();
  for (const cancel of handlers) {
    try {
      cancel();
    } catch {
      // Best-effort abort on disconnect or unmount.
    }
  }
  return handlers.length;
}

export function getActiveNimiOperationCount(): number {
  return activeCancelHandlers.size;
}

export interface PassiveLifecycleObserverOptions {
  readonly onTransientDisconnect?: () => void;
  readonly onRevokedOrDisconnected?: () => void;
  readonly resolveShell?: () => Promise<NimiShellElement | null>;
}

/**
 * Passively attaches lifecycle listeners to the sibling `<nimi-shell>`.
 * Never calls `requireNimiRuntime()` on startup and NEVER clears local
 * sightings, audio buffers, spectrogram settings, or notes on
 * `nimi:scope-change({ scope: null, retained: true })`.
 */
export function startPassiveNimiLifecycleObserver(
  options: PassiveLifecycleObserverOptions = {},
): () => void {
  let disposed = false;
  let attachedShell: NimiShellElement | null = null;

  const handleScopeChange = (event: Event) => {
    const detail = (
      event as CustomEvent<{
        scope?: unknown;
        retained?: boolean;
        reason?: string;
      }>
    ).detail;
    const nextScope = detail ? (detail.scope ?? null) : (attachedShell?.scope ?? null);
    if (!nextScope) {
      abortAllActiveNimiOperations();
      if (
        detail?.retained === false &&
        (detail?.reason === 'revoked' || detail?.reason === 'signed-out')
      ) {
        options.onRevokedOrDisconnected?.();
      } else {
        options.onTransientDisconnect?.();
      }
    }
  };

  const handleDisconnected = () => {
    abortAllActiveNimiOperations();
    options.onRevokedOrDisconnected?.();
  };

  const handleRevoked = () => {
    abortAllActiveNimiOperations();
    options.onRevokedOrDisconnected?.();
  };

  const attach = (shell: NimiShellElement) => {
    if (disposed || attachedShell === shell) return;
    attachedShell = shell;
    shell.addEventListener('nimi:scope-change', handleScopeChange);
    shell.addEventListener('nimi:disconnected', handleDisconnected);
    shell.addEventListener('nimi:revoked', handleRevoked);
  };

  const immediate = getNimiShell();
  if (immediate) {
    attach(immediate);
  } else if (typeof document !== 'undefined') {
    const resolver =
      options.resolveShell ??
      (() => waitForNimiShell({ timeoutMs: 5000 }).catch(() => null));
    void resolver().then((shell) => {
      if (!disposed && shell) {
        attach(shell);
      }
    });
  }

  return () => {
    disposed = true;
    if (attachedShell) {
      attachedShell.removeEventListener('nimi:scope-change', handleScopeChange);
      attachedShell.removeEventListener('nimi:disconnected', handleDisconnected);
      attachedShell.removeEventListener('nimi:revoked', handleRevoked);
      attachedShell = null;
    }
  };
}
