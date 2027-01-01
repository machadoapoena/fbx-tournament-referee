import { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowRight,
  Bell,
  BellRing,
  CheckCircle2,
  Loader2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  formatAlertRelativeTime,
  getAlertTimestampMs,
  getBrowserNotificationPermission,
  isAlertForArbiter,
  playAlertChime,
  requestBrowserNotificationPermission,
  showBrowserBoardNotification,
  unlockAlertAudio,
  vibrateAlert,
} from '../lib/boardAlerts';
import { db } from '../lib/firebase';
import type { BoardAlertRecord } from '../types/chessArbiter';

interface BoardAlertsBannerProps {
  tournamentId: string;
  tournamentName?: string;
  onFocusBoard: (alert: BoardAlertRecord) => void;
  onAlertsChange?: (alerts: BoardAlertRecord[]) => void;
}

export const ALERT_SOUND_PREF_KEY = 'chess-arbiter:alert-sound';
export const ALERT_SOUND_EVENT = 'chess-arbiter:alert-sound-changed';

export function BoardAlertsBanner({
  tournamentId,
  tournamentName,
  onFocusBoard,
  onAlertsChange,
}: BoardAlertsBannerProps) {
  const { user, profile, authReady } = useAuth();
  const [alerts, setAlerts] = useState<BoardAlertRecord[]>([]);
  const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null);
  const [floatingAlert, setFloatingAlert] = useState<BoardAlertRecord | null>(null);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(ALERT_SOUND_PREF_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(
    () => getBrowserNotificationPermission(),
  );

  const onFocusBoardRef = useRef(onFocusBoard);
  onFocusBoardRef.current = onFocusBoard;
  const onAlertsChangeRef = useRef(onAlertsChange);
  onAlertsChangeRef.current = onAlertsChange;
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const tournamentNameRef = useRef(tournamentName);
  tournamentNameRef.current = tournamentName;

  const initializedRef = useRef(false);
  const seenKeysRef = useRef<Set<string>>(new Set());
  const floatingTimerRef = useRef<number | null>(null);

  // Unlock Web Audio on first user interaction so mobile chimes work during async snapshots
  useEffect(() => {
    const handleFirstGesture = () => {
      unlockAlertAudio();
    };
    window.addEventListener('pointerdown', handleFirstGesture, { passive: true, once: true });
    window.addEventListener('touchstart', handleFirstGesture, { passive: true, once: true });
    window.addEventListener('keydown', handleFirstGesture, { passive: true, once: true });
    return () => {
      window.removeEventListener('pointerdown', handleFirstGesture);
      window.removeEventListener('touchstart', handleFirstGesture);
      window.removeEventListener('keydown', handleFirstGesture);
    };
  }, []);

  // Sync sound preference across components
  useEffect(() => {
    const handleSync = () => {
      try {
        setSoundEnabled(localStorage.getItem(ALERT_SOUND_PREF_KEY) === 'true');
      } catch {
        // Ignore
      }
      setNotifPermission(getBrowserNotificationPermission());
    };
    window.addEventListener(ALERT_SOUND_EVENT, handleSync);
    return () => window.removeEventListener(ALERT_SOUND_EVENT, handleSync);
  }, []);

  useEffect(() => {
    return () => {
      if (floatingTimerRef.current !== null) {
        window.clearTimeout(floatingTimerRef.current);
      }
    };
  }, []);

  const toggleSound = () => {
    unlockAlertAudio();
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(ALERT_SOUND_PREF_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      window.dispatchEvent(new Event(ALERT_SOUND_EVENT));
      if (next) {
        playAlertChime();
      }
      return next;
    });
  };

  const handleEnableBrowserNotifications = async () => {
    unlockAlertAudio();
    vibrateAlert();
    const result = await requestBrowserNotificationPermission();
    setNotifPermission(result);
    window.dispatchEvent(new Event(ALERT_SOUND_EVENT));
  };

  useEffect(() => {
    initializedRef.current = false;
    seenKeysRef.current = new Set();

    if (!authReady || !user || !user.emailVerified || !profile?.active || !tournamentId) {
      setAlerts([]);
      onAlertsChangeRef.current?.([]);
      return;
    }

    const alertsQuery = query(
      collection(db, 'tournaments', tournamentId, 'board_alerts'),
      where('status', 'in', ['ABERTO', 'ATENDENDO']),
      limit(50),
    );

    const unsubscribe = onSnapshot(
      alertsQuery,
      (snap) => {
        const allActive = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<BoardAlertRecord, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => getAlertTimestampMs(b.createdAt) - getAlertTimestampMs(a.createdAt));

        setAlerts(allActive);
        onAlertsChangeRef.current?.(allActive);

        const isAux = profile.role === 'ARBITRO_AUXILIAR';
        const mine = allActive.filter((a) =>
          isAux
            ? isAlertForArbiter(a, user.uid)
            : a.targetScope === 'SPECIFIC' &&
              Array.isArray(a.targetUids) &&
              a.targetUids.includes(user.uid) &&
              a.createdBy !== user.uid,
        );

        const getKey = (a: BoardAlertRecord) =>
          `${a.id}:${getAlertTimestampMs(a.createdAt) || getAlertTimestampMs(a.updatedAt) || '0'}`;

        const currentKeys = new Set(mine.map(getKey));

        if (!initializedRef.current) {
          initializedRef.current = true;
          seenKeysRef.current = currentKeys;
          return;
        }

        const freshAlerts = mine.filter((a) => {
          if (a.status !== 'ABERTO') return false;
          return !seenKeysRef.current.has(getKey(a));
        });

        seenKeysRef.current = currentKeys;

        if (freshAlerts.length > 0) {
          vibrateAlert();
          if (soundEnabledRef.current) {
            playAlertChime();
          }

          const newest = freshAlerts[0];
          setFloatingAlert(newest);
          if (floatingTimerRef.current !== null) {
            window.clearTimeout(floatingTimerRef.current);
          }
          floatingTimerRef.current = window.setTimeout(() => {
            setFloatingAlert(null);
          }, 9000);

          for (const fresh of freshAlerts.slice(0, 3)) {
            void showBrowserBoardNotification(fresh, tournamentNameRef.current, () => {
              onFocusBoardRef.current(fresh);
            });
          }
        }
      },
      () => {
        // Keep current UI state on transient listener issues
      },
    );

    return unsubscribe;
  }, [authReady, user, profile?.active, profile?.role, tournamentId]);

  const relevantAlerts = useMemo(() => {
    if (!user || !profile) return [];
    const isAux = profile.role === 'ARBITRO_AUXILIAR';
    return alerts.filter((a) =>
      isAux
        ? isAlertForArbiter(a, user.uid)
        : a.targetScope === 'SPECIFIC' &&
          Array.isArray(a.targetUids) &&
          a.targetUids.includes(user.uid) &&
          a.createdBy !== user.uid,
    );
  }, [alerts, user, profile]);

  // Dismiss floating toast if its alert was resolved or acknowledged
  useEffect(() => {
    if (!floatingAlert) return;
    const stillOpen = relevantAlerts.some(
      (a) => a.id === floatingAlert.id && a.status === 'ABERTO',
    );
    if (!stillOpen) {
      setFloatingAlert(null);
    }
  }, [floatingAlert, relevantAlerts]);

  if (!user || !profile || relevantAlerts.length === 0) {
    return null;
  }

  const handleAttendAndOpen = async (alert: BoardAlertRecord) => {
    unlockAlertAudio();
    setFloatingAlert(null);
    if (alert.status === 'ABERTO') {
      setAcknowledgingId(alert.id);
      const actorName = (profile.displayName || user.email || 'Árbitro').trim().slice(0, 120);
      try {
        await updateDoc(doc(db, 'tournaments', alert.tournamentId, 'board_alerts', alert.id), {
          status: 'ATENDENDO',
          acknowledgedBy: user.uid,
          acknowledgedByName: actorName,
          acknowledgedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Proceed to focus board even if another arbiter acknowledged simultaneously
      } finally {
        setAcknowledgingId(null);
      }
    }
    onFocusBoard(alert);
  };

  const openCount = relevantAlerts.filter((a) => a.status === 'ABERTO').length;

  return (
    <>
      {/* Fixed Floating Toast on Fresh Incoming Call (visible even when scrolled down) */}
      {floatingAlert && (
        <div
          role="alert"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-1.5rem)] max-w-md bg-amber-600 text-white rounded-xl shadow-2xl border border-amber-400/60 p-3.5 flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white/15 shrink-0 mt-0.5">
              <BellRing className="w-4 h-4 animate-bounce" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wide">
                Mesa {String(floatingAlert.boardNumber).padStart(2, '0')} · Rodada{' '}
                {floatingAlert.roundNumber}
              </p>
              <p className="text-sm font-semibold truncate">
                {floatingAlert.whitePlayerName} × {floatingAlert.blackPlayerName}
              </p>
              <p className="text-xs text-amber-100 mt-0.5">{floatingAlert.message}</p>
              <button
                type="button"
                onClick={() => void handleAttendAndOpen(floatingAlert)}
                className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-amber-900 text-xs font-bold hover:bg-amber-50 cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                Atender agora
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setFloatingAlert(null)}
            aria-label="Fechar aviso flutuante"
            className="p-1 text-white/80 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Persistent Top Banner for All Active Calls */}
      <div className="mb-5 max-w-5xl mx-auto">
        <div className="bg-amber-50/95 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-800 rounded-xl overflow-hidden shadow-sm">
          {/* Header Bar */}
          <div className="px-4 py-2.5 bg-amber-100/80 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-950 dark:text-amber-100">
              <BellRing className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
              <span>
                {openCount > 0
                  ? openCount === 1
                    ? '1 chamado de coleta da Mesa Principal'
                    : `${openCount} chamados de coleta da Mesa Principal`
                  : 'Chamados de coleta em atendimento'}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {notifPermission === 'default' && (
                <button
                  type="button"
                  onClick={() => void handleEnableBrowserNotifications()}
                  title="Ativar notificações nativas e vibração do aparelho"
                  className="min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-white/85 dark:bg-slate-900/75 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800 hover:bg-white dark:hover:bg-slate-900 cursor-pointer"
                >
                  <Bell className="w-3 h-3 shrink-0" />
                  Ativar avisos
                </button>
              )}
              <button
                type="button"
                onClick={toggleSound}
                title={
                  soundEnabled
                    ? 'Som de alerta ligado (clique para silenciar)'
                    : 'Modo silencioso no salão (clique para ligar som)'
                }
                aria-pressed={soundEnabled}
                className="min-h-[30px] inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md bg-white/75 dark:bg-slate-900/60 text-amber-900 dark:text-amber-200 border border-amber-300/80 dark:border-amber-800 hover:bg-white dark:hover:bg-slate-900 cursor-pointer"
              >
                {soundEnabled ? (
                  <>
                    <Volume2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Som</span>
                  </>
                ) : (
                  <>
                    <VolumeX className="w-3.5 h-3.5 shrink-0" />
                    <span>Silencioso</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Alert Items */}
          <div className="divide-y divide-amber-200/80 dark:divide-amber-900/70">
            {relevantAlerts.map((alert) => {
              const boardLabel = String(alert.boardNumber).padStart(2, '0');
              const isAttending = alert.status === 'ATENDENDO';
              const isMine = isAttending && alert.acknowledgedBy === user.uid;
              const busy = acknowledgingId === alert.id;

              return (
                <div
                  key={alert.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-amber-600 text-white tabular-nums">
                        MESA {boardLabel}
                      </span>
                      <span className="text-[11px] font-mono text-amber-900/80 dark:text-amber-200/80">
                        Rodada {alert.roundNumber}
                      </span>
                      <span className="text-[11px] text-amber-800/75 dark:text-amber-300/75">
                        · {formatAlertRelativeTime(alert.createdAt)} · por {alert.createdByName}
                      </span>
                      {isAttending && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-100 dark:bg-sky-950/70 text-sky-900 dark:text-sky-200 border border-sky-300 dark:border-sky-800">
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                          {isMine
                            ? 'Você está atendendo'
                            : `${alert.acknowledgedByName || 'Outro árbitro'} atendendo`}
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {alert.whitePlayerName} × {alert.blackPlayerName}
                    </p>
                    <p className="text-xs text-amber-950/90 dark:text-amber-100/90">
                      {alert.message}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAttendAndOpen(alert)}
                    className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg shrink-0 transition-colors cursor-pointer disabled:opacity-60 ${
                      isAttending
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-amber-300 dark:border-amber-700 hover:bg-amber-100/60 dark:hover:bg-slate-800'
                        : 'bg-amber-600 hover:bg-amber-700 text-white'
                    }`}
                  >
                    {busy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ArrowRight className="w-3.5 h-3.5" />
                    )}
                    {isAttending ? 'Ir para mesa' : 'Atender e ir para mesa'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}
