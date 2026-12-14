/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { AppShell, type ActiveTab } from './components/AppShell';
import { ArbiterBoardsView } from './components/ArbiterBoardsView';
import { ArbitersView } from './components/ArbitersView';
import { ChiefArbiterPanelView } from './components/ChiefArbiterPanelView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginView } from './components/LoginView';
import { ResultHistoryView } from './components/ResultHistoryView';
import { RoundSyncAndBoardsView } from './components/RoundSyncAndBoardsView';
import { TournamentsView } from './components/TournamentsView';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';

function ChessArbiterContent() {
  const { user, profile, authReady, profileLoading, profileError } = useAuth();
  const [activeTab, setActiveTab] = useState<ActiveTab | null>(null);

  useEffect(() => {
    if (!profile) {
      setActiveTab(null);
      return;
    }
    setActiveTab((prev) => {
      if (prev) return prev;
      if (profile.role === 'ARBITRO_AUXILIAR') return 'my-boards';
      if (profile.role === 'ARBITRO_PRINCIPAL') return 'chief-panel';
      return 'chief-panel';
    });
  }, [profile]);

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

  const isAdmin = profile.role === 'ADMINISTRADOR';
  const isChief = profile.role === 'ARBITRO_PRINCIPAL';

  let resolvedTab: ActiveTab = activeTab || (isAdmin || isChief ? 'chief-panel' : 'my-boards');
  if (resolvedTab === 'arbiters' && !isAdmin) resolvedTab = 'my-boards';
  if (
    (resolvedTab === 'chief-panel' || resolvedTab === 'round-sync' || resolvedTab === 'history') &&
    !isAdmin &&
    !isChief
  ) {
    resolvedTab = 'my-boards';
  }

  return (
    <AppShell activeTab={resolvedTab} onSelectTab={setActiveTab}>
      {resolvedTab === 'chief-panel' && <ChiefArbiterPanelView />}
      {resolvedTab === 'my-boards' && <ArbiterBoardsView />}
      {resolvedTab === 'round-sync' && <RoundSyncAndBoardsView />}
      {resolvedTab === 'tournaments' && <TournamentsView />}
      {resolvedTab === 'history' && <ResultHistoryView />}
      {resolvedTab === 'arbiters' && <ArbitersView />}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <ChessArbiterContent />
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
