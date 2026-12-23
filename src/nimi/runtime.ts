import {
  getNimiShell,
  isNimiConnectionRequiredResult,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  requireNimiRuntime,
  waitForNimiShell,
  type NimiAppScope,
  type NimiAppSessionSnapshot,
  type NimiRequireRuntimeBlockedResult,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
  type NimiScopeChangeReason,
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

export type AccountClearedReason = 'revoked' | 'signed-out' | 'session-changed';

let customRequireRuntime: RequireRuntimeFn | null = null;
const activeCancelHandlers = new Set<() => void>();

let accountEpoch = 0;
let activeViewKey: string | null = null;

export function getNimiAccountEpoch(): number {
  return accountEpoch;
}

export function getNimiActiveViewKey(): string | null {
  return activeViewKey;
}

export function resetNimiLifecycleStateForTests(): void {
  accountEpoch = 0;
  activeViewKey = null;
  activeCancelHandlers.clear();
  customRequireRuntime = null;
}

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
      // Best-effort abort on disconnect, revocation, or unmount.
    }
  }
  return handlers.length;
}

export function getActiveNimiOperationCount(): number {
  return activeCancelHandlers.size;
}

export interface PassiveLifecycleObserverOptions {
  readonly onTransientDisconnect?: () => void;
  readonly onAccountCleared?: (reason: AccountClearedReason, epoch: number) => void;
  readonly resolveShell?: () => Promise<NimiShellElement | null>;
}

/**
 * Hard-cut App Shell 0.28.0 passive lifecycle observer.
 *
 * Uses `snapshot.revoked` and `snapshot.view?.viewKey` as the sole authority contract.
 * Never treats `snapshot.view === null` alone as revocation and NEVER deletes local
 * recordings, BirdNET detections, sightings, or field notes on disconnect or sign-out.
 */
export function startPassiveNimiLifecycleObserver(
  options: PassiveLifecycleObserverOptions = {},
): () => void {
  let disposed = false;
  let attachedShell: NimiShellElement | null = null;
  let lastNotifiedRevoked = false;

  const advanceEpoch = (reason: AccountClearedReason, nextViewKey: string | null) => {
    accountEpoch += 1;
    activeViewKey = nextViewKey;
    abortAllActiveNimiOperations();
    options.onAccountCleared?.(reason, accountEpoch);
  };

  const applySnapshot = (snapshot: NimiAppSessionSnapshot | null | undefined) => {
    if (!snapshot) return;

    const nextViewKey = snapshot.view?.viewKey ?? null;

    if (snapshot.revoked) {
      if (!lastNotifiedRevoked || activeViewKey !== null) {
        lastNotifiedRevoked = true;
        advanceEpoch('revoked', null);
      } else {
        abortAllActiveNimiOperations();
      }
      return;
    }
    lastNotifiedRevoked = false;

    if (snapshot.identity.status === 'signed-out') {
      if (activeViewKey !== null) {
        advanceEpoch('signed-out', null);
      } else {
        abortAllActiveNimiOperations();
      }
      return;
    }

    if (nextViewKey !== null && activeViewKey !== null && nextViewKey !== activeViewKey) {
      advanceEpoch('session-changed', nextViewKey);
      return;
    }

    if (nextViewKey !== null) {
      activeViewKey = nextViewKey;
    }
  };

  const handleStateChange = (event: Event) => {
    const detail = (event as CustomEvent<{ readonly snapshot?: NimiAppSessionSnapshot }>).detail;
    applySnapshot(detail?.snapshot ?? attachedShell?.snapshot);
  };

  const handleScopeChange = (event: Event) => {
    const detail = (
      event as CustomEvent<{
        readonly scope?: NimiAppScope | null;
        readonly viewKey?: string | null;
        readonly retained?: boolean;
        readonly reason?: NimiScopeChangeReason;
      }>
    ).detail;

    const snapshot = attachedShell?.snapshot;
    if (snapshot) {
      applySnapshot(snapshot);
    }

    const nextScope = detail ? (detail.scope ?? null) : (attachedShell?.scope ?? null);
    const nextViewKey = detail?.viewKey ?? snapshot?.view?.viewKey ?? null;

    if (nextViewKey !== null && activeViewKey !== null && nextViewKey !== activeViewKey) {
      advanceEpoch('session-changed', nextViewKey);
      return;
    }
    if (nextViewKey !== null && !snapshot?.revoked) {
      activeViewKey = nextViewKey;
    }

    if (!nextScope) {
      abortAllActiveNimiOperations();
      if (detail?.reason === 'revoked') {
        if (!lastNotifiedRevoked) {
          lastNotifiedRevoked = true;
          advanceEpoch('revoked', null);
        }
      } else if (detail?.reason === 'signed-out') {
        if (activeViewKey !== null) {
          advanceEpoch('signed-out', null);
        }
      } else if (detail?.reason === 'session-changed') {
        advanceEpoch('session-changed', nextViewKey);
      } else {
        options.onTransientDisconnect?.();
      }
    }
  };

  const handleDisconnected = (event: Event) => {
    const detail = (
      event as CustomEvent<{ readonly manual?: boolean; readonly retained?: boolean }>
    ).detail;
    abortAllActiveNimiOperations();
    if (detail?.retained !== false) {
      options.onTransientDisconnect?.();
    }
  };

  const handleRevoked = () => {
    if (!lastNotifiedRevoked || activeViewKey !== null) {
      lastNotifiedRevoked = true;
      advanceEpoch('revoked', null);
    } else {
      abortAllActiveNimiOperations();
    }
  };

  const attach = (shell: NimiShellElement) => {
    if (disposed || attachedShell === shell) return;
    attachedShell = shell;
    if (shell.snapshot) {
      applySnapshot(shell.snapshot);
    }
    shell.addEventListener('nimi:state-change', handleStateChange);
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
      attachedShell.removeEventListener('nimi:state-change', handleStateChange);
      attachedShell.removeEventListener('nimi:scope-change', handleScopeChange);
      attachedShell.removeEventListener('nimi:disconnected', handleDisconnected);
      attachedShell.removeEventListener('nimi:revoked', handleRevoked);
      attachedShell = null;
    }
  };
}
