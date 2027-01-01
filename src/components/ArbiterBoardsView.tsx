import { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  or,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  BellRing,
  CheckCircle2,
  CircleDashed,
  Clock,
  FileText,
  Lock,
  RotateCcw,
  Search,
  Send,
  Sun,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTournamentData } from '../context/TournamentDataContext';
import { useWakeLock } from '../hooks/useWakeLock';
import {
  formatMatchArbitersLabel,
  getMatchAssignedArbiters,
  isMatchAssignedToUid,
} from '../lib/arbiterAssignments';
import { db } from '../lib/firebase';
import { formatReadableError, handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import {
  getPlayerOutcomes,
  isNonPlayableMatch,
  type PlayerOutcome,
} from '../lib/matchOutcomes';
import {
  getBrowserNotificationPermission,
  isVibrationSupported,
  playAlertChime,
  requestBrowserNotificationPermission,
  resolveBoardAlert,
  unlockAlertAudio,
  vibrateAlert,
} from '../lib/boardAlerts';
import {
  MATCH_STATUS_LABELS,
  PRIMARY_RESULT_OPTIONS,
  SPECIAL_RESULT_OPTIONS,
  type BoardAlertRecord,
  type MatchRecord,
  type MatchStatus,
} from '../types/chessArbiter';
import { ALERT_SOUND_EVENT, ALERT_SOUND_PREF_KEY } from './BoardAlertsBanner';
import { ChessBoardIcon, ChessPawnIcon } from './ChessEmblem';
import { FederationBadge } from './FederationBadge';
import { PlayerOutcomeTag } from './PlayerOutcomeTag';

export { getPlayerOutcomes, isNonPlayableMatch, PlayerOutcomeTag, type PlayerOutcome };

function MatchStatusIcon({ status }: { status: MatchStatus }) {
  const label = MATCH_STATUS_LABELS[status];

  if (status === 'APROVADO') {
    return (
      <span
        title={label}
        aria-label={label}
        className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900"
      >
        <CheckCircle2 className="w-3.5 h-3.5" />
      </span>
    );
  }
  if (status === 'AGUARDANDO_CONFERENCIA') {
    return (
      <span
        title={label}
        aria-label={label}
        className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-900"
      >
        <Clock className="w-3.5 h-3.5" />
      </span>
    );
  }
  if (status === 'REJEITADO') {
    return (
      <span
        title={label}
        aria-label={label}
        className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900"
      >
        <AlertTriangle className="w-3.5 h-3.5" />
      </span>
    );
  }
  return (
    <span
      title={label}
      aria-label={label}
      className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
    >
      <CircleDashed className="w-3.5 h-3.5" />
    </span>
  );
}

interface ArbiterBoardsViewProps {
  activeTournamentId?: string;
  onSelectTournamentId?: (id: string) => void;
  onRejectedCountChange?: (count: number) => void;
  activeBoardAlerts?: BoardAlertRecord[];
  focusBoardRequest?: {
    tournamentId: string;
    roundNumber: number;
    matchId: string;
    token: number;
  } | null;
}

export function ArbiterBoardsView({
  activeTournamentId,
  onSelectTournamentId,
  onRejectedCountChange,
  activeBoardAlerts = [],
  focusBoardRequest = null,
}: ArbiterBoardsViewProps = {}) {
  const { user, profile, authReady } = useAuth();
  const isAuxiliary = profile?.role === 'ARBITRO_AUXILIAR';
  const hasGlobalBoardAccess = Boolean(isAuxiliary && profile?.canAccessAllBoards);
  const loadAllRoundBoards = !isAuxiliary || hasGlobalBoardAccess;

  const { tournaments, tournamentsError } = useTournamentData();
  const [selectedTournamentId, setSelectedTournamentId] = useState(activeTournamentId || '');
  const [selectedRound, setSelectedRound] = useState(1);
  const onRejectedCountChangeRef = useRef(onRejectedCountChange);
  onRejectedCountChangeRef.current = onRejectedCountChange;

  useEffect(() => {
    if (activeTournamentId && activeTournamentId !== selectedTournamentId) {
      setSelectedTournamentId(activeTournamentId);
    }
  }, [activeTournamentId, selectedTournamentId]);

  const handleTournamentChange = (id: string) => {
    setSelectedTournamentId(id);
    onSelectTournamentId?.(id);
  };

  const [allRoundMatches, setAllRoundMatches] = useState<MatchRecord[]>([]);
  const [assignedMatches, setAssignedMatches] = useState<MatchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [boardScope, setBoardScope] = useState<'ALL' | 'ASSIGNED'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDENTE' | 'ENVIADO' | 'REJEITADO'>('ALL');
  const [playerSearch, setPlayerSearch] = useState('');
  const [highlightedMatchId, setHighlightedMatchId] = useState<string | null>(null);
  const pendingScrollMatchIdRef = useRef<string | null>(null);

  const activeAlertsByMatchId = useMemo(() => {
    const map = new Map<string, BoardAlertRecord>();
    for (const alert of activeBoardAlerts) {
      if (alert.status !== 'RESOLVIDO') {
        map.set(alert.matchId, alert);
      }
    }
    return map;
  }, [activeBoardAlerts]);

  useEffect(() => {
    if (!focusBoardRequest) return;
    if (focusBoardRequest.tournamentId && focusBoardRequest.tournamentId !== selectedTournamentId) {
      setSelectedTournamentId(focusBoardRequest.tournamentId);
    }
    if (focusBoardRequest.roundNumber >= 1) {
      setSelectedRound(focusBoardRequest.roundNumber);
    }
    setStatusFilter('ALL');
    setPlayerSearch('');
    if (hasGlobalBoardAccess) {
      setBoardScope('ALL');
    }
    pendingScrollMatchIdRef.current = focusBoardRequest.matchId;
    setHighlightedMatchId(focusBoardRequest.matchId);
    const timer = window.setTimeout(() => {
      setHighlightedMatchId((curr) => (curr === focusBoardRequest.matchId ? null : curr));
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [focusBoardRequest, hasGlobalBoardAccess]);

  // Pending tap confirmation state: { matchId, result }
  const [pendingConfirm, setPendingConfirm] = useState<{
    matchId: string;
    result: string;
  } | null>(null);
  const [quickTapMode, setQuickTapMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('chess-arbiter:quick-tap-mode') !== 'false';
    } catch {
      return true;
    }
  });
  const [keepScreenAwake, setKeepScreenAwake] = useState<boolean>(() => {
    try {
      return localStorage.getItem('chess-arbiter:keep-screen-awake') === 'true';
    } catch {
      return false;
    }
  });
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(
    () => getBrowserNotificationPermission(),
  );
  const [alertSoundEnabled, setAlertSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(ALERT_SOUND_PREF_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const syncPrefs = () => {
      setNotifPermission(getBrowserNotificationPermission());
      try {
        setAlertSoundEnabled(localStorage.getItem(ALERT_SOUND_PREF_KEY) === 'true');
      } catch {
        // Ignore
      }
    };
    window.addEventListener(ALERT_SOUND_EVENT, syncPrefs);
    return () => window.removeEventListener(ALERT_SOUND_EVENT, syncPrefs);
  }, []);

  const handleConfigureAlerts = async () => {
    unlockAlertAudio();
    const vibrated = vibrateAlert();

    if (notifPermission === 'default') {
      const result = await requestBrowserNotificationPermission();
      setNotifPermission(result);
      window.dispatchEvent(new Event(ALERT_SOUND_EVENT));
      if (result === 'granted') {
        setFeedback({
          type: 'success',
          text: isVibrationSupported()
            ? 'Avisos ativados! Este aparelho vibrará e exibirá notificação quando a Mesa Principal chamar.'
            : 'Avisos ativados! Em iPhone/iOS a vibração pela web não é liberada pela Apple — se quiser aviso audível, ative também o som.',
        });
        return;
      }
    }

    // Toggle sound if notifications are already granted, denied, or unsupported
    const nextSound = !alertSoundEnabled;
    setAlertSoundEnabled(nextSound);
    try {
      localStorage.setItem(ALERT_SOUND_PREF_KEY, String(nextSound));
    } catch {
      // Ignore
    }
    window.dispatchEvent(new Event(ALERT_SOUND_EVENT));
    if (nextSound) {
      playAlertChime();
    }
    setFeedback({
      type: 'success',
      text: nextSound
        ? vibrated
          ? 'Alertas com som e vibração ativados.'
          : 'Som de alerta ativado para novos chamados da Mesa Principal.'
        : 'Som de alerta silenciado (os chamados continuam aparecendo na tela).',
    });
  };
  const { supported: wakeLockSupported, active: wakeLockActive } = useWakeLock(keepScreenAwake);
  const [expandedWoIds, setExpandedWoIds] = useState<Record<string, boolean>>({});
  const [undoToast, setUndoToast] = useState<{
    tournamentId: string;
    matchId: string;
    boardNumber: number;
    sentResult: string;
    previousResult: string;
    previousStatus: MatchStatus;
    previousRejectionReason: string;
    expiresAt: number;
  } | null>(null);
  const [undoSecondsLeft, setUndoSecondsLeft] = useState(5);
  const [undoing, setUndoing] = useState(false);
  const [submittingMatchId, setSubmittingMatchId] = useState<string | null>(null);
  const [editingIncidentMatchId, setEditingIncidentMatchId] = useState<string | null>(null);
  const [incidentDraft, setIncidentDraft] = useState('');
  const [savingIncidentId, setSavingIncidentId] = useState<string | null>(null);
  const [newlyChangedMap, setNewlyChangedMap] = useState<
    Record<string, 'REJEITADO' | 'APROVADO'>
  >({});
  const prevBoardStatusRef = useRef<Map<string, MatchStatus> | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const updateQuickTapMode = (enabled: boolean) => {
    setQuickTapMode(enabled);
    if (enabled) {
      setPendingConfirm(null);
    }
    try {
      localStorage.setItem('chess-arbiter:quick-tap-mode', String(enabled));
    } catch {
      // Ignore storage errors in restricted browsing contexts
    }
  };

  const toggleKeepScreenAwake = () => {
    setKeepScreenAwake((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('chess-arbiter:keep-screen-awake', String(next));
      } catch {
        // Ignore storage errors in restricted browsing contexts
      }
      return next;
    });
  };

  useEffect(() => {
    if (!undoToast || undoing) return;
    const tick = () => {
      const remainingMs = undoToast.expiresAt - Date.now();
      if (remainingMs <= 0) {
        setUndoToast(null);
        return;
      }
      setUndoSecondsLeft(Math.max(1, Math.ceil(remainingMs / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [undoToast, undoing]);

  const selectedTournament = useMemo(
    () => tournaments.find((t) => t.id === selectedTournamentId) || null,
    [tournaments, selectedTournamentId],
  );

  useEffect(() => {
    if (!authReady || !user) return;
    if (tournaments.length === 0) {
      if (selectedTournamentId) {
        setSelectedTournamentId('');
        onSelectTournamentId?.('');
      }
      return;
    }
    if (!selectedTournamentId || !tournaments.some((t) => t.id === selectedTournamentId)) {
      const activeOne = tournaments.find((t) => t.status === 'EM_ANDAMENTO') || tournaments[0];
      setSelectedTournamentId(activeOne.id);
      onSelectTournamentId?.(activeOne.id);
      setSelectedRound(1);
    }
  }, [authReady, user, tournaments, selectedTournamentId, onSelectTournamentId]);

  useEffect(() => {
    if (tournamentsError) {
      setFeedback({ type: 'error', text: tournamentsError });
    }
  }, [tournamentsError]);

  const userUid = user?.uid || '';
  const profileActive = Boolean(profile?.active);

  // Reset live status change highlights when switching tournament or round
  useEffect(() => {
    setNewlyChangedMap({});
    prevBoardStatusRef.current = null;
  }, [selectedTournamentId, selectedRound, loadAllRoundBoards]);

  // Mode A: Full round boards listener (Chief / Admin / Global-access auxiliary)
  useEffect(() => {
    if (!loadAllRoundBoards) return;
    if (!authReady || !userUid || !profileActive || !selectedTournamentId) {
      setAllRoundMatches([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const path = `tournaments/${selectedTournamentId}/matches`;
    const q = query(
      collection(db, 'tournaments', selectedTournamentId, 'matches'),
      where('roundNumber', '==', selectedRound),
      limit(300),
    );

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<MatchRecord, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => a.boardNumber - b.boardNumber);

        const rejectedCount = list.filter(
          (m) =>
            !isNonPlayableMatch(m) &&
            m.status === 'REJEITADO' &&
            (!hasGlobalBoardAccess ||
              isMatchAssignedToUid(m, userUid) ||
              m.submittedBy === userUid),
        ).length;
        onRejectedCountChangeRef.current?.(rejectedCount);

        setAllRoundMatches(list);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        try {
          handleFirestoreError(err, OperationType.LIST, path);
        } catch (wrapped) {
          setFeedback({
            type: 'error',
            text: formatReadableError(wrapped, 'Erro ao carregar suas mesas.'),
          });
        }
      },
    );

    return unsubscribe;
  }, [
    loadAllRoundBoards,
    authReady,
    userUid,
    profileActive,
    hasGlobalBoardAccess,
    selectedTournamentId,
    selectedRound,
  ]);

  // Mode B: Assigned-boards listener stays open across round switches (0 extra Firestore reads)
  useEffect(() => {
    if (loadAllRoundBoards) return;
    if (!authReady || !userUid || !profileActive || !selectedTournamentId) {
      setAssignedMatches([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const path = `tournaments/${selectedTournamentId}/matches`;
    const q = query(
      collection(db, 'tournaments', selectedTournamentId, 'matches'),
      or(
        where('assignedArbiterUids', 'array-contains', userUid),
        where('assignedArbiterUid', '==', userUid),
      ),
      limit(300),
    );

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const allDocs = snap.docs.map((d) => ({
          ...(d.data() as Omit<MatchRecord, 'id'>),
          id: d.id,
        }));
        const rejectedCount = allDocs.filter(
          (m) => !isNonPlayableMatch(m) && m.status === 'REJEITADO',
        ).length;
        onRejectedCountChangeRef.current?.(rejectedCount);

        setAssignedMatches(allDocs);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        try {
          handleFirestoreError(err, OperationType.LIST, path);
        } catch (wrapped) {
          setFeedback({
            type: 'error',
            text: formatReadableError(wrapped, 'Erro ao carregar suas mesas.'),
          });
        }
      },
    );

    return unsubscribe;
  }, [loadAllRoundBoards, authReady, userUid, profileActive, selectedTournamentId]);

  const matches = useMemo(() => {
    if (loadAllRoundBoards) return allRoundMatches;
    return assignedMatches
      .filter((m) => m.roundNumber === selectedRound)
      .sort((a, b) => a.boardNumber - b.boardNumber);
  }, [loadAllRoundBoards, allRoundMatches, assignedMatches, selectedRound]);

  // Track real-time approval/rejection transitions on currently displayed matches
  useEffect(() => {
    if (loading) return;
    const prevMap = prevBoardStatusRef.current;
    const nextMap = new Map<string, MatchStatus>();
    for (const m of matches) {
      nextMap.set(m.id, m.status);
    }

    if (prevMap !== null) {
      const updates: Record<string, 'REJEITADO' | 'APROVADO'> = {};
      const clearIds: string[] = [];

      for (const m of matches) {
        if (isNonPlayableMatch(m)) continue;
        const prevStatus = prevMap.get(m.id);
        if (prevStatus !== m.status) {
          if (m.status === 'REJEITADO') {
            updates[m.id] = 'REJEITADO';
          } else if (m.status === 'APROVADO') {
            updates[m.id] = 'APROVADO';
          } else if (m.status === 'AGUARDANDO_CONFERENCIA') {
            clearIds.push(m.id);
          }
        }
      }

      if (Object.keys(updates).length > 0 || clearIds.length > 0) {
        setNewlyChangedMap((curr) => {
          const next = { ...curr, ...updates };
          for (const id of clearIds) {
            delete next[id];
          }
          return next;
        });
      }
    }

    prevBoardStatusRef.current = nextMap;
  }, [matches, loading]);

  const roundOptions = useMemo(() => {
    if (!selectedTournament) return [];
    const count = Math.max(selectedTournament.roundsCount || 6, 1);
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [selectedTournament]);

  useEffect(() => {
    if (!selectedTournament) return;
    const maxRounds = Math.max(selectedTournament.roundsCount || 6, 1);
    if (selectedRound > maxRounds) {
      setSelectedRound(1);
    }
  }, [selectedTournament, selectedRound]);

  const scopedMatches = useMemo(() => {
    if (!hasGlobalBoardAccess || boardScope === 'ALL' || !user) return matches;
    return matches.filter((m) => isMatchAssignedToUid(m, user.uid));
  }, [matches, hasGlobalBoardAccess, boardScope, user]);

  // BYE and Not Paired matches do not count toward pending or approval totals
  const metrics = useMemo(() => {
    const countable = scopedMatches.filter((m) => !isNonPlayableMatch(m));
    const total = countable.length;
    const pending = countable.filter((m) => m.status === 'PENDENTE').length;
    const waiting = countable.filter((m) => m.status === 'AGUARDANDO_CONFERENCIA').length;
    const approved = countable.filter((m) => m.status === 'APROVADO').length;
    const rejected = countable.filter((m) => m.status === 'REJEITADO').length;
    return { total, pending, waiting, approved, rejected };
  }, [scopedMatches]);

  const visibleMatches = useMemo(() => {
    const q = playerSearch.trim().toLowerCase();
    return scopedMatches.filter((m) => {
      const nonPlayable = isNonPlayableMatch(m);
      if (statusFilter === 'PENDENTE' && (nonPlayable || m.status !== 'PENDENTE')) return false;
      if (
        statusFilter === 'ENVIADO' &&
        (nonPlayable || (m.status !== 'AGUARDANDO_CONFERENCIA' && m.status !== 'APROVADO'))
      ) {
        return false;
      }
      if (statusFilter === 'REJEITADO' && (nonPlayable || m.status !== 'REJEITADO')) return false;

      if (!q) return true;
      return (
        (m.whitePlayerName || '').toLowerCase().includes(q) ||
        (m.blackPlayerName || '').toLowerCase().includes(q) ||
        String(m.boardNumber).includes(q)
      );
    });
  }, [scopedMatches, statusFilter, playerSearch]);

  const handleConfirmSend = async (
    match: MatchRecord,
    result: string,
    options?: { fromQuickTap?: boolean },
  ) => {
    if (!user || !profile || !selectedTournamentId) return;

    if (isAuxiliary && match.status === 'APROVADO') {
      setFeedback({
        type: 'error',
        text: 'Este resultado já foi aprovado pelo Árbitro Principal e não pode mais ser alterado por você.',
      });
      setPendingConfirm(null);
      return;
    }

    const previousResult = match.submittedResult || '';
    const previousStatus = match.status;
    const previousRejectionReason = match.rejectionReason || '';

    setSubmittingMatchId(match.id);
    setFeedback(null);

    try {
      const batch = writeBatch(db);
      const matchRef = doc(db, 'tournaments', selectedTournamentId, 'matches', match.id);
      const historyRef = doc(
        collection(db, 'tournaments', selectedTournamentId, 'result_history'),
      );

      const actorName = (profile.displayName || user.email || 'Árbitro').trim().slice(0, 120);

      batch.update(matchRef, {
        submittedResult: result,
        submittedBy: user.uid,
        submittedByName: actorName,
        submittedAt: serverTimestamp(),
        status: 'AGUARDANDO_CONFERENCIA',
        rejectionReason: '',
        updatedAt: serverTimestamp(),
      });

      batch.set(historyRef, {
        tournamentId: selectedTournamentId,
        roundNumber: match.roundNumber,
        boardNumber: match.boardNumber,
        matchId: match.id,
        previousResult: previousResult || '—',
        newResult: result,
        previousStatus,
        newStatus: 'AGUARDANDO_CONFERENCIA',
        changedBy: user.uid,
        changedByName: actorName,
        changedByRole: profile.role,
        reason:
          previousStatus === 'REJEITADO'
            ? 'Correção enviada após solicitação do árbitro principal'
            : 'Resultado informado pelo árbitro de salão',
        createdAt: serverTimestamp(),
      });

      await batch.commit();

      if (activeAlertsByMatchId.has(match.id)) {
        void resolveBoardAlert(selectedTournamentId, match.id, user.uid, actorName).catch(() => {});
      }

      setPendingConfirm(null);
      if (options?.fromQuickTap) {
        setUndoSecondsLeft(5);
        setUndoToast({
          tournamentId: selectedTournamentId,
          matchId: match.id,
          boardNumber: match.boardNumber,
          sentResult: result,
          previousResult,
          previousStatus,
          previousRejectionReason,
          expiresAt: Date.now() + 5000,
        });
      } else {
        setFeedback({
          type: 'success',
          text: `Mesa ${String(match.boardNumber).padStart(2, '0')}: resultado ${result} enviado para conferência.`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Erro ao enviar resultado.'),
      });
    } finally {
      setSubmittingMatchId(null);
    }
  };

  const handleResultTap = (match: MatchRecord, result: string) => {
    if (isAuxiliary && match.status === 'APROVADO') return;

    if (quickTapMode) {
      if (match.submittedResult === result && match.status === 'AGUARDANDO_CONFERENCIA') {
        return;
      }
      void handleConfirmSend(match, result, { fromQuickTap: true });
      return;
    }

    setPendingConfirm({ matchId: match.id, result });
  };

  const handleUndoSend = async () => {
    if (!user || !profile || !undoToast || undoing) return;

    const liveMatch = matches.find((m) => m.id === undoToast.matchId);
    if (liveMatch && isAuxiliary && liveMatch.status === 'APROVADO') {
      setFeedback({
        type: 'error',
        text: `Mesa ${String(undoToast.boardNumber).padStart(2, '0')} já foi aprovada pelo Árbitro Principal e não pode ser desfeita.`,
      });
      setUndoToast(null);
      return;
    }

    setUndoing(true);
    setFeedback(null);

    const targetStatus: MatchStatus =
      undoToast.previousStatus === 'REJEITADO'
        ? 'REJEITADO'
        : undoToast.previousStatus === 'AGUARDANDO_CONFERENCIA' && undoToast.previousResult
          ? 'AGUARDANDO_CONFERENCIA'
          : 'PENDENTE';
    const targetResult = targetStatus === 'PENDENTE' ? '' : undoToast.previousResult;
    const targetRejectionReason =
      targetStatus === 'REJEITADO' ? undoToast.previousRejectionReason : '';

    try {
      const batch = writeBatch(db);
      const matchRef = doc(db, 'tournaments', undoToast.tournamentId, 'matches', undoToast.matchId);
      const historyRef = doc(
        collection(db, 'tournaments', undoToast.tournamentId, 'result_history'),
      );

      const actorName = (profile.displayName || user.email || 'Árbitro').trim().slice(0, 120);

      if (targetStatus === 'AGUARDANDO_CONFERENCIA') {
        batch.update(matchRef, {
          submittedResult: targetResult,
          submittedBy: user.uid,
          submittedByName: actorName,
          submittedAt: serverTimestamp(),
          status: 'AGUARDANDO_CONFERENCIA',
          rejectionReason: '',
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(matchRef, {
          submittedResult: targetResult,
          status: targetStatus,
          rejectionReason: targetRejectionReason,
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(historyRef, {
        tournamentId: undoToast.tournamentId,
        roundNumber: liveMatch?.roundNumber ?? selectedRound,
        boardNumber: undoToast.boardNumber,
        matchId: undoToast.matchId,
        previousResult: undoToast.sentResult,
        newResult: targetResult || '—',
        previousStatus: 'AGUARDANDO_CONFERENCIA',
        newStatus: targetStatus,
        changedBy: user.uid,
        changedByName: actorName,
        changedByRole: profile.role,
        reason: 'Envio desfeito pelo árbitro (lançamento em 1 toque)',
        createdAt: serverTimestamp(),
      });

      await batch.commit();

      const undoneBoard = String(undoToast.boardNumber).padStart(2, '0');
      const undoneResult = undoToast.sentResult;
      setUndoToast(null);
      setFeedback({
        type: 'success',
        text: `Mesa ${undoneBoard}: envio de ${undoneResult} desfeito.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Não foi possível desfazer o envio.'),
      });
      setUndoToast(null);
    } finally {
      setUndoing(false);
    }
  };

  const INCIDENT_PRESETS = [
    'Atraso',
    'Celular tocou',
    'Lance ilegal',
    'Ajuste de relógio',
    'WO / Ausência',
  ] as const;

  const handleSaveIncident = async (match: MatchRecord, rawNote: string) => {
    if (!user || !profile || !selectedTournamentId) return;

    if (isAuxiliary && match.status === 'APROVADO') {
      setFeedback({
        type: 'error',
        text: 'Esta mesa já foi aprovada e não pode mais ser editada por você.',
      });
      setEditingIncidentMatchId(null);
      return;
    }

    const cleanNote = rawNote.trim().slice(0, 300);
    setSavingIncidentId(match.id);
    setFeedback(null);

    try {
      const batch = writeBatch(db);
      const matchRef = doc(db, 'tournaments', selectedTournamentId, 'matches', match.id);
      const historyRef = doc(
        collection(db, 'tournaments', selectedTournamentId, 'result_history'),
      );

      const actorName = (profile.displayName || user.email || 'Árbitro').trim().slice(0, 120);

      batch.update(matchRef, {
        incidentNote: cleanNote,
        updatedAt: serverTimestamp(),
      });

      batch.set(historyRef, {
        tournamentId: selectedTournamentId,
        roundNumber: match.roundNumber,
        boardNumber: match.boardNumber,
        matchId: match.id,
        previousResult: match.submittedResult || '—',
        newResult: match.submittedResult || '—',
        previousStatus: match.status,
        newStatus: match.status,
        changedBy: user.uid,
        changedByName: actorName,
        changedByRole: profile.role,
        reason: (cleanNote
          ? `Ocorrência: ${cleanNote}`
          : 'Ocorrência removida da mesa'
        ).slice(0, 300),
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      setEditingIncidentMatchId(null);
      setIncidentDraft('');
      setFeedback({
        type: 'success',
        text: cleanNote
          ? `Mesa ${String(match.boardNumber).padStart(2, '0')}: ocorrência registrada.`
          : `Mesa ${String(match.boardNumber).padStart(2, '0')}: ocorrência removida.`,
      });
    } catch (err) {
      try {
        handleFirestoreError(
          err,
          OperationType.UPDATE,
          `tournaments/${selectedTournamentId}/matches/${match.id}`,
        );
      } catch (wrapped) {
        setFeedback({
          type: 'error',
          text: formatReadableError(wrapped, 'Não foi possível salvar a ocorrência desta mesa.'),
        });
      }
    } finally {
      setSavingIncidentId(null);
    }
  };

  useEffect(() => {
    const targetId = pendingScrollMatchIdRef.current;
    if (!targetId || loading) return;
    const cardEl = document.querySelector<HTMLElement>(`[data-board-match-id="${targetId}"]`);
    if (cardEl) {
      cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      pendingScrollMatchIdRef.current = null;
    }
  }, [loading, allRoundMatches, assignedMatches, selectedRound, statusFilter, boardScope, highlightedMatchId]);

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      {/* Compact Header & Tournament/Round Selector */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
              {isAuxiliary
                ? hasGlobalBoardAccess
                  ? 'Mesas da Rodada (Acesso Livre)'
                  : 'Minhas Mesas'
                : 'Lançamento Rápido de Resultados'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {quickTapMode
                ? 'Modo 1 toque ativo: tocou no placar, enviou na hora com 5s para desfazer.'
                : 'Toque no resultado da partida e confirme para enviar em tempo real à mesa principal.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
            <button
              type="button"
              onClick={() => void handleConfigureAlerts()}
              aria-pressed={notifPermission === 'granted' || alertSoundEnabled}
              title={
                notifPermission === 'default'
                  ? 'Ativar notificações e vibração para chamados da Mesa Principal'
                  : alertSoundEnabled
                    ? 'Avisos ativos com som (toque para silenciar o som)'
                    : 'Avisos silenciosos (toque para ativar som de alerta)'
              }
              className={`min-h-[40px] sm:min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                notifPermission === 'granted' || alertSoundEnabled
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {notifPermission === 'granted' || alertSoundEnabled ? (
                <BellRing className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Bell className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {notifPermission === 'default'
                  ? 'Ativar avisos'
                  : alertSoundEnabled
                    ? 'Avisos (Som)'
                    : 'Avisos'}
              </span>
            </button>

            {wakeLockSupported && (
              <button
                type="button"
                onClick={toggleKeepScreenAwake}
                aria-pressed={keepScreenAwake}
                aria-label={
                  keepScreenAwake
                    ? 'Desativar tela sempre ativa'
                    : 'Manter tela sempre ativa durante a rodada'
                }
                title={
                  wakeLockActive
                    ? 'Tela sempre ativa ligada (impede bloqueio automático)'
                    : 'Manter tela do celular sempre ativa durante a rodada'
                }
                className={`min-h-[40px] sm:min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                  keepScreenAwake
                    ? wakeLockActive
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Sun className="w-3.5 h-3.5 shrink-0" />
                <span>Tela ativa</span>
              </button>
            )}

            <div
              role="group"
              aria-label="Modo de envio de resultado"
              className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-lg"
            >
              <button
                type="button"
                onClick={() => updateQuickTapMode(true)}
                className={`min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  quickTapMode
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                1 toque
              </button>
              <button
                type="button"
                onClick={() => updateQuickTapMode(false)}
                className={`min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  !quickTapMode
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-8">
            <select
              disabled={tournaments.length === 0}
              value={selectedTournamentId}
              onChange={(e) => handleTournamentChange(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 disabled:opacity-60"
            >
              {tournaments.length === 0 && <option value="">Nenhum torneio disponível</option>}
              {tournaments.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-4">
            <select
              disabled={!selectedTournament}
              value={selectedTournament ? selectedRound : ''}
              onChange={(e) => setSelectedRound(Number(e.target.value))}
              className="w-full min-h-[44px] px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 disabled:opacity-60"
            >
              {roundOptions.length === 0 && <option value="">—</option>}
              {roundOptions.map((r) => (
                <option key={r} value={r}>
                  Rodada {r}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Counters Strip (Excludes BYE & Not Paired) */}
        <div className="grid grid-cols-4 border-t border-slate-200 dark:border-slate-800 pt-3 text-center">
          <div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Jogáveis</p>
            <p className="font-mono text-lg font-semibold tabular-nums">{metrics.total}</p>
          </div>
          <div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Pendentes</p>
            <p className="font-mono text-lg font-semibold tabular-nums text-slate-700 dark:text-slate-300">
              {metrics.pending}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Enviados</p>
            <p className="font-mono text-lg font-semibold tabular-nums text-amber-600 dark:text-amber-400">
              {metrics.waiting}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Aprovados</p>
            <p className="font-mono text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {metrics.approved}
            </p>
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-start justify-between gap-3 p-3.5 rounded-lg border text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fechar aviso"
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search Player & Status Filter Bar */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={playerSearch}
            onChange={(e) => setPlayerSearch(e.target.value)}
            placeholder="Buscar pelo nome do jogador ou número da mesa..."
            className="w-full min-h-[44px] pl-10 pr-4 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
          />
        </div>

        {hasGlobalBoardAccess && (
          <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-lg">
            <button
              type="button"
              onClick={() => setBoardScope('ALL')}
              className={`min-h-[34px] px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                boardScope === 'ALL'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Todas da rodada ({matches.length})
            </button>
            <button
              type="button"
              onClick={() => setBoardScope('ASSIGNED')}
              className={`min-h-[34px] px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                boardScope === 'ASSIGNED'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Atribuídas a mim ({user ? matches.filter((m) => isMatchAssignedToUid(m, user.uid)).length : 0})
            </button>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-lg overflow-x-auto">
            {(
              [
                { id: 'ALL', label: `Todas (${scopedMatches.length})` },
                { id: 'PENDENTE', label: `Pendentes (${metrics.pending})` },
                { id: 'ENVIADO', label: `Enviadas (${metrics.waiting + metrics.approved})` },
                { id: 'REJEITADO', label: `Rejeitadas (${metrics.rejected})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`flex-1 min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Compact Icon Legend */}
          <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 px-1">
            <span className="inline-flex items-center gap-1" title="Pendente">
              <CircleDashed className="w-3.5 h-3.5" /> Pendente
            </span>
            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400" title="Aguardando conferência">
              <Clock className="w-3.5 h-3.5" /> Aguardando
            </span>
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400" title="Aprovado">
              <CheckCircle2 className="w-3.5 h-3.5" /> Aprovado
            </span>
            <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400" title="Rejeitado">
              <AlertTriangle className="w-3.5 h-3.5" /> Rejeitado
            </span>
          </div>
        </div>
      </div>

      {/* Live Update Badges Summary */}
      {Object.keys(newlyChangedMap).length > 0 && (() => {
        const entries = Object.values(newlyChangedMap);
        const newRejected = entries.filter((s) => s === 'REJEITADO').length;
        const newApproved = entries.filter((s) => s === 'APROVADO').length;
        return (
          <div
            className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-3 rounded-xl border text-xs ${
              newRejected > 0
                ? 'bg-red-50/90 dark:bg-red-950/40 border-red-300 dark:border-red-800 text-red-900 dark:text-red-100'
                : 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100'
            }`}
          >
            <div className="flex items-center gap-2.5 flex-wrap">
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-semibold uppercase tracking-wide text-[11px] shrink-0 ${
                  newRejected > 0 ? 'bg-red-600 text-white' : 'bg-emerald-600 text-white'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                Novidade
              </span>
              <span className="font-medium">
                {newRejected > 0 && newApproved > 0
                  ? `${newRejected} rejeição(ões) e ${newApproved} aprovação(ões) atualizadas agora.`
                  : newRejected > 0
                    ? `${newRejected} mesa(s) rejeitada(s) pelo Árbitro Principal solicitando correção.`
                    : `${newApproved} mesa(s) aprovada(s) pelo Árbitro Principal agora.`}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {newRejected > 0 && statusFilter !== 'REJEITADO' && (
                <button
                  type="button"
                  onClick={() => setStatusFilter('REJEITADO')}
                  className="px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer transition-colors"
                >
                  Ver rejeitadas
                </button>
              )}
              <button
                type="button"
                onClick={() => setNewlyChangedMap({})}
                className="px-2.5 py-1 rounded-md border border-current/25 hover:bg-black/5 dark:hover:bg-white/10 font-medium cursor-pointer transition-colors"
              >
                Marcar como visto
              </button>
            </div>
          </div>
        );
      })()}

      {/* Match Cards */}
      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-44 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse"
            />
          ))}
        </div>
      ) : visibleMatches.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
          <p className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            {scopedMatches.length === 0
              ? isAuxiliary && (!hasGlobalBoardAccess || boardScope === 'ASSIGNED')
                ? `Nenhuma mesa atribuída a você na Rodada ${selectedRound}`
                : `Nenhuma mesa sincronizada na Rodada ${selectedRound}`
              : 'Nenhuma mesa encontrada com o filtro ou busca atual'}
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {scopedMatches.length === 0 &&
            isAuxiliary &&
            (!hasGlobalBoardAccess || boardScope === 'ASSIGNED')
              ? hasGlobalBoardAccess
                ? 'Você pode alternar para "Todas da rodada" acima para lançar resultados em qualquer mesa.'
                : 'Aguarde o administrador distribuir as mesas da rodada para o seu usuário.'
              : 'Tente outro nome de jogador ou limpe os filtros.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleMatches.map((match) => {
            const nonPlayable = isNonPlayableMatch(match);
            const isApprovedLocked = isAuxiliary && match.status === 'APROVADO';
            const selectedOption =
              pendingConfirm?.matchId === match.id ? pendingConfirm.result : null;
            const isSubmitting = submittingMatchId === match.id;
            const effectiveResult = selectedOption || match.submittedResult || '';
            const outcomes = nonPlayable
              ? { white: null, black: null }
              : getPlayerOutcomes(effectiveResult);

            const newlyChanged = newlyChangedMap[match.id];
            const assignedList = getMatchAssignedArbiters(match);
            const assignedLabel = formatMatchArbitersLabel(match);
            const boardAlert = activeAlertsByMatchId.get(match.id);
            const isHighlighted = highlightedMatchId === match.id;

            return (
              <div
                key={match.id}
                data-board-match-id={match.id}
                className={`bg-white dark:bg-slate-900 border rounded-xl p-3.5 space-y-2.5 transition-shadow ${
                  isHighlighted
                    ? 'border-amber-500 dark:border-amber-400 ring-2 ring-amber-400/80 shadow-md'
                    : boardAlert
                      ? 'border-amber-400 dark:border-amber-700 ring-1 ring-amber-400/40'
                      : newlyChanged === 'REJEITADO'
                        ? 'border-red-400 dark:border-red-700 ring-1 ring-red-400/50'
                        : newlyChanged === 'APROVADO'
                          ? 'border-emerald-400 dark:border-emerald-700 ring-1 ring-emerald-400/50'
                          : 'border-slate-200 dark:border-slate-800'
                } ${nonPlayable ? 'opacity-75' : ''}`}
              >
                {boardAlert && (
                  <div
                    className={`px-3 py-2 rounded-lg border text-xs flex items-start gap-2 ${
                      boardAlert.status === 'ATENDENDO'
                        ? 'bg-sky-50/90 dark:bg-sky-950/40 border-sky-200 dark:border-sky-900 text-sky-900 dark:text-sky-200'
                        : 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-950 dark:text-amber-100'
                    }`}
                  >
                    <BellRing className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <span className="font-semibold">Chamado da Mesa Principal: </span>
                      <span>{boardAlert.message}</span>
                      {boardAlert.status === 'ATENDENDO' && boardAlert.acknowledgedByName && (
                        <span className="block text-[11px] opacity-85 mt-0.5">
                          {boardAlert.acknowledgedBy === user?.uid
                            ? 'Você assumiu esta coleta.'
                            : `${boardAlert.acknowledgedByName} está atendendo esta mesa.`}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Card Header: Mesa + Status Icon */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold tracking-wide text-slate-900 dark:text-slate-100 tabular-nums">
                      <ChessBoardIcon className="w-4 h-4 shrink-0" />
                      MESA {String(match.boardNumber).padStart(2, '0')}
                    </span>
                    {assignedLabel && (loadAllRoundBoards || assignedList.length > 1) && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[190px]">
                        · {assignedLabel}
                      </span>
                    )}
                    {newlyChanged === 'REJEITADO' && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide bg-red-600 text-white">
                        Nova rejeição
                      </span>
                    )}
                    {newlyChanged === 'APROVADO' && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide bg-emerald-600 text-white">
                        Aprovado agora
                      </span>
                    )}
                    {nonPlayable && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        · Automática (não entra na contagem)
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!nonPlayable && !isApprovedLocked && (
                      <button
                        type="button"
                        onClick={() => {
                          if (editingIncidentMatchId === match.id) {
                            setEditingIncidentMatchId(null);
                            setIncidentDraft('');
                          } else {
                            setEditingIncidentMatchId(match.id);
                            setIncidentDraft(match.incidentNote || '');
                          }
                        }}
                        title={match.incidentNote ? 'Editar ocorrência da mesa' : 'Registrar ocorrência da mesa'}
                        className={`min-h-[28px] inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                          match.incidentNote || editingIncidentMatchId === match.id
                            ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-800'
                            : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <FileText className="w-3 h-3" />
                        <span>{match.incidentNote ? 'Ocorrência' : '+ Ocorrência'}</span>
                      </button>
                    )}
                    {!nonPlayable && <MatchStatusIcon status={match.status} />}
                  </div>
                </div>

                {/* Players with White / Black Pawn Icons & Compact Outcome Tags */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 py-2 border-y border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-2 min-w-0">
                    <ChessPawnIcon pieceColor="white" className="w-4 h-4 shrink-0" />
                    {match.whiteFederation && (
                      <FederationBadge code={match.whiteFederation} showCode={false} size="xs" />
                    )}
                    {outcomes.white && <PlayerOutcomeTag outcome={outcomes.white} compact />}
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate min-w-0 leading-snug">
                      {match.whiteTitle ? (
                        <span className="font-mono text-xs text-slate-500 mr-1">
                          {match.whiteTitle}
                        </span>
                      ) : null}
                      {match.whitePlayerName}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 min-w-0">
                    <ChessPawnIcon pieceColor="black" className="w-4 h-4 shrink-0" />
                    {match.blackFederation && (
                      <FederationBadge code={match.blackFederation} showCode={false} size="xs" />
                    )}
                    {outcomes.black && <PlayerOutcomeTag outcome={outcomes.black} compact />}
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate min-w-0 leading-snug">
                      {match.blackTitle ? (
                        <span className="font-mono text-xs text-slate-500 mr-1">
                          {match.blackTitle}
                        </span>
                      ) : null}
                      {match.blackPlayerName}
                    </p>
                  </div>
                </div>

                {/* Rejection Banner */}
                {match.status === 'REJEITADO' && (
                  <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 space-y-0.5">
                    <p className="font-semibold">Correção solicitada pelo Árbitro Principal:</p>
                    <p>{match.rejectionReason || 'Verifique o resultado na mesa e reenvie.'}</p>
                  </div>
                )}

                {/* Existing Incident Note Banner */}
                {match.incidentNote && editingIncidentMatchId !== match.id && (
                  <div className="p-2.5 rounded-lg bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                    <FileText className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold">Ocorrência:</span> {match.incidentNote}
                    </div>
                  </div>
                )}

                {/* Inline Incident Editor */}
                {editingIncidentMatchId === match.id && !nonPlayable && !isApprovedLocked && (
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      {INCIDENT_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() =>
                            setIncidentDraft((curr) =>
                              curr.trim() ? `${curr.trim()}; ${preset}` : preset,
                            )
                          }
                          className="px-2 py-1 rounded-md text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          + {preset}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      maxLength={300}
                      value={incidentDraft}
                      onChange={(e) => setIncidentDraft(e.target.value)}
                      placeholder="Descreva a ocorrência da mesa (ex.: atraso de 10 min, ajuste de relógio)..."
                      className="w-full min-h-[36px] px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md"
                    />
                    <div className="flex items-center justify-end gap-2">
                      {match.incidentNote && (
                        <button
                          type="button"
                          disabled={savingIncidentId === match.id}
                          onClick={() => void handleSaveIncident(match, '')}
                          className="min-h-[32px] px-2.5 py-1 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md cursor-pointer mr-auto"
                        >
                          Limpar ocorrência
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={savingIncidentId === match.id}
                        onClick={() => {
                          setEditingIncidentMatchId(null);
                          setIncidentDraft('');
                        }}
                        className="min-h-[32px] px-3 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-md cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={savingIncidentId === match.id}
                        onClick={() => void handleSaveIncident(match, incidentDraft)}
                        className="min-h-[32px] px-3 py-1 text-xs font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 rounded-md disabled:opacity-60 cursor-pointer"
                      >
                        {savingIncidentId === match.id ? 'Salvando...' : 'Salvar ocorrência'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Approved Lock Indicator */}
                {isApprovedLocked && (
                  <div className="flex items-center justify-end text-xs">
                    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                      <Lock className="w-3.5 h-3.5" />
                      Conferido e travado
                    </span>
                  </div>
                )}

                {/* Compact Touch Result Buttons (only for playable matches) */}
                {!nonPlayable && !isApprovedLocked && (() => {
                  const isSpecialSelected = SPECIAL_RESULT_OPTIONS.some(
                    (opt) => opt.value === effectiveResult,
                  );
                  const showWoOptions = Boolean(expandedWoIds[match.id]) || isSpecialSelected;

                  return (
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-1.5 sm:gap-2">
                        {PRIMARY_RESULT_OPTIONS.map((resOpt) => {
                          const isChosen =
                            selectedOption === resOpt ||
                            (!selectedOption && match.submittedResult === resOpt);
                          return (
                            <button
                              key={resOpt}
                              type="button"
                              disabled={isSubmitting}
                              onClick={() => handleResultTap(match, resOpt)}
                              className={`min-h-[38px] py-1 rounded-md font-mono text-sm font-bold transition-colors cursor-pointer disabled:opacity-60 ${
                                isChosen
                                  ? 'bg-[#0F1E36] text-white dark:bg-slate-100 dark:text-slate-900'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700'
                              }`}
                            >
                              {resOpt}
                            </button>
                          );
                        })}

                        <button
                          type="button"
                          disabled={isSubmitting}
                          aria-expanded={showWoOptions}
                          title="Opções de W.O. e empate nulo"
                          onClick={() =>
                            setExpandedWoIds((curr) => ({
                              ...curr,
                              [match.id]: !showWoOptions,
                            }))
                          }
                          className={`min-h-[38px] px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                            showWoOptions
                              ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-slate-100 border-slate-300 dark:border-slate-600'
                              : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {showWoOptions ? 'W.O. −' : '+ W.O.'}
                        </button>
                      </div>

                      {showWoOptions && (
                        <div className="grid grid-cols-3 gap-1.5">
                          {SPECIAL_RESULT_OPTIONS.map((opt) => {
                            const isChosen =
                              selectedOption === opt.value ||
                              (!selectedOption && match.submittedResult === opt.value);
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                disabled={isSubmitting}
                                title={opt.value}
                                onClick={() => handleResultTap(match, opt.value)}
                                className={`min-h-[30px] px-1.5 py-0.5 rounded-md text-[11px] font-mono font-medium border transition-colors cursor-pointer truncate disabled:opacity-60 ${
                                  isChosen
                                    ? 'bg-[#0F1E36] text-white border-[#0F1E36] dark:bg-slate-100 dark:text-slate-900'
                                    : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Inline Confirmation Bar (when quick-tap mode is off) */}
                {!quickTapMode && selectedOption && (
                  <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <span className="text-xs sm:text-sm text-slate-800 dark:text-slate-100">
                      Confirmar resultado{' '}
                      <strong className="font-mono text-sm sm:text-base">{selectedOption}</strong> para a Mesa{' '}
                      <strong className="font-mono">
                        {String(match.boardNumber).padStart(2, '0')}
                      </strong>
                      ?
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => setPendingConfirm(null)}
                        className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => void handleConfirmSend(match, selectedOption)}
                        className="min-h-[36px] inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md disabled:opacity-60 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {isSubmitting ? 'Enviando...' : 'Confirmar envio'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Floating 5-Second Undo Toast Bar */}
      {undoToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-5 left-3 right-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:w-full sm:max-w-md z-40"
        >
          <div className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-xl border border-slate-700 dark:border-slate-300">
            <div className="min-w-0 flex items-center gap-2 text-xs">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
              <span className="truncate">
                Mesa{' '}
                <strong className="font-mono">
                  {String(undoToast.boardNumber).padStart(2, '0')}
                </strong>
                : <strong className="font-mono">{undoToast.sentResult}</strong> enviado
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={undoing}
                onClick={() => void handleUndoSend()}
                className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-400 hover:bg-amber-300 text-slate-950 disabled:opacity-60 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                {undoing ? 'Desfazendo...' : `Desfazer (${undoSecondsLeft}s)`}
              </button>
              <button
                type="button"
                disabled={undoing}
                onClick={() => setUndoToast(null)}
                aria-label="Fechar aviso de desfazer"
                className="p-1 rounded-md opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
