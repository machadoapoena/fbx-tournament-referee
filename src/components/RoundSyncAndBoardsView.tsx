import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  Printer,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTournamentData } from '../context/TournamentDataContext';
import {
  buildMatchArbiterFields,
  formatMatchArbitersLabel,
  getMatchAssignedArbiters,
  MAX_ARBITERS_PER_BOARD,
  toArbiterEntry,
} from '../lib/arbiterAssignments';
import { parsePairingsFromExcel } from '../lib/excelParser';
import { db } from '../lib/firebase';
import { formatReadableError, handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import { exportMatchSlipsPdf, exportPairingsWallSheetPdf } from '../lib/printPdf';
import {
  MATCH_STATUS_LABELS,
  ROLE_LABELS,
  type ImportedPairing,
  type ImportedPairingsResponse,
  type ImportedRoundLink,
  type MatchRecord,
  type PlayerRecord,
} from '../types/chessArbiter';
import { FederationBadge } from './FederationBadge';

function normalizeNameForMatch(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function RoundSyncAndBoardsView() {
  const { user, profile, authReady } = useAuth();
  const canManage =
    profile?.role === 'ADMINISTRADOR' || profile?.role === 'ARBITRO_PRINCIPAL';
  const {
    tournaments,
    arbiters: allArbiters,
    loadingTournaments,
    loadingArbiters,
    tournamentsError,
    arbitersError,
  } = useTournamentData();
  const arbiters = useMemo(() => allArbiters.filter((a) => a.active), [allArbiters]);
  const loadingInitial = loadingTournaments || loadingArbiters;

  const [selectedTournamentId, setSelectedTournamentId] = useState('');
  const [selectedRound, setSelectedRound] = useState(1);

  const playersCacheRef = useRef<Map<string, PlayerRecord[]>>(new Map());
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [matchesLoading, setMatchesLoading] = useState(false);

  // Sync Preview State
  const [fetchingPairings, setFetchingPairings] = useState(false);
  const [syncingToDb, setSyncingToDb] = useState(false);
  const [discoveredRounds, setDiscoveredRounds] = useState<ImportedRoundLink[]>([]);
  const [previewPairings, setPreviewPairings] = useState<ImportedPairing[] | null>(null);
  const [previewRoundInfo, setPreviewRoundInfo] = useState<string>('');
  const [previewSourceLabel, setPreviewSourceLabel] = useState<string>('');

  // Distribution State
  const [rangeStart, setRangeStart] = useState(1);
  const [rangeEnd, setRangeEnd] = useState(10);
  const [rangeArbiterId, setRangeArbiterId] = useState('');
  const [appendOnRangeAssign, setAppendOnRangeAssign] = useState(true);
  const [assigningRange, setAssigningRange] = useState(false);

  const [feedback, setFeedback] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  const [printMenuOpen, setPrintMenuOpen] = useState(false);
  const printMenuRef = useRef<HTMLDivElement | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!printMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (printMenuRef.current && !printMenuRef.current.contains(e.target as Node)) {
        setPrintMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPrintMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [printMenuOpen]);

  const selectedTournament = useMemo(
    () => tournaments.find((t) => t.id === selectedTournamentId) || null,
    [tournaments, selectedTournamentId],
  );

  // Select default tournament once shared list is available and clear/reassign if deleted
  useEffect(() => {
    const validIds = new Set(tournaments.map((t) => t.id));
    for (const cachedId of playersCacheRef.current.keys()) {
      if (!validIds.has(cachedId)) {
        playersCacheRef.current.delete(cachedId);
      }
    }
    if (tournaments.length === 0) {
      if (selectedTournamentId) {
        setSelectedTournamentId('');
      }
      return;
    }
    if (!selectedTournamentId || !validIds.has(selectedTournamentId)) {
      const preferred = tournaments.find((t) => t.status === 'EM_ANDAMENTO') || tournaments[0];
      setSelectedTournamentId(preferred.id);
      setSelectedRound(1);
    }
  }, [tournaments, selectedTournamentId]);

  useEffect(() => {
    const errText = tournamentsError || arbitersError;
    if (errText) {
      setFeedback({ type: 'error', text: errText });
    }
  }, [tournamentsError, arbitersError]);

  // Reset preview when switching tournaments (players are lazy-loaded only on sync)
  useEffect(() => {
    setPreviewPairings(null);
    setDiscoveredRounds([]);
  }, [selectedTournamentId]);

  const ensurePlayersLoaded = useCallback(async (tournamentId: string): Promise<PlayerRecord[]> => {
    if (!tournamentId) return [];
    const cached = playersCacheRef.current.get(tournamentId);
    if (cached) return cached;

    try {
      const snap = await getDocs(
        query(
          collection(db, 'tournaments', tournamentId, 'players'),
          orderBy('startNumber', 'asc'),
          limit(500),
        ),
      );
      const list = snap.docs.map((d) => ({
        ...(d.data() as Omit<PlayerRecord, 'id'>),
        id: d.id,
      }));
      playersCacheRef.current.set(tournamentId, list);
      return list;
    } catch {
      return [];
    }
  }, []);

  // Real-time listener on matches for selected tournament & round
  useEffect(() => {
    if (!authReady || !user || !canManage || !selectedTournamentId) {
      setMatches([]);
      return;
    }

    setMatchesLoading(true);
    const path = `tournaments/${selectedTournamentId}/matches`;
    const q = query(
      collection(db, 'tournaments', selectedTournamentId, 'matches'),
      where('roundNumber', '==', selectedRound),
      limit(300),
    );

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<MatchRecord, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => a.boardNumber - b.boardNumber);
        setMatches(rows);
        setMatchesLoading(false);
        if (rows.length > 0) {
          setRangeStart(1);
          setRangeEnd(rows[rows.length - 1].boardNumber);
        }
      },
      (err) => {
        setMatchesLoading(false);
        try {
          handleFirestoreError(err, OperationType.LIST, path);
        } catch (wrapped) {
          setFeedback({
            type: 'error',
            text: formatReadableError(wrapped, 'Erro ao acompanhar mesas da rodada.'),
          });
        }
      },
    );

    return unsubscribe;
  }, [authReady, user, canManage, selectedTournamentId, selectedRound]);

  const roundOptions = useMemo(() => {
    if (!selectedTournament) return [];
    const count = Math.max(selectedTournament.roundsCount || 6, discoveredRounds.length, 1);
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [selectedTournament, discoveredRounds.length]);

  useEffect(() => {
    if (!selectedTournament) return;
    const maxRounds = Math.max(selectedTournament.roundsCount || 6, discoveredRounds.length, 1);
    if (selectedRound > maxRounds) {
      setSelectedRound(1);
    }
  }, [selectedTournament, discoveredRounds.length, selectedRound]);

  const handleFetchFromChessResults = async (targetRound = selectedRound) => {
    if (!selectedTournament?.chessResultsUrl) {
      setFeedback({
        type: 'warning',
        text: 'Este torneio não possui um link do Chess-Results cadastrado. Use a importação via Excel.',
      });
      return;
    }

    setFetchingPairings(true);
    setFeedback(null);
    void ensurePlayersLoaded(selectedTournament.id);

    try {
      const response = await fetch('/api/chess-results/pairings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: selectedTournament.chessResultsUrl,
          roundNumber: targetRound,
          forceRefresh: true,
        }),
      });

      const data = (await response.json()) as Partial<ImportedPairingsResponse> & {
        error?: string;
        fallbackHint?: string;
      };

      if (!response.ok || !data.pairings) {
        const msg = data.error || 'Falha ao consultar emparceiramentos no Chess-Results.';
        setFeedback({
          type: 'error',
          text: data.fallbackHint ? `${msg} ${data.fallbackHint}` : msg,
        });
        return;
      }

      if (data.rounds && data.rounds.length > 0) {
        setDiscoveredRounds(data.rounds);
      }

      setPreviewPairings(data.pairings);
      setPreviewRoundInfo(data.roundInfo || `Rodada ${targetRound}`);
      setPreviewSourceLabel('Chess-Results');

      if (data.pairings.length === 0) {
        setFeedback({
          type: 'warning',
          text: `Nenhuma mesa publicada ainda para a Rodada ${targetRound} no Chess-Results.`,
        });
      }
    } catch {
      setFeedback({
        type: 'error',
        text: 'Erro de comunicação ao consultar o Chess-Results. Você pode importar os emparceiramentos por planilha Excel.',
      });
    } finally {
      setFetchingPairings(false);
    }
  };

  const handleExcelPairingsUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFeedback(null);
    if (selectedTournamentId) {
      void ensurePlayersLoaded(selectedTournamentId);
    }
    try {
      const pairings = await parsePairingsFromExcel(file);
      setPreviewPairings(pairings);
      setPreviewRoundInfo(`Rodada ${selectedRound} (via planilha ${file.name})`);
      setPreviewSourceLabel('Excel');
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao ler a planilha de emparceiramento.',
      });
    }
  };

  const resolvePlayerMatch = useCallback(
    (playerList: PlayerRecord[], startNumber: number, name: string) => {
      if (startNumber > 0) {
        const byStart = playerList.find((p) => p.startNumber === startNumber);
        if (byStart) return byStart;
      }
      const norm = normalizeNameForMatch(name);
      if (!norm || norm === 'bye') return undefined;
      return playerList.find((p) => normalizeNameForMatch(p.name) === norm);
    },
    [],
  );

  const handleConfirmSync = async () => {
    if (!user || !profile || !selectedTournament || !previewPairings || previewPairings.length === 0) {
      return;
    }

    setSyncingToDb(true);
    setFeedback(null);

    try {
      const tournamentPlayers = await ensurePlayersLoaded(selectedTournament.id);
      const existingById = new Map(matches.map((m) => [m.id, m]));
      let inserted = 0;
      let updated = 0;
      let ignored = 0;

      // Batch writes (<= 400 ops)
      const ops: Array<{
        type: 'create' | 'update' | 'history';
        matchId: string;
        data: Record<string, unknown>;
      }> = [];

      for (const pairing of previewPairings) {
        const matchId = `r${selectedRound}_b${pairing.boardNumber}`;
        const existing = existingById.get(matchId);

        const whitePlayer = resolvePlayerMatch(
          tournamentPlayers,
          pairing.whiteStartNumber,
          pairing.whiteName,
        );
        const blackPlayer = resolvePlayerMatch(
          tournamentPlayers,
          pairing.blackStartNumber,
          pairing.blackName,
        );

        const resolvedWhiteStartNumber = Math.round(
          pairing.whiteStartNumber || whitePlayer?.startNumber || 0,
        );
        const resolvedBlackStartNumber = Math.round(
          pairing.blackStartNumber || blackPlayer?.startNumber || 0,
        );

        const whiteFields = {
          ...(whitePlayer?.id ? { whitePlayerId: whitePlayer.id } : {}),
          ...(resolvedWhiteStartNumber >= 1 && resolvedWhiteStartNumber <= 5000
            ? { whiteStartNumber: resolvedWhiteStartNumber }
            : {}),
          whitePlayerName: pairing.whiteName.slice(0, 160),
          ...(pairing.whiteTitle || whitePlayer?.title
            ? { whiteTitle: (pairing.whiteTitle || whitePlayer?.title || '').slice(0, 16) }
            : {}),
          ...(whitePlayer?.fideId ? { whiteFideId: whitePlayer.fideId.slice(0, 24) } : {}),
          ...(whitePlayer?.federation
            ? { whiteFederation: whitePlayer.federation.trim().toUpperCase().slice(0, 10) }
            : {}),
          whiteRating: Math.max(0, Math.min(4000, pairing.whiteRating || whitePlayer?.rating || 0)),
        };

        const blackFields = {
          ...(blackPlayer?.id ? { blackPlayerId: blackPlayer.id } : {}),
          ...(resolvedBlackStartNumber >= 1 && resolvedBlackStartNumber <= 5000
            ? { blackStartNumber: resolvedBlackStartNumber }
            : {}),
          blackPlayerName: pairing.blackName.slice(0, 160),
          ...(pairing.blackTitle || blackPlayer?.title
            ? { blackTitle: (pairing.blackTitle || blackPlayer?.title || '').slice(0, 16) }
            : {}),
          ...(blackPlayer?.fideId ? { blackFideId: blackPlayer.fideId.slice(0, 24) } : {}),
          ...(blackPlayer?.federation
            ? { blackFederation: blackPlayer.federation.trim().toUpperCase().slice(0, 10) }
            : {}),
          blackRating: Math.max(0, Math.min(4000, pairing.blackRating || blackPlayer?.rating || 0)),
        };

        if (!existing) {
          inserted += 1;
          ops.push({
            type: 'create',
            matchId,
            data: {
              id: matchId,
              tournamentId: selectedTournament.id,
              roundNumber: selectedRound,
              boardNumber: pairing.boardNumber,
              ...whiteFields,
              ...blackFields,
              ...(pairing.chessResultsResult
                ? { chessResultsResult: pairing.chessResultsResult.slice(0, 32) }
                : {}),
              status: 'PENDENTE',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
          });
          continue;
        }

        // CRITICAL §7 RULE: Never overwrite approved matches!
        if (existing.status === 'APROVADO') {
          ignored += 1;
          continue;
        }

        const pairingChanged =
          existing.whitePlayerName !== whiteFields.whitePlayerName ||
          existing.blackPlayerName !== blackFields.blackPlayerName;
        const federationChanged =
          (existing.whiteFederation || '') !== (whiteFields.whiteFederation || '') ||
          (existing.blackFederation || '') !== (blackFields.blackFederation || '');
        const startNumberChanged =
          (existing.whiteStartNumber || 0) !== (whiteFields.whiteStartNumber || 0) ||
          (existing.blackStartNumber || 0) !== (blackFields.blackStartNumber || 0);
        const publishedResultChanged =
          (existing.chessResultsResult || '') !== (pairing.chessResultsResult || '');

        if (!pairingChanged && !publishedResultChanged && !federationChanged && !startNumberChanged) {
          ignored += 1;
          continue;
        }

        updated += 1;
        // Preserve submittedResult, status, and assignedArbiter!
        ops.push({
          type: 'update',
          matchId,
          data: {
            ...whiteFields,
            ...blackFields,
            ...(pairing.chessResultsResult
              ? { chessResultsResult: pairing.chessResultsResult.slice(0, 32) }
              : {}),
            updatedAt: serverTimestamp(),
          },
        });

        if (pairingChanged && existing.submittedResult) {
          ops.push({
            type: 'history',
            matchId,
            data: {
              tournamentId: selectedTournament.id,
              roundNumber: selectedRound,
              boardNumber: pairing.boardNumber,
              matchId,
              previousResult: existing.submittedResult,
              newResult: existing.submittedResult,
              previousStatus: existing.status,
              newStatus: existing.status,
              changedBy: user.uid,
              changedByName: profile.displayName,
              changedByRole: profile.role,
              reason: `Emparceiramento alterado na ressincronização (${existing.whitePlayerName} x ${existing.blackPlayerName} -> ${whiteFields.whitePlayerName} x ${blackFields.blackPlayerName}).`.slice(
                0,
                300,
              ),
              createdAt: serverTimestamp(),
            },
          });
        }
      }

      const chunkSize = 350;
      for (let i = 0; i < ops.length; i += chunkSize) {
        const chunk = ops.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        for (const op of chunk) {
          if (op.type === 'create') {
            batch.set(
              doc(db, 'tournaments', selectedTournament.id, 'matches', op.matchId),
              op.data,
            );
          } else if (op.type === 'update') {
            batch.update(
              doc(db, 'tournaments', selectedTournament.id, 'matches', op.matchId),
              op.data,
            );
          } else {
            batch.set(
              doc(collection(db, 'tournaments', selectedTournament.id, 'result_history')),
              op.data,
            );
          }
        }
        await batch.commit();
      }

      // Upsert round metadata
      const roundDocId = `r_${selectedRound}`;
      const roundRef = doc(db, 'tournaments', selectedTournament.id, 'rounds', roundDocId);
      await setDoc(
        roundRef,
        {
          tournamentId: selectedTournament.id,
          roundNumber: selectedRound,
          label: `Rodada ${selectedRound}`,
          ...(selectedTournament.chessResultsUrl
            ? { chessResultsUrl: selectedTournament.chessResultsUrl }
            : {}),
          status: 'EM_ANDAMENTO',
          boardsCount: previewPairings.length,
          syncedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      if (profile.role === 'ADMINISTRADOR') {
        await setDoc(
          doc(collection(db, 'sync_logs')),
          {
            tournamentId: selectedTournament.id,
            sourceType: previewSourceLabel === 'Excel' ? 'EXCEL' : 'CHESS_RESULTS',
            ...(selectedTournament.chessResultsUrl
              ? { sourceUrl: selectedTournament.chessResultsUrl }
              : {}),
            status: 'SUCCESS',
            playersImported: previewPairings.length,
            roundsDetected: discoveredRounds.length || selectedRound,
            message: `Rodada ${selectedRound}: ${inserted} inseridas, ${updated} atualizadas, ${ignored} preservadas.`.slice(
              0,
              500,
            ),
            createdBy: user.uid,
            createdAt: serverTimestamp(),
          },
        );
      }

      setPreviewPairings(null);
      setFeedback({
        type: 'success',
        text: `Sincronização da Rodada ${selectedRound} concluída: ${inserted} mesas inseridas, ${updated} atualizadas e ${ignored} preservadas (já aprovadas ou sem alterações).`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Erro ao salvar os emparceiramentos no Firestore.'),
      });
    } finally {
      setSyncingToDb(false);
    }
  };

  const handleAssignRange = async () => {
    if (!selectedTournament || !rangeArbiterId || matches.length === 0) {
      setFeedback({
        type: 'warning',
        text: 'Selecione um árbitro e verifique se há mesas sincronizadas nesta rodada.',
      });
      return;
    }

    const arbiter = arbiters.find((a) => a.id === rangeArbiterId);
    if (!arbiter) return;

    const minB = Math.min(rangeStart, rangeEnd);
    const maxB = Math.max(rangeStart, rangeEnd);
    const targets = matches.filter((m) => m.boardNumber >= minB && m.boardNumber <= maxB);

    if (targets.length === 0) {
      setFeedback({
        type: 'warning',
        text: `Nenhuma mesa encontrada no intervalo ${minB} a ${maxB}.`,
      });
      return;
    }

    setAssigningRange(true);
    setFeedback(null);

    try {
      let skippedAtLimit = 0;
      const arbiterEntry = toArbiterEntry(arbiter);
      const updates: Array<{ matchId: string; fields: ReturnType<typeof buildMatchArbiterFields> }> = [];

      for (const m of targets) {
        const current = appendOnRangeAssign ? getMatchAssignedArbiters(m) : [];
        const alreadyAssigned = current.some((e) => e.id === arbiterEntry.id);
        if (!alreadyAssigned && current.length >= MAX_ARBITERS_PER_BOARD) {
          skippedAtLimit += 1;
          continue;
        }
        const nextEntries = alreadyAssigned ? current : [...current, arbiterEntry];
        updates.push({
          matchId: m.id,
          fields: buildMatchArbiterFields(nextEntries),
        });
      }

      const chunkSize = 350;
      for (let i = 0; i < updates.length; i += chunkSize) {
        const batch = writeBatch(db);
        for (const item of updates.slice(i, i + chunkSize)) {
          batch.update(doc(db, 'tournaments', selectedTournament.id, 'matches', item.matchId), {
            ...item.fields,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }

      const actionDesc = appendOnRangeAssign
        ? `adicionado às mesas ${minB} a ${maxB}`
        : `definido como responsável nas mesas ${minB} a ${maxB}`;
      const limitNote =
        skippedAtLimit > 0
          ? ` (${skippedAtLimit} mesa(s) já atingiram o limite de ${MAX_ARBITERS_PER_BOARD} árbitros).`
          : '';
      const loginNote = !arbiter.linkedUid
        ? ' Observação: este árbitro ainda não fez o 1º login; assim que entrar, o vínculo de UID será ativado.'
        : '';

      setFeedback({
        type: arbiter.linkedUid && skippedAtLimit === 0 ? 'success' : 'warning',
        text: `${arbiter.fullName} ${actionDesc}.${limitNote}${loginNote}`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Não foi possível distribuir as mesas.'),
      });
    } finally {
      setAssigningRange(false);
    }
  };

  const handleAddArbiterToBoard = async (match: MatchRecord, arbiterId: string) => {
    if (!selectedTournament || !arbiterId) return;
    const arbiter = arbiters.find((a) => a.id === arbiterId);
    if (!arbiter) return;

    const current = getMatchAssignedArbiters(match);
    if (current.some((e) => e.id === arbiter.id)) return;
    if (current.length >= MAX_ARBITERS_PER_BOARD) {
      setFeedback({
        type: 'warning',
        text: `A mesa ${match.boardNumber} já atingiu o limite de ${MAX_ARBITERS_PER_BOARD} árbitros.`,
      });
      return;
    }

    const fields = buildMatchArbiterFields([...current, toArbiterEntry(arbiter)]);
    try {
      await writeBatch(db)
        .update(doc(db, 'tournaments', selectedTournament.id, 'matches', match.id), {
          ...fields,
          updatedAt: serverTimestamp(),
        })
        .commit();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, `Erro ao atribuir árbitro à mesa ${match.boardNumber}.`),
      });
    }
  };

  const handleRemoveArbiterFromBoard = async (match: MatchRecord, arbiterId: string) => {
    if (!selectedTournament) return;
    const next = getMatchAssignedArbiters(match).filter((e) => e.id !== arbiterId);
    const fields = buildMatchArbiterFields(next);
    try {
      await writeBatch(db)
        .update(doc(db, 'tournaments', selectedTournament.id, 'matches', match.id), {
          ...fields,
          updatedAt: serverTimestamp(),
        })
        .commit();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, `Erro ao remover árbitro da mesa ${match.boardNumber}.`),
      });
    }
  };

  const handlePrintPairings = async () => {
    setPrintMenuOpen(false);
    if (matches.length === 0) return;
    const { count } = await exportPairingsWallSheetPdf({
      tournament: selectedTournament,
      roundNumber: selectedRound,
      matches,
    });
    setFeedback({
      type: 'success',
      text: `Folha de emparceiramento da Rodada ${selectedRound} gerada em PDF (${count} mesa(s)).`,
    });
  };

  const handlePrintMatchSlips = async (onlySelectedRange = false) => {
    setPrintMenuOpen(false);
    if (matches.length === 0) return;
    const minB = Math.min(rangeStart, rangeEnd);
    const maxB = Math.max(rangeStart, rangeEnd);
    const targetMatches = onlySelectedRange
      ? matches.filter((m) => m.boardNumber >= minB && m.boardNumber <= maxB)
      : matches;

    const { count } = await exportMatchSlipsPdf({
      tournament: selectedTournament,
      roundNumber: selectedRound,
      matches: targetMatches,
      rangeSuffix: onlySelectedRange ? `mesas_${minB}_a_${maxB}` : undefined,
    });

    if (count === 0) {
      setFeedback({
        type: 'warning',
        text: 'Nenhuma partida jogável encontrada para gerar súmulas (mesas apenas com BYE são ignoradas).',
      });
      return;
    }

    setFeedback({
      type: 'success',
      text: onlySelectedRange
        ? `Súmulas em PDF geradas para ${count} mesa(s) no intervalo ${minB} a ${maxB}.`
        : `Súmulas em PDF geradas para ${count} mesa(s) da Rodada ${selectedRound} (4 por folha A4).`,
    });
  };

  if (!canManage) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 max-w-2xl">
        <h2 className="font-display text-lg font-semibold">Acesso restrito</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
          A sincronização de rodadas e distribuição de mesas é restrita ao Administrador e ao Árbitro Principal.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
            Sincronização de Rodadas e Distribuição de Mesas
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Busque os emparceiramentos do Chess-Results (ou Excel) de forma idempotente e distribua as mesas entre os árbitros.
          </p>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-start justify-between gap-3 p-3.5 rounded-lg border text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
              : feedback.type === 'warning'
                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200'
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

      {/* Tournament & Round Selector + Sync Actions */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-end gap-3">
          <div className="flex-1 min-w-0 space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Torneio
            </label>
            <select
              disabled={loadingInitial || tournaments.length === 0}
              value={selectedTournamentId}
              onChange={(e) => setSelectedTournamentId(e.target.value)}
              className="w-full h-[38px] px-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              {tournaments.length === 0 && <option value="">Nenhum torneio cadastrado</option>}
              {tournaments.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div className="w-full md:w-36 shrink-0 space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Rodada
            </label>
            <select
              disabled={!selectedTournament}
              value={selectedTournament ? selectedRound : ''}
              onChange={(e) => {
                setSelectedRound(Number(e.target.value));
                setPreviewPairings(null);
              }}
              className="w-full h-[38px] px-3 py-1.5 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 disabled:opacity-60"
            >
              {roundOptions.length === 0 && <option value="">—</option>}
              {roundOptions.map((r) => (
                <option key={r} value={r}>
                  Rodada {r}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!selectedTournament || fetchingPairings}
              onClick={() => void handleFetchFromChessResults(selectedRound)}
              title="Sincronizar emparceiramento do Chess-Results"
              className="h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${fetchingPairings ? 'animate-spin' : ''}`} />
              {fetchingPairings ? 'Consultando...' : 'Sincronizar'}
            </button>

            <input
              ref={excelInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => void handleExcelPairingsUpload(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={!selectedTournament}
              onClick={() => excelInputRef.current?.click()}
              className="h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Planilha Excel
            </button>
          </div>
        </div>

        {discoveredRounds.length > 0 && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Rodadas encontradas no Chess-Results:
            </span>
            {discoveredRounds.map((r) => (
              <button
                key={r.roundNumber}
                type="button"
                onClick={() => {
                  setSelectedRound(r.roundNumber);
                  void handleFetchFromChessResults(r.roundNumber);
                }}
                className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors cursor-pointer ${
                  selectedRound === r.roundNumber
                    ? 'bg-[#0F1E36] text-white border-[#0F1E36] dark:bg-slate-100 dark:text-slate-900'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                Rodada {r.roundNumber}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Sync Preview Modal/Card */}
      {previewPairings && (
        <div className="bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 bg-amber-50/70 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Prévia de importação · {previewRoundInfo}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Fonte: {previewSourceLabel} · {previewPairings.length} mesas encontradas. Resultados já aprovados ou enviados pelos árbitros não serão apagados.
              </p>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setPreviewPairings(null)}
                className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
              >
                Descartar
              </button>
              <button
                type="button"
                disabled={syncingToDb || previewPairings.length === 0}
                onClick={() => void handleConfirmSync()}
                className="min-h-[38px] inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-60 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                {syncingToDb ? 'Sincronizando...' : 'Confirmar importação no Firestore'}
              </button>
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 sticky top-0 text-slate-500">
                <tr>
                  <th className="py-2 px-4">Mesa</th>
                  <th className="py-2 px-4">Brancas</th>
                  <th className="py-2 px-4">Negras</th>
                  <th className="py-2 px-4 text-right">Publicado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {previewPairings.map((p) => (
                  <tr key={p.boardNumber}>
                    <td className="py-2 px-4 font-mono tabular-nums font-semibold">
                      {String(p.boardNumber).padStart(2, '0')}
                    </td>
                    <td className="py-2 px-4">
                      {p.whiteTitle ? <span className="font-mono text-slate-500 mr-1">{p.whiteTitle}</span> : null}
                      <span className="font-medium text-slate-900 dark:text-slate-100">{p.whiteName}</span>
                    </td>
                    <td className="py-2 px-4">
                      {p.blackTitle ? <span className="font-mono text-slate-500 mr-1">{p.blackTitle}</span> : null}
                      <span className="font-medium text-slate-900 dark:text-slate-100">{p.blackName}</span>
                    </td>
                    <td className="py-2 px-4 font-mono tabular-nums text-right text-slate-600 dark:text-slate-300">
                      {p.chessResultsResult || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Range Distribution Bar (§8) */}
      {matches.length > 0 && canManage && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-500" />
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Distribuição rápida por intervalo de mesas (Rodada {selectedRound})
            </h2>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-2 space-y-1">
              <label className="block text-xs text-slate-500 dark:text-slate-400">Mesa inicial</label>
              <input
                type="number"
                min={1}
                max={2500}
                value={rangeStart}
                onChange={(e) => setRangeStart(parseInt(e.target.value, 10) || 1)}
                className="w-full min-h-[40px] px-3 py-1.5 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <label className="block text-xs text-slate-500 dark:text-slate-400">Mesa final</label>
              <input
                type="number"
                min={1}
                max={2500}
                value={rangeEnd}
                onChange={(e) => setRangeEnd(parseInt(e.target.value, 10) || 1)}
                className="w-full min-h-[40px] px-3 py-1.5 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="col-span-2 sm:col-span-5 space-y-1">
              <label className="block text-xs text-slate-500 dark:text-slate-400">Árbitro responsável</label>
              <select
                value={rangeArbiterId}
                onChange={(e) => setRangeArbiterId(e.target.value)}
                className="w-full min-h-[40px] px-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                <option value="">Selecionar árbitro...</option>
                {arbiters.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.fullName} ({ROLE_LABELS[a.role]}){!a.linkedUid ? ' · sem 1º login' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-2 sm:col-span-3">
              <button
                type="button"
                disabled={assigningRange || !rangeArbiterId}
                onClick={() => void handleAssignRange()}
                className="w-full min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {assigningRange
                  ? 'Aplicando...'
                  : appendOnRangeAssign
                    ? 'Adicionar ao intervalo'
                    : 'Substituir no intervalo'}
              </button>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={appendOnRangeAssign}
              onChange={(e) => setAppendOnRangeAssign(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
            />
            <span>
              Manter árbitros já atribuídos nas mesas (permite mais de um árbitro na mesma mesa)
            </span>
          </label>
        </div>
      )}

      {/* Matches List for Board Assignment */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Mesas da Rodada {selectedRound} ({matches.length})
          </h2>

          {matches.length > 0 && (
            <div ref={printMenuRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={printMenuOpen}
                onClick={() => setPrintMenuOpen((prev) => !prev)}
                className="min-h-[38px] inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer transition-colors"
              >
                <Printer className="w-4 h-4" />
                <span>Imprimir emparceiramento / súmulas</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${
                    printMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {printMenuOpen && (
                <div
                  role="menu"
                  aria-label="Opções de impressão em PDF"
                  className="absolute right-0 mt-1.5 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg p-1.5 z-30"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handlePrintPairings()}
                    className="w-full min-h-[38px] flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer text-left"
                  >
                    <FileText className="w-4 h-4 text-[#0F1E36] dark:text-slate-300 shrink-0" />
                    <span>Folha de Emparceiramento (Mural PDF)</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handlePrintMatchSlips(false)}
                    className="w-full min-h-[38px] flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer text-left"
                  >
                    <Printer className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Súmulas de Todas as Mesas (PDF)</span>
                  </button>
                  {(Math.min(rangeStart, rangeEnd) > 1 ||
                    Math.max(rangeStart, rangeEnd) < matches[matches.length - 1].boardNumber) && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handlePrintMatchSlips(true)}
                      className="w-full min-h-[38px] flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer text-left"
                    >
                      <Printer className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span>
                        Súmulas Mesas {Math.min(rangeStart, rangeEnd)} a{' '}
                        {Math.max(rangeStart, rangeEnd)} (PDF)
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {matchesLoading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((r) => (
              <div key={r} className="h-10 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
            ))}
          </div>
        ) : matches.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Nenhuma mesa sincronizada na Rodada {selectedRound}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Clique em <strong>Sincronizar</strong> (Chess-Results) ou envie uma planilha Excel acima para importar os emparceiramentos desta rodada.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50/70 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Mesa</th>
                  <th className="py-3 px-4">Brancas</th>
                  <th className="py-3 px-4">Negras</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Árbitros atribuídos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {matches.map((m) => {
                  const assignedList = getMatchAssignedArbiters(m);
                  const availableArbiters = arbiters.filter(
                    (a) => !assignedList.some((entry) => entry.id === a.id),
                  );
                  return (
                    <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-mono tabular-nums font-semibold">
                        {String(m.boardNumber).padStart(2, '0')}
                      </td>
                      <td className="py-3 px-4">
                        <div className="inline-flex items-center gap-1.5 flex-wrap">
                          {m.whiteFederation && (
                            <FederationBadge code={m.whiteFederation} showCode={false} size="xs" />
                          )}
                          {m.whiteTitle ? (
                            <span className="font-mono text-xs text-slate-500">{m.whiteTitle}</span>
                          ) : null}
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {m.whitePlayerName}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="inline-flex items-center gap-1.5 flex-wrap">
                          {m.blackFederation && (
                            <FederationBadge code={m.blackFederation} showCode={false} size="xs" />
                          )}
                          {m.blackTitle ? (
                            <span className="font-mono text-xs text-slate-500">{m.blackTitle}</span>
                          ) : null}
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {m.blackPlayerName}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                        {MATCH_STATUS_LABELS[m.status]}
                        {m.submittedResult ? (
                          <span className="font-mono font-semibold ml-1.5 text-slate-900 dark:text-slate-100">
                            ({m.submittedResult})
                          </span>
                        ) : null}
                      </td>
                      <td className="py-3 px-4">
                        {canManage ? (
                          <div className="space-y-1.5 min-w-[200px] max-w-[280px]">
                            {assignedList.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {assignedList.map((entry) => (
                                  <span
                                    key={entry.id}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
                                  >
                                    <span className="truncate max-w-[140px]">{entry.name}</span>
                                    <button
                                      type="button"
                                      onClick={() => void handleRemoveArbiterFromBoard(m, entry.id)}
                                      title={`Remover ${entry.name} da mesa ${m.boardNumber}`}
                                      aria-label={`Remover ${entry.name} da mesa ${m.boardNumber}`}
                                      className="text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </span>
                                ))}
                              </div>
                            )}
                            {assignedList.length < MAX_ARBITERS_PER_BOARD &&
                              availableArbiters.length > 0 && (
                                <select
                                  value=""
                                  onChange={(e) => {
                                    const nextId = e.target.value;
                                    if (nextId) {
                                      void handleAddArbiterToBoard(m, nextId);
                                    }
                                  }}
                                  className="w-full min-h-[34px] px-2.5 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                                >
                                  <option value="">
                                    {assignedList.length === 0
                                      ? 'Atribuir árbitro...'
                                      : '+ Adicionar árbitro...'}
                                  </option>
                                  {availableArbiters.map((a) => (
                                    <option key={a.id} value={a.id}>
                                      {a.fullName}
                                      {a.role === 'ARBITRO_AUXILIAR' && a.canAccessAllBoards
                                        ? ' · todas as mesas'
                                        : ''}
                                      {!a.linkedUid ? ' · sem 1º login' : ''}
                                    </option>
                                  ))}
                                </select>
                              )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-600 dark:text-slate-300">
                            {formatMatchArbitersLabel(m) || 'Não atribuída'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
