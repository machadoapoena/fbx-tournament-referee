import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import type { BoardAlertRecord } from '../types/chessArbiter';

export const BOARD_ALERT_PRESETS = [
  'Coletar resultado da mesa',
  'Verificar se a partida já terminou',
  'Urgente — fechamento da rodada',
  'Conferir súmula / resultado na mesa',
] as const;

export const DEFAULT_BOARD_ALERT_MESSAGE = BOARD_ALERT_PRESETS[0];

export function isAlertForArbiter(alert: BoardAlertRecord, uid: string): boolean {
  if (!uid) return false;
  if (alert.status === 'RESOLVIDO') return false;
  if (alert.targetScope === 'ALL') return true;
  if (Array.isArray(alert.targetUids) && alert.targetUids.includes(uid)) return true;
  if (alert.acknowledgedBy === uid) return true;
  return false;
}

export function getAlertTimestampMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'object' && value !== null && 'toMillis' in value) {
    const fn = (value as { toMillis?: () => number }).toMillis;
    if (typeof fn === 'function') {
      try {
        return fn.call(value);
      } catch {
        return 0;
      }
    }
  }
  if (typeof value === 'object' && value !== null && 'seconds' in value) {
    const seconds = (value as { seconds?: number }).seconds;
    if (typeof seconds === 'number') return seconds * 1000;
  }
  if (value instanceof Date) return value.getTime();
  return 0;
}

export function formatAlertRelativeTime(value: unknown): string {
  const ms = getAlertTimestampMs(value);
  if (!ms) return 'agora';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 45) return 'agora';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `há ${diffMin} min`;
  const diffHr = Math.floor(diffMin / 60);
  return `há ${diffHr} h`;
}

export function vibrateAlert(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([140, 80, 140]);
    }
  } catch {
    // Ignore unsupported or blocked vibration
  }
}

export function playAlertChime(): void {
  try {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.14, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.02);
    };

    playTone(880, now, 0.16);
    playTone(1174.66, now + 0.14, 0.22);

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 650);
  } catch {
    // Ignore autoplay restrictions
  }
}

export function isBrowserNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isBrowserNotificationSupported()) return 'unsupported';
  return window.Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (!isBrowserNotificationSupported()) return 'unsupported';
  try {
    return await window.Notification.requestPermission();
  } catch {
    return window.Notification.permission;
  }
}

export function showBrowserBoardNotification(
  alert: BoardAlertRecord,
  tournamentName?: string,
  onClickFocus?: () => void,
): void {
  if (!isBrowserNotificationSupported()) return;
  if (window.Notification.permission !== 'granted') return;

  try {
    const boardLabel = String(alert.boardNumber).padStart(2, '0');
    const title = `Mesa ${boardLabel} (Rodada ${alert.roundNumber}) — Coletar resultado`;
    const bodyParts = [
      `${alert.whitePlayerName} × ${alert.blackPlayerName}`,
      alert.message,
      tournamentName ? tournamentName : '',
    ].filter(Boolean);

    const notification = new window.Notification(title, {
      body: bodyParts.join('\n'),
      tag: `board-alert-${alert.tournamentId}-${alert.matchId}`,
      renotify: true,
    } as NotificationOptions);

    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore
      }
      onClickFocus?.();
      notification.close();
    };
  } catch {
    // Ignore browser-specific Notification construction failures (e.g. mobile Safari)
  }
}

export async function resolveBoardAlert(
  tournamentId: string,
  alertId: string,
  actorUid: string,
  actorName: string,
): Promise<void> {
  const safeName = (actorName || 'Árbitro').trim().slice(0, 120);
  await updateDoc(doc(db, 'tournaments', tournamentId, 'board_alerts', alertId), {
    status: 'RESOLVIDO',
    resolvedBy: actorUid,
    resolvedByName: safeName,
    resolvedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}
