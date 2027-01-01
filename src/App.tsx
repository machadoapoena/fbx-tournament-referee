/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Suspense, useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, or, query, where } from 'firebase/firestore';
import { AppShell, type ActiveTab, type NavBadge } from './components/AppShell';
import { BoardAlertsBanner } from './components/BoardAlertsBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAUpdatePrompt } from './components/PWAUpdatePrompt';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { TournamentDataProvider, useTournamentData } from './context/TournamentDataContext';
import { isMatchAssignedToUid } from './lib/arbiterAssignments';
import { db } from './lib/firebase';
import { isNonPlayableMatch } from './lib/matchOutcomes';
import { lazyWithRetry } from './lib/pwaRecovery';
import {
  clearShowroomUrlParam,
  getInitialShowroomConfig,
  type ShowroomUrlConfig,
} from './lib/showroomUrl';
import type { BoardAlertRecord, MatchRecord } from './types/chessArbiter';

const ArbiterBoardsView = lazyWithRetry(() =>
  import('./components/ArbiterBoardsView').then((m) => ({ default: m.ArbiterBoardsView })),
);
const ArbitersView = lazyWithRetry(() =>
  import('./components/ArbitersView').then((m) => ({ default: m.ArbitersView })),
);
const ChiefArbiterPanelView = lazyWithRetry(() =>
  import('./components/ChiefArbiterPanelView').then((m) => ({
    default: m.ChiefArbiterPanelView,
  })),
);
const LoginView = lazyWithRetry(() =>
  import('./components/LoginView').then((m) => ({ default: m.LoginView })),
);
const ResultHistoryView = lazyWithRetry(() =>
  import('./components/ResultHistoryView').then((m) => ({ default: m.ResultHistoryView })),
);
const RoundSyncAndBoardsView = lazyWithRetry(() =>
  import('./components/RoundSyncAndBoardsView').then((m) => ({
    default: m.RoundSyncAndBoardsView,
  })),
);
const ShowroomModal = lazyWithRetry(() =>
  import('./components/ShowroomModal').then((m) => ({ default: m.ShowroomModal })),
);
const TournamentsView = lazyWithRetry(() =>
  import('./components/TournamentsView').then((m) => ({ default: m.TournamentsView })),
);

function ViewFallback() {
  return (
    <div className="space-y-4 max-w-4xl mx-auto py-2">
      <div className="h-24 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
      <div className="h-44 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
    </div>
  );
}

function ChessArbiterContent() {
  const { user, profile, authReady, profileLoading, profileError } = useAuth();
  const { tournaments } = useTournamentData();
  const [activeTab, setActiveTab] = useState<ActiveTab | null>(null);
  const [activeTournamentId, setActiveTournamentId] = useState('');
  const [waitingBadgeCount, setWaitingBadgeCount] = useState(0);
  const [rejectedBadgeCount, setRejectedBadgeCount] = useState(0);
  const [activeBoardAlerts, setActiveBoardAlerts] = useState<BoardAlertRecord[]>([]);
  const [boardFocusRequest, setBoardFocusRequest] = useState<{
    tournamentId: string;
    roundNumber: number;
    matchId: string;
    token: number;
  } | null>(null);
  const [directShowroomConfig, setDirectShowroomConfig] = useState<ShowroomUrlConfig>(() =>
    getInitialShowroomConfig(),
  );
  const [directShowroomOpen, setDirectShowroomOpen] = useState<boolean>(() =>
    Boolean(getInitialShowroomConfig().tournamentId),
  );

  useEffect(() => {
    if (!profile) {
      setActiveTab(null);
      setActiveTournamentId('');
      setWaitingBadgeCount(0);
      setRejectedBadgeCount(0);
      return;
    }
    setActiveTab((prev) => {
      if (prev) return prev;
      if (profile.role === 'ARBITRO_AUXILIAR') return 'my-boards';
      if (profile.role === 'ARBITRO_PRINCIPAL') return 'chief-panel';
      return 'chief-panel';
    });
  }, [profile]);

  // Select default tournament from shared session cache and clear/reassign if deleted
  useEffect(() => {
    if (!profile?.active) return;
    if (tournaments.length === 0) {
      if (activeTournamentId) setActiveTournamentId('');
      return;
    }
    if (!activeTournamentId || !tournaments.some((t) => t.id === activeTournamentId)) {
      const preferred = tournaments.find((t) => t.status === 'EM_ANDAMENTO') || tournaments[0];
      setActiveTournamentId(preferred.id);
    }
  }, [profile?.active, activeTournamentId, tournaments]);

  const isAdmin = profile?.role === 'ADMINISTRADOR';
  const isChief = profile?.role === 'ARBITRO_PRINCIPAL';
  const canVerify = Boolean(isAdmin || isChief);

  let resolvedTab: ActiveTab = activeTab || (canVerify ? 'chief-panel' : 'my-boards');
  if (resolvedTab === 'arbiters' && !isAdmin) resolvedTab = 'my-boards';
  if (
    (resolvedTab === 'chief-panel' || resolvedTab === 'round-sync' || resolvedTab === 'history') &&
    !canVerify
  ) {
    resolvedTab = 'my-boards';
  }

  // Avoid duplicate Firestore onSnapshot when the active view already listens to matches
  const activeViewOwnsBadge =
    (canVerify && resolvedTab === 'chief-panel') || (!canVerify && resolvedTab === 'my-boards');

  // Lightweight fallback listener for sidebar badges only when away from chief-panel / my-boards
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !profile?.active || !activeTournamentId) {
      setWaitingBadgeCount(0);
      setRejectedBadgeCount(0);
      return;
    }

    if (activeViewOwnsBadge) {
      return;
    }

    const hasAllBoardsAccess = Boolean(!canVerify && profile?.canAccessAllBoards);
    const matchesCol = collection(db, 'tournaments', activeTournamentId, 'matches');
    const q = canVerify
      ? query(matchesCol, where('status', '==', 'AGUARDANDO_CONFERENCIA'), limit(200))
      : hasAllBoardsAccess
        ? query(matchesCol, where('status', '==', 'REJEITADO'), limit(200))
        : query(
            matchesCol,
            or(
              where('assignedArbiterUids', 'array-contains', user.uid),
              where('assignedArbiterUid', '==', user.uid),
            ),
            limit(200),
          );

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          ...(d.data() as Omit<MatchRecord, 'id'>),
          id: d.id,
        }));
        if (canVerify) {
          const waiting = list.filter((m) => !isNonPlayableMatch(m)).length;
          setWaitingBadgeCount(waiting);
          setRejectedBadgeCount(0);
        } else {
          const rejected = list.filter(
            (m) =>
              !isNonPlayableMatch(m) &&
              m.status === 'REJEITADO' &&
              (!hasAllBoardsAccess ||
                isMatchAssignedToUid(m, user.uid) ||
                m.submittedBy === user.uid),
          ).length;
          setRejectedBadgeCount(rejected);
          setWaitingBadgeCount(0);
        }
      },
      () => {
        // Keep UI responsive without breaking navigation on transient badge listener errors
      },
    );

    return unsubscribe;
  }, [
    authReady,
    user,
    profile?.active,
    profile?.canAccessAllBoards,
    activeTournamentId,
    canVerify,
    activeViewOwnsBadge,
  ]);

  const navBadges = useMemo<Partial<Record<ActiveTab, NavBadge>>>(() => {
    const badges: Partial<Record<ActiveTab, NavBadge>> = {};
    if (canVerify && waitingBadgeCount > 0) {
      badges['chief-panel'] = {
        count: waitingBadgeCount,
        tone: 'amber',
        title: `${waitingBadgeCount} mesa(s) aguardando conferência`,
      };
    }
    if (!canVerify && rejectedBadgeCount > 0) {
      badges['my-boards'] = {
        count: rejectedBadgeCount,
        tone: 'red',
        title: `${rejectedBadgeCount} mesa(s) rejeitada(s) solicitando correção`,
      };
    }
    return badges;
  }, [canVerify, waitingBadgeCount, rejectedBadgeCount]);

  const activeTournamentName = useMemo(
    () => tournaments.find((t) => t.id === activeTournamentId)?.name,
    [tournaments, activeTournamentId],
  );

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <div className="space-y-3 w-64">
          <div className="h-5 w-40 bg-slate-200 dark:bg-slate-800 rounded animate-pulse mx-auto" />
          <div className="h-3 w-56 bg-slate-100 dark:bg-slate-800/70 rounded animate-pulse mx-auto" />
        </div>
      </div>
    );
  }

  if (!user || !user.emailVerified || profileLoading || !profile || !profile.active || profileError) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
            <div className="w-8 h-8 rounded-full border-2 border-slate-300 dark:border-slate-700 border-t-slate-900 dark:border-t-slate-100 animate-spin" />
          </div>
        }
      >
        <LoginView />
      </Suspense>
    );
  }

  const handleFocusBoardFromAlert = (alert: BoardAlertRecord) => {
    setActiveTournamentId(alert.tournamentId);
    setActiveTab('my-boards');
    setBoardFocusRequest({
      tournamentId: alert.tournamentId,
      roundNumber: alert.roundNumber,
      matchId: alert.matchId,
      token: Date.now(),
    });
  };

  return (
    <AppShell activeTab={resolvedTab} onSelectTab={setActiveTab} navBadges={navBadges}>
      <BoardAlertsBanner
        tournamentId={activeTournamentId}
        tournamentName={activeTournamentName}
        onFocusBoard={handleFocusBoardFromAlert}
        onAlertsChange={setActiveBoardAlerts}
      />
      <Suspense fallback={<ViewFallback />}>
        {resolvedTab === 'chief-panel' && (
          <ChiefArbiterPanelView
            activeTournamentId={activeTournamentId}
            onSelectTournamentId={setActiveTournamentId}
            onWaitingCountChange={setWaitingBadgeCount}
          />
        )}
        {resolvedTab === 'my-boards' && (
          <ArbiterBoardsView
            activeTournamentId={activeTournamentId}
            onSelectTournamentId={setActiveTournamentId}
            onRejectedCountChange={setRejectedBadgeCount}
            activeBoardAlerts={activeBoardAlerts}
            focusBoardRequest={boardFocusRequest}
          />
        )}
        {resolvedTab === 'round-sync' && <RoundSyncAndBoardsView />}
        {resolvedTab === 'tournaments' && <TournamentsView />}
        {resolvedTab === 'history' && <ResultHistoryView />}
        {resolvedTab === 'arbiters' && <ArbitersView />}
      </Suspense>
      {directShowroomOpen && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center">
              <div className="w-8 h-8 rounded-full border-2 border-white/30 border-t-white animate-spin" />
            </div>
          }
        >
          <ShowroomModal
            open={directShowroomOpen}
            onClose={() => {
              setDirectShowroomOpen(false);
              setDirectShowroomConfig({ tournamentId: '' });
              clearShowroomUrlParam();
            }}
            allowSelection
            initialTournamentId={directShowroomConfig.tournamentId || undefined}
            initialRoundNumber={directShowroomConfig.roundNumber}
            initialTab={directShowroomConfig.tab}
          />
        </Suspense>
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <TournamentDataProvider>
            <ChessArbiterContent />
            <OfflineIndicator />
            <PWAUpdatePrompt />
          </TournamentDataProvider>
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
