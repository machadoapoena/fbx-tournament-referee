import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const RECOVERY_GUARD_KEY = 'chess-arbiter:cache-recovery-ts';
const RECOVERY_COOLDOWN_MS = 25_000;

declare global {
  interface Window {
    __CHESS_ARBITER_BOOTED__?: boolean;
    __CHESS_ARBITER_BOOT_TIMER__?: number;
  }
}

export function markAppBooted() {
  if (typeof window === 'undefined') return;
  window.__CHESS_ARBITER_BOOTED__ = true;
  if (typeof window.__CHESS_ARBITER_BOOT_TIMER__ === 'number') {
    window.clearTimeout(window.__CHESS_ARBITER_BOOT_TIMER__);
    window.__CHESS_ARBITER_BOOT_TIMER__ = undefined;
  }
}

export function isChunkLoadError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === 'string'
        ? error
        : '';
  if (!message) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes('chunkloaderror') ||
    lower.includes('loading chunk') ||
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('importing a module script failed') ||
    lower.includes('error loading dynamically imported module') ||
    lower.includes('unable to preload css') ||
    lower.includes('mime type')
  );
}

function canAttemptAutoRecovery(): boolean {
  try {
    const raw = window.sessionStorage.getItem(RECOVERY_GUARD_KEY);
    if (!raw) return true;
    const lastTs = Number(raw);
    if (!Number.isFinite(lastTs)) return true;
    return Date.now() - lastTs > RECOVERY_COOLDOWN_MS;
  } catch {
    return true;
  }
}

function recordRecoveryAttempt() {
  try {
    window.sessionStorage.setItem(RECOVERY_GUARD_KEY, String(Date.now()));
  } catch {
    // Ignore storage errors in restricted WebViews
  }
}

export async function clearPwaCachesAndRegistrations(): Promise<void> {
  if (typeof window === 'undefined') return;

  try {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((reg) => reg.unregister().catch(() => false)));
    }
  } catch {
    // Ignore SW unregister errors
  }

  try {
    if ('caches' in window) {
      const cacheKeys = await window.caches.keys();
      await Promise.all(cacheKeys.map((key) => window.caches.delete(key).catch(() => false)));
    }
  } catch {
    // Ignore CacheStorage errors
  }
}

let recoveryInFlight: Promise<boolean> | null = null;

export async function recoverFromStaleCache(
  _reason: string,
  force = false,
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (!force && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  if (!force && !canAttemptAutoRecovery()) {
    return false;
  }
  if (recoveryInFlight) return recoveryInFlight;

  recoveryInFlight = (async () => {
    recordRecoveryAttempt();
    await clearPwaCachesAndRegistrations();
    window.location.reload();
    return true;
  })();

  return recoveryInFlight;
}

export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await importer();
    } catch (error) {
      if (isChunkLoadError(error)) {
        const reloaded = await recoverFromStaleCache('lazy-import');
        if (reloaded) {
          // Keep promise pending briefly while the page reloads cleanly
          return await new Promise<{ default: T }>(() => {});
        }
      }
      throw error;
    }
  });
}
