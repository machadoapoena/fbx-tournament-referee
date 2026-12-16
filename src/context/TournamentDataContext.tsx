import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { db } from '../lib/firebase';
import { formatReadableError, handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import type { ArbiterRecord, TournamentRecord } from '../types/chessArbiter';

interface TournamentDataContextValue {
  tournaments: TournamentRecord[];
  setTournaments: React.Dispatch<React.SetStateAction<TournamentRecord[]>>;
  loadingTournaments: boolean;
  tournamentsError: string | null;
  refreshTournaments: () => Promise<TournamentRecord[]>;
  arbiters: ArbiterRecord[];
  setArbiters: React.Dispatch<React.SetStateAction<ArbiterRecord[]>>;
  loadingArbiters: boolean;
  arbitersError: string | null;
  refreshArbiters: () => Promise<ArbiterRecord[]>;
}

const TournamentDataContext = createContext<TournamentDataContextValue | undefined>(undefined);

export function TournamentDataProvider({ children }: { children: React.ReactNode }) {
  const { user, profile, authReady } = useAuth();
  const isVerifiedActive = Boolean(authReady && user && user.emailVerified && profile?.active);
  const canManage =
    profile?.role === 'ADMINISTRADOR' || profile?.role === 'ARBITRO_PRINCIPAL';

  const [tournaments, setTournaments] = useState<TournamentRecord[]>([]);
  const [loadingTournaments, setLoadingTournaments] = useState(false);
  const [tournamentsError, setTournamentsError] = useState<string | null>(null);
  const tournamentsLoadedForUidRef = useRef<string | null>(null);

  const [arbiters, setArbiters] = useState<ArbiterRecord[]>([]);
  const [loadingArbiters, setLoadingArbiters] = useState(false);
  const [arbitersError, setArbitersError] = useState<string | null>(null);
  const arbitersLoadedForUidRef = useRef<string | null>(null);

  const refreshTournaments = useCallback(async (): Promise<TournamentRecord[]> => {
    if (!isVerifiedActive || !user) {
      setTournaments([]);
      setLoadingTournaments(false);
      return [];
    }
    setLoadingTournaments(true);
    setTournamentsError(null);
    try {
      const snap = await getDocs(
        query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'), limit(100)),
      );
      const list = snap.docs.map((d) => ({
        ...(d.data() as Omit<TournamentRecord, 'id'>),
        id: d.id,
      }));
      tournamentsLoadedForUidRef.current = user.uid;
      setTournaments(list);
      return list;
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.LIST, 'tournaments');
      } catch (wrapped) {
        setTournamentsError(
          formatReadableError(wrapped, 'Erro ao carregar torneios cadastrados.'),
        );
      }
      return [];
    } finally {
      setLoadingTournaments(false);
    }
  }, [isVerifiedActive, user]);

  const refreshArbiters = useCallback(async (): Promise<ArbiterRecord[]> => {
    if (!isVerifiedActive || !user || !canManage) {
      setArbiters([]);
      setLoadingArbiters(false);
      return [];
    }
    setLoadingArbiters(true);
    setArbitersError(null);
    try {
      const snap = await getDocs(
        query(collection(db, 'arbiters'), orderBy('fullName', 'asc'), limit(200)),
      );
      const list = snap.docs.map((d) => ({
        ...(d.data() as Omit<ArbiterRecord, 'id'>),
        id: d.id,
      }));
      arbitersLoadedForUidRef.current = user.uid;
      setArbiters(list);
      return list;
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.LIST, 'arbiters');
      } catch (wrapped) {
        setArbitersError(
          formatReadableError(wrapped, 'Erro ao carregar a lista de árbitros.'),
        );
      }
      return [];
    } finally {
      setLoadingArbiters(false);
    }
  }, [isVerifiedActive, user, canManage]);

  // Load tournaments once per authenticated session
  useEffect(() => {
    if (!isVerifiedActive || !user) {
      tournamentsLoadedForUidRef.current = null;
      setTournaments([]);
      setLoadingTournaments(false);
      setTournamentsError(null);
      return;
    }
    if (tournamentsLoadedForUidRef.current === user.uid) return;
    void refreshTournaments();
  }, [isVerifiedActive, user, refreshTournaments]);

  // Load arbiters once per authenticated session (Admin / Chief Arbiter only)
  useEffect(() => {
    if (!isVerifiedActive || !user || !canManage) {
      arbitersLoadedForUidRef.current = null;
      setArbiters([]);
      setLoadingArbiters(false);
      setArbitersError(null);
      return;
    }
    if (arbitersLoadedForUidRef.current === user.uid) return;
    void refreshArbiters();
  }, [isVerifiedActive, user, canManage, refreshArbiters]);

  return (
    <TournamentDataContext.Provider
      value={{
        tournaments,
        setTournaments,
        loadingTournaments,
        tournamentsError,
        refreshTournaments,
        arbiters,
        setArbiters,
        loadingArbiters,
        arbitersError,
        refreshArbiters,
      }}
    >
      {children}
    </TournamentDataContext.Provider>
  );
}

export function useTournamentData(): TournamentDataContextValue {
  const ctx = useContext(TournamentDataContext);
  if (!ctx) {
    throw new Error('useTournamentData deve ser usado dentro de TournamentDataProvider');
  }
  return ctx;
}
