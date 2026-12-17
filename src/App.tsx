/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, or, query, where } from 'firebase/firestore';
import { AppShell, type ActiveTab, type NavBadge } from './components/AppShell';
import { ArbiterBoardsView, isNonPlayableMatch } from './components/ArbiterBoardsView';
import { ArbitersView } from './components/ArbitersView';
import { ChiefArbiterPanelView } from './components/ChiefArbiterPanelView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginView } from './components/LoginView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAUpdatePrompt } from './components/PWAUpdatePrompt';
import { ResultHistoryView } from './components/ResultHistoryView';
import { RoundSyncAndBoardsView } from './components/RoundSyncAndBoardsView';
import { ShowroomModal } from './components/ShowroomModal';
import { TournamentsView } from './components/TournamentsView';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { TournamentDataProvider, useTournamentData } from './context/TournamentDataContext';
import { isMatchAssignedToUid } from './lib/arbiterAssignments';
import { db } from './lib/firebase';
import { clearShowroomUrlParam, getInitialShowroomTournamentId } from './lib/showroomUrl';
import type { MatchRecord } from './types/chessArbiter';

function ChessArbiterContent() {
  const { user, profile, authReady, profileLoading, profileError } = useAuth();
  const { tournaments } = useTournamentData();
  const [activeTab, setActiveTab] = useState<ActiveTab | null>(null);
  const [activeTournamentId, setActiveTournamentId] = useState('');
  const [waitingBadgeCount, setWaitingBadgeCount] = useState(0);
  const [rejectedBadgeCount, setRejectedBadgeCount] = useState(0);
  const [directShowroomId, setDirectShowroomId] = useState<string>(() =>
    getInitialShowroomTournamentId(),
  );
  const [directShowroomOpen, setDirectShowroomOpen] = useState<boolean>(() =>
    Boolean(getInitialShowroomTournamentId()),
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

  // Select default tournament from shared session cache
  useEffect(() => {
    if (!profile?.active || activeTournamentId || tournaments.length === 0) return;
    const preferred = tournaments.find((t) => t.status === 'EM_ANDAMENTO') || tournaments[0];
    setActiveTournamentId(preferred.id);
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
    return <LoginView />;
  }

  return (
    <AppShell activeTab={resolvedTab} onSelectTab={setActiveTab} navBadges={navBadges}>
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
        />
      )}
      {resolvedTab === 'round-sync' && <RoundSyncAndBoardsView />}
      {resolvedTab === 'tournaments' && <TournamentsView />}
      {resolvedTab === 'history' && <ResultHistoryView />}
      {resolvedTab === 'arbiters' && <ArbitersView />}
      <ShowroomModal
        open={directShowroomOpen}
        onClose={() => {
          setDirectShowroomOpen(false);
          setDirectShowroomId('');
          clearShowroomUrlParam();
        }}
        allowSelection
        initialTournamentId={directShowroomId || undefined}
      />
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
