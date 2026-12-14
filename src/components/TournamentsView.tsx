import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  Globe,
  MapPin,
  Plus,
  Search,
  Trash2,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { parsePlayersFromExcel } from '../lib/excelParser';
import { db } from '../lib/firebase';
import { formatReadableError, handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import {
  TOURNAMENT_STATUS_LABELS,
  type ArbiterRecord,
  type ImportedRoundLink,
  type ImportedTournamentResponse,
  type ImportSource,
  type PlayerDraft,
  type PlayerRecord,
  type TournamentRecord,
  type TournamentStatus,
} from '../types/chessArbiter';

const TEST_CHESS_RESULTS_URL = 'https://s1.chess-results.com/tnr1538416.aspx?lan=1';

interface TournamentFormState {
  name: string;
  chessResultsUrl: string;
  location: string;
  startDate: string;
  endDate: string;
  chiefArbiterId: string;
  chiefArbiterName: string;
  status: TournamentStatus;
  roundsCount: number;
  playersCount: number;
  organizer: string;
  timeControl: string;
  importSource: ImportSource;
}

const EMPTY_FORM: TournamentFormState = {
  name: '',
  chessResultsUrl: '',
  location: '',
  startDate: '',
  endDate: '',
  chiefArbiterId: '',
  chiefArbiterName: '',
  status: 'PLANEJADO',
  roundsCount: 6,
  playersCount: 0,
  organizer: '',
  timeControl: '',
  importSource: 'MANUAL',
};

const STATUS_TEXT_CLASS: Record<TournamentStatus, string> = {
  PLANEJADO: 'text-slate-600 dark:text-slate-400',
  EM_ANDAMENTO: 'text-emerald-700 dark:text-emerald-400',
  PAUSADO: 'text-amber-700 dark:text-amber-400',
  FINALIZADO: 'text-slate-700 dark:text-slate-300',
};

export function TournamentsView() {
  const { user, profile, authReady } = useAuth();
  const isAdmin = profile?.role === 'ADMINISTRADOR';

  const [tournaments, setTournaments] = useState<TournamentRecord[]>([]);
  const [arbiters, setArbiters] = useState<ArbiterRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'ALL' | TournamentStatus>('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  // Form / Importer View State
  const [formOpen, setFormOpen] = useState(false);
  const [editingTournament, setEditingTournament] = useState<TournamentRecord | null>(null);
  const [form, setForm] = useState<TournamentFormState>(EMPTY_FORM);
  const [importedPlayers, setImportedPlayers] = useState<PlayerDraft[]>([]);
  const [detectedRounds, setDetectedRounds] = useState<ImportedRoundLink[]>([]);

  const [importingUrl, setImportingUrl] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Players Inspection Drawer
  const [inspectingTournament, setInspectingTournament] = useState<TournamentRecord | null>(null);
  const [inspectedPlayers, setInspectedPlayers] = useState<PlayerRecord[]>([]);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [playerSearch, setPlayerSearch] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const excelInputRef = useRef<HTMLInputElement | null>(null);

  const fetchData = useCallback(async () => {
    if (!authReady || !user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const tQuery = query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'), limit(100));
      const tSnap = await getDocs(tQuery);
      setTournaments(
        tSnap.docs.map((d) => ({
          ...(d.data() as Omit<TournamentRecord, 'id'>),
          id: d.id,
        })),
      );

      if (isAdmin) {
        const aQuery = query(collection(db, 'arbiters'), orderBy('fullName', 'asc'), limit(200));
        const aSnap = await getDocs(aQuery);
        setArbiters(
          aSnap.docs.map((d) => ({
            ...(d.data() as Omit<ArbiterRecord, 'id'>),
            id: d.id,
          })),
        );
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.LIST, 'tournaments');
      } catch (wrapped) {
        setLoadError(formatReadableError(wrapped, 'Erro ao carregar torneios cadastrados.'));
      }
    } finally {
      setLoading(false);
    }
  }, [authReady, user, isAdmin]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const chiefArbiterOptions = useMemo(() => {
    return arbiters.filter(
      (a) => a.active && (a.role === 'ARBITRO_PRINCIPAL' || a.role === 'ADMINISTRADOR'),
    );
  }, [arbiters]);

  const metrics = useMemo(() => {
    const total = tournaments.length;
    const active = tournaments.filter((t) => t.status === 'EM_ANDAMENTO').length;
    const planned = tournaments.filter((t) => t.status === 'PLANEJADO').length;
    const totalPlayers = tournaments.reduce((acc, t) => acc + (t.playersCount || 0), 0);
    return { total, active, planned, totalPlayers };
  }, [tournaments]);

  const filteredTournaments = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return tournaments.filter((t) => {
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        (t.location || '').toLowerCase().includes(q) ||
        (t.chiefArbiterName || '').toLowerCase().includes(q)
      );
    });
  }, [tournaments, statusFilter, searchTerm]);

  const filteredInspectedPlayers = useMemo(() => {
    const q = playerSearch.trim().toLowerCase();
    if (!q) return inspectedPlayers;
    return inspectedPlayers.filter(
      (p) =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.fideId || '').toLowerCase().includes(q) ||
        (p.federation || '').toLowerCase().includes(q) ||
        String(p.startNumber ?? '').includes(q),
    );
  }, [inspectedPlayers, playerSearch]);

  const openCreateForm = () => {
    setEditingTournament(null);
    setForm(EMPTY_FORM);
    setImportedPlayers([]);
    setDetectedRounds([]);
    setImportError(null);
    setImportSuccess(null);
    setFeedback(null);
    setFormOpen(true);
  };

  const openEditForm = (tournament: TournamentRecord) => {
    setEditingTournament(tournament);
    setForm({
      name: tournament.name,
      chessResultsUrl: tournament.chessResultsUrl || '',
      location: tournament.location || '',
      startDate: tournament.startDate || '',
      endDate: tournament.endDate || '',
      chiefArbiterId: tournament.chiefArbiterId || '',
      chiefArbiterName: tournament.chiefArbiterName || '',
      status: tournament.status,
      roundsCount: tournament.roundsCount,
      playersCount: tournament.playersCount,
      organizer: tournament.organizer || '',
      timeControl: tournament.timeControl || '',
      importSource: tournament.importSource,
    });
    setImportedPlayers([]);
    setDetectedRounds([]);
    setImportError(null);
    setImportSuccess(null);
    setFeedback(null);
    setFormOpen(true);
  };

  const handleImportFromChessResults = async () => {
    const targetUrl = form.chessResultsUrl.trim();
    if (!targetUrl) {
      setImportError('Cole o link do torneio no Chess-Results antes de importar.');
      return;
    }

    setImportingUrl(true);
    setImportError(null);
    setImportSuccess(null);

    try {
      const response = await fetch('/api/chess-results/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: targetUrl }),
      });

      const payload = (await response.json()) as Partial<ImportedTournamentResponse> & {
        error?: string;
        fallbackHint?: string;
      };

      if (!response.ok || !payload.tournament) {
        const msg = payload.error || 'Falha ao consultar os dados no Chess-Results.';
        setImportError(payload.fallbackHint ? `${msg} ${payload.fallbackHint}` : msg);
        return;
      }

      const t = payload.tournament;
      const matchedArbiter = chiefArbiterOptions.find(
        (a) =>
          t.chiefArbiterName &&
          a.fullName.toLowerCase().includes(t.chiefArbiterName.toLowerCase()),
      );

      setForm((prev) => ({
        ...prev,
        name: t.name || prev.name,
        chessResultsUrl: t.chessResultsUrl || prev.chessResultsUrl,
        location: t.location || prev.location,
        startDate: t.startDate || prev.startDate,
        endDate: t.endDate || prev.endDate,
        chiefArbiterId: matchedArbiter?.id || prev.chiefArbiterId,
        chiefArbiterName: matchedArbiter?.fullName || t.chiefArbiterName || prev.chiefArbiterName,
        roundsCount: t.roundsCount || prev.roundsCount,
        playersCount: t.playersCount,
        organizer: t.organizer || prev.organizer,
        timeControl: t.timeControl || prev.timeControl,
        importSource: 'CHESS_RESULTS',
      }));

      setImportedPlayers(payload.players || []);
      setDetectedRounds(payload.rounds || []);
      setImportSuccess(
        `Importado do Chess-Results: ${t.playersCount} jogadores e ${t.roundsCount} rodadas identificados${payload.cached ? ' (cache recente)' : ''}.`,
      );
    } catch {
      setImportError(
        'Não foi possível conectar ao serviço de importação. Você pode enviar a planilha Excel (.xlsx) como alternativa.',
      );
    } finally {
      setImportingUrl(false);
    }
  };

  const handleImportFromExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportingExcel(true);
    setImportError(null);
    setImportSuccess(null);

    try {
      const { players, detectedTitle } = await parsePlayersFromExcel(file);
      setImportedPlayers(players);
      setForm((prev) => ({
        ...prev,
        name: prev.name || detectedTitle,
        playersCount: players.length,
        importSource: 'EXCEL',
      }));
      setImportSuccess(
        `Planilha lida com sucesso: ${players.length} jogadores prontos para vinculação ao torneio.`,
      );
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Não foi possível ler a planilha Excel enviada.',
      );
    } finally {
      setImportingExcel(false);
    }
  };

  const handleSelectChiefArbiter = (arbiterId: string) => {
    const found = chiefArbiterOptions.find((a) => a.id === arbiterId);
    setForm((prev) => ({
      ...prev,
      chiefArbiterId: arbiterId,
      chiefArbiterName: found ? found.fullName : prev.chiefArbiterName,
    }));
  };

  const handleSaveTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin) return;

    const name = form.name.trim().slice(0, 200);
    if (name.length < 2) {
      setFeedback({ type: 'error', text: 'Informe o nome do torneio.' });
      return;
    }

    const selectedArbiter = chiefArbiterOptions.find((a) => a.id === form.chiefArbiterId);
    const chiefArbiterName = (selectedArbiter?.fullName || form.chiefArbiterName || '').trim().slice(0, 120);
    const playersCount =
      importedPlayers.length > 0
        ? importedPlayers.length
        : Math.max(0, Math.min(5000, Math.round(Number(form.playersCount) || 0)));
    const roundsCount = Math.max(0, Math.min(50, Math.round(Number(form.roundsCount) || 0)));

    setSaving(true);
    setFeedback(null);

    try {
      let tournamentId = editingTournament?.id;
      const isNew = !tournamentId;

      const baseFields = {
        name,
        ...(form.chessResultsUrl.trim() ? { chessResultsUrl: form.chessResultsUrl.trim().slice(0, 500) } : {}),
        ...(form.location.trim() ? { location: form.location.trim().slice(0, 160) } : {}),
        ...(form.startDate.trim() ? { startDate: form.startDate.trim().slice(0, 20) } : {}),
        ...(form.endDate.trim() ? { endDate: form.endDate.trim().slice(0, 20) } : {}),
        ...(form.chiefArbiterId ? { chiefArbiterId: form.chiefArbiterId.slice(0, 128) } : {}),
        ...(selectedArbiter?.linkedUid ? { chiefArbiterUid: selectedArbiter.linkedUid } : {}),
        ...(chiefArbiterName ? { chiefArbiterName } : {}),
        status: form.status,
        roundsCount,
        playersCount,
        ...(form.organizer.trim() ? { organizer: form.organizer.trim().slice(0, 160) } : {}),
        ...(form.timeControl.trim() ? { timeControl: form.timeControl.trim().slice(0, 120) } : {}),
        importSource: form.importSource,
        ...(importedPlayers.length > 0 ? { lastSyncAt: serverTimestamp() } : {}),
      };

      if (isNew) {
        const newDocRef = doc(collection(db, 'tournaments'));
        tournamentId = newDocRef.id;
        await setDoc(newDocRef, {
          ...baseFields,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (tournamentId) {
        await updateDoc(doc(db, 'tournaments', tournamentId), {
          ...baseFields,
          updatedAt: serverTimestamp(),
        });
      }

      // Persist imported players in batched writes (<= 400 per batch)
      if (tournamentId && importedPlayers.length > 0) {
        const chunkSize = 400;
        for (let i = 0; i < importedPlayers.length; i += chunkSize) {
          const chunk = importedPlayers.slice(i, i + chunkSize);
          const batch = writeBatch(db);
          for (const player of chunk) {
            const playerId = `p_${player.startNumber}`;
            const playerRef = doc(db, 'tournaments', tournamentId, 'players', playerId);
            batch.set(playerRef, {
              tournamentId,
              startNumber: player.startNumber,
              ...(player.title ? { title: player.title } : {}),
              name: player.name,
              ...(player.fideId ? { fideId: player.fideId } : {}),
              ...(player.federation ? { federation: player.federation } : {}),
              rating: Math.max(0, Math.min(4000, Math.round(player.rating || 0))),
              nationalRating: Math.max(0, Math.min(4000, Math.round(player.nationalRating || 0))),
              ...(player.category ? { category: player.category } : {}),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
        }

        // Write immutable sync log
        const logRef = doc(collection(db, 'sync_logs'));
        await setDoc(logRef, {
          tournamentId,
          sourceType: form.importSource === 'EXCEL' ? 'EXCEL' : 'CHESS_RESULTS',
          ...(form.chessResultsUrl.trim() ? { sourceUrl: form.chessResultsUrl.trim().slice(0, 500) } : {}),
          status: 'SUCCESS',
          playersImported: importedPlayers.length,
          roundsDetected: detectedRounds.length || roundsCount,
          message: `Torneio salvo com ${importedPlayers.length} jogadores importados via ${
            form.importSource === 'EXCEL' ? 'planilha Excel' : 'Chess-Results'
          }.`.slice(0, 500),
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
      }

      setFeedback({
        type: 'success',
        text: isNew
          ? 'Torneio cadastrado com sucesso no Firestore.'
          : 'Dados do torneio atualizados com sucesso.',
      });
      setFormOpen(false);
      await fetchData();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Erro ao salvar o torneio.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleInspectPlayers = async (tournament: TournamentRecord) => {
    setInspectingTournament(tournament);
    setPlayerSearch('');
    setInspectLoading(true);
    try {
      const pQuery = query(
        collection(db, 'tournaments', tournament.id, 'players'),
        orderBy('startNumber', 'asc'),
        limit(500),
      );
      const snap = await getDocs(pQuery);
      setInspectedPlayers(
        snap.docs.map((d) => ({
          ...(d.data() as Omit<PlayerRecord, 'id'>),
          id: d.id,
        })),
      );
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.LIST, `tournaments/${tournament.id}/players`);
      } catch (wrapped) {
        setFeedback({
          type: 'error',
          text: formatReadableError(wrapped, 'Não foi possível carregar os jogadores do torneio.'),
        });
      }
      setInspectingTournament(null);
    } finally {
      setInspectLoading(false);
    }
  };

  const handleDeleteTournament = async (tournament: TournamentRecord) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(doc(db, 'tournaments', tournament.id));
      setConfirmDeleteId(null);
      setTournaments((prev) => prev.filter((t) => t.id !== tournament.id));
      setFeedback({ type: 'success', text: `Torneio "${tournament.name}" removido.` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Não foi possível remover o torneio.'),
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
            Cadastro de Torneios
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Importe torneios diretamente pelo link do Chess-Results ou via planilha Excel para iniciar a arbitragem.
          </p>
        </div>

        {isAdmin && !formOpen && (
          <button
            type="button"
            onClick={openCreateForm}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Novo torneio
          </button>
        )}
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
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Creation / Import / Edit Workspace */}
      {formOpen && isAdmin && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                {editingTournament ? 'Editar torneio' : 'Cadastrar torneio'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Cole o link oficial do Chess-Results para preencher automaticamente ou envie uma planilha Excel.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              aria-label="Fechar cadastro de torneio"
              className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSaveTournament} className="p-6 space-y-6">
            {/* Step 1: Chess-Results Link & Excel Fallback */}
            <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Integração com Chess-Results
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Extrai nome, local, datas, rodadas e lista de jogadores (FIDE ID, federação e rating).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({ ...prev, chessResultsUrl: TEST_CHESS_RESULTS_URL }))
                  }
                  className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline underline-offset-4 self-start sm:self-auto cursor-pointer"
                >
                  Usar torneio de teste (ASTCU)
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Globe className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="url"
                    value={form.chessResultsUrl}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, chessResultsUrl: e.target.value }))
                    }
                    placeholder="https://s1.chess-results.com/tnr1538416.aspx?lan=1"
                    className="w-full min-h-[44px] pl-10 pr-4 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                  />
                </div>

                <button
                  type="button"
                  disabled={importingUrl}
                  onClick={() => void handleImportFromChessResults()}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  {importingUrl ? 'Importando...' : 'Importar Torneio'}
                </button>

                <input
                  ref={excelInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={(e) => void handleImportFromExcel(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={importingExcel}
                  onClick={() => excelInputRef.current?.click()}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  {importingExcel ? 'Lendo Excel...' : 'Importar Excel'}
                </button>
              </div>

              {importError && (
                <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{importError}</span>
                </div>
              )}

              {importSuccess && (
                <div className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{importSuccess}</span>
                </div>
              )}
            </div>

            {/* Step 2: Tournament Metadata Fields */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2 space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nome do torneio *
                </label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="Ex.: Circuito Brasiliense 2026 — Etapa X"
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Local
                </label>
                <input
                  type="text"
                  value={form.location}
                  onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
                  placeholder="Ex.: Clube ASTCU — Brasília/DF"
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Data inicial
                  </label>
                  <input
                    type="date"
                    value={form.startDate}
                    onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))}
                    className="w-full min-h-[42px] px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Data final
                  </label>
                  <input
                    type="date"
                    value={form.endDate}
                    onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))}
                    className="w-full min-h-[42px] px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Árbitro principal (equipe cadastrada)
                </label>
                <select
                  value={form.chiefArbiterId}
                  onChange={(e) => handleSelectChiefArbiter(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                >
                  <option value="">Selecionar árbitro cadastrado...</option>
                  {chiefArbiterOptions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title ? `${a.title} ` : ''}
                      {a.fullName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nome exibido do Árbitro Principal
                </label>
                <input
                  type="text"
                  value={form.chiefArbiterName}
                  onChange={(e) => setForm((f) => ({ ...f, chiefArbiterName: e.target.value }))}
                  placeholder="Preenchido automaticamente ou editável"
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Status
                  </label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, status: e.target.value as TournamentStatus }))
                    }
                    className="w-full min-h-[42px] px-2.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                  >
                    <option value="PLANEJADO">Planejado</option>
                    <option value="EM_ANDAMENTO">Em andamento</option>
                    <option value="PAUSADO">Pausado</option>
                    <option value="FINALIZADO">Finalizado</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Rodadas
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={form.roundsCount}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, roundsCount: parseInt(e.target.value, 10) || 0 }))
                    }
                    className="w-full min-h-[42px] px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Jogadores
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    value={form.playersCount}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, playersCount: parseInt(e.target.value, 10) || 0 }))
                    }
                    className="w-full min-h-[42px] px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Organizador
                  </label>
                  <input
                    type="text"
                    value={form.organizer}
                    onChange={(e) => setForm((f) => ({ ...f, organizer: e.target.value }))}
                    placeholder="Ex.: Federação Brasiliense"
                    className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Ritmo de jogo
                  </label>
                  <input
                    type="text"
                    value={form.timeControl}
                    onChange={(e) => setForm((f) => ({ ...f, timeControl: e.target.value }))}
                    placeholder="Ex.: 10 + 5"
                    className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                  />
                </div>
              </div>
            </div>

            {/* Imported Players Preview */}
            {importedPlayers.length > 0 && (
              <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Prévia de jogadores importados ({importedPlayers.length})
                    </h3>
                    {detectedRounds.length > 0 && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Rodadas identificadas no Chess-Results: {detectedRounds.map((r) => `R${r.roundNumber}`).join(' · ')}
                      </p>
                    )}
                  </div>
                </div>

                <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden max-h-64 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 sticky top-0 text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="py-2 px-3">Nº</th>
                        <th className="py-2 px-3">Jogador</th>
                        <th className="py-2 px-3">FIDE ID</th>
                        <th className="py-2 px-3">FED</th>
                        <th className="py-2 px-3 text-right">RtgI</th>
                        <th className="py-2 px-3 text-right">RtgN</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {importedPlayers.map((p) => (
                        <tr key={p.startNumber} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-500">
                            {p.startNumber}
                          </td>
                          <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">
                            {p.title ? <span className="font-mono text-slate-500 mr-1">{p.title}</span> : null}
                            {p.name}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            {p.fideId || '—'}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600 dark:text-slate-300">
                            {p.federation || '—'}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-900 dark:text-slate-100">
                            {p.rating || '—'}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-600 dark:text-slate-300">
                            {p.nationalRating || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="min-h-[44px] px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-5 py-2 text-sm font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
              >
                {saving
                  ? 'Salvando torneio...'
                  : editingTournament
                    ? 'Salvar alterações'
                    : 'Salvar torneio'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* KPI Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Torneios cadastrados</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {metrics.total}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Em andamento</p>
          <p className="font-mono text-2xl font-semibold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
            {metrics.active}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Planejados</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {metrics.planned}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Jogadores importados</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {metrics.totalPlayers}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-lg overflow-x-auto">
          {(
            [
              { id: 'ALL', label: 'Todos' },
              { id: 'EM_ANDAMENTO', label: 'Em andamento' },
              { id: 'PLANEJADO', label: 'Planejados' },
              { id: 'PAUSADO', label: 'Pausados' },
              { id: 'FINALIZADO', label: 'Finalizados' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar torneio, local ou árbitro..."
            className="w-full min-h-[40px] pl-10 pr-4 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
          />
        </div>
      </div>

      {/* Tournament List */}
      {loading ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
          {[1, 2, 3].map((row) => (
            <div key={row} className="p-5 space-y-2">
              <div className="h-5 w-64 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
              <div className="h-4 w-96 bg-slate-100 dark:bg-slate-800/70 rounded animate-pulse" />
            </div>
          ))}
        </div>
      ) : loadError ? (
        <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 rounded-xl p-6 text-sm text-red-700 dark:text-red-300 space-y-3">
          <p>{loadError}</p>
          <button
            type="button"
            onClick={() => void fetchData()}
            className="px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-lg cursor-pointer"
          >
            Tentar novamente
          </button>
        </div>
      ) : filteredTournaments.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <Trophy className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            {tournaments.length === 0
              ? 'Nenhum torneio cadastrado'
              : 'Nenhum torneio encontrado com este filtro'}
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {tournaments.length === 0
              ? 'Cadastre um torneio importando os dados do Chess-Results ou carregando uma planilha Excel.'
              : 'Ajuste os filtros de status ou a busca para localizar o torneio desejado.'}
          </p>
          {isAdmin && tournaments.length === 0 && !formOpen && (
            <div className="pt-2">
              <button
                type="button"
                onClick={openCreateForm}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0F1E36] dark:bg-slate-100 dark:text-slate-900 rounded-lg cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Cadastrar primeiro torneio
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
          {filteredTournaments.map((t) => (
            <div
              key={t.id}
              className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                    {t.name}
                  </h3>
                  <span className={`text-xs font-semibold ${STATUS_TEXT_CLASS[t.status]}`}>
                    {TOURNAMENT_STATUS_LABELS[t.status]}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                  {t.location && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5" />
                      {t.location}
                    </span>
                  )}
                  {(t.startDate || t.endDate) && (
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Calendar className="w-3.5 h-3.5" />
                      {t.startDate}
                      {t.endDate && t.endDate !== t.startDate ? ` — ${t.endDate}` : ''}
                    </span>
                  )}
                  <span className="font-mono tabular-nums">
                    {t.roundsCount} rodadas · {t.playersCount} jogadores
                  </span>
                  {t.chiefArbiterName && (
                    <span>Árbitro principal: {t.chiefArbiterName}</span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleInspectPlayers(t)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" />
                  Jogadores ({t.playersCount})
                </button>

                {t.chessResultsUrl && (
                  <a
                    href={t.chessResultsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Chess-Results
                  </a>
                )}

                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={() => openEditForm(t)}
                      title="Editar torneio"
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Editar
                    </button>

                    {confirmDeleteId === t.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleDeleteTournament(t)}
                          className="min-h-[38px] px-3 py-1.5 text-xs font-semibold text-white bg-red-600 rounded-lg cursor-pointer"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[38px] px-2.5 py-1.5 text-xs font-medium text-slate-500 cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(t.id)}
                        title="Excluir torneio"
                        className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Players Inspection Slide-Over */}
      {inspectingTournament && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[1px]">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden">
            <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {inspectingTournament.name}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                  Lista nominal · {inspectedPlayers.length} jogadores carregados
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectingTournament(null)}
                aria-label="Fechar lista de jogadores"
                className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-6 py-3 border-b border-slate-200 dark:border-slate-800">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={playerSearch}
                  onChange={(e) => setPlayerSearch(e.target.value)}
                  placeholder="Filtrar por nome, nº inicial ou FIDE ID..."
                  className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto">
              {inspectLoading ? (
                <div className="p-6 space-y-3">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className="h-8 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
                  ))}
                </div>
              ) : filteredInspectedPlayers.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  Nenhum jogador registrado para este torneio. Edite o torneio e importe via Chess-Results ou Excel.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 sticky top-0 text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="py-2.5 px-4">Nº</th>
                      <th className="py-2.5 px-4">Nome</th>
                      <th className="py-2.5 px-4">FIDE ID</th>
                      <th className="py-2.5 px-4">FED</th>
                      <th className="py-2.5 px-4 text-right">RtgI</th>
                      <th className="py-2.5 px-4 text-right">RtgN</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {filteredInspectedPlayers.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500">
                          {p.startNumber}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                          {p.title ? <span className="font-mono text-slate-500 mr-1.5">{p.title}</span> : null}
                          {p.name}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {p.fideId || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300">
                          {p.federation || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-900 dark:text-slate-100">
                          {p.rating || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-600 dark:text-slate-300">
                          {p.nationalRating || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
