import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { AlertCircle, CheckCircle2, Download, History, Search, Trash2, X } from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { db } from '../lib/firebase';
import { formatReadableError, handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import {
  ROLE_LABELS,
  type ResultHistoryRecord,
  type TournamentRecord,
} from '../types/chessArbiter';

function formatDateTime(ts: unknown): string {
  if (!ts) return '—';
  const maybeTs = ts as Partial<Timestamp>;
  if (typeof maybeTs.toDate === 'function') {
    return maybeTs.toDate().toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return '—';
}

export function ResultHistoryView() {
  const { user, profile, authReady } = useAuth();
  const canView =
    profile?.role === 'ADMINISTRADOR' || profile?.role === 'ARBITRO_PRINCIPAL';

  const [tournaments, setTournaments] = useState<TournamentRecord[]>([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState('');
  const [records, setRecords] = useState<ResultHistoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [roundFilter, setRoundFilter] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    if (!authReady || !user || !canView) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    getDocs(query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'), limit(100)))
      .then((snap) => {
        if (cancelled) return;
        const list = snap.docs.map((d) => ({
          ...(d.data() as Omit<TournamentRecord, 'id'>),
          id: d.id,
        }));
        setTournaments(list);
        if (list.length > 0 && !selectedTournamentId) {
          setSelectedTournamentId(list[0].id);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(formatReadableError(err, 'Erro ao carregar torneios.'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, user, canView]);

  useEffect(() => {
    if (!authReady || !user || !canView || !selectedTournamentId) {
      setRecords([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    const path = `tournaments/${selectedTournamentId}/result_history`;

    getDocs(
      query(
        collection(db, 'tournaments', selectedTournamentId, 'result_history'),
        orderBy('createdAt', 'desc'),
        limit(300),
      ),
    )
      .then((snap) => {
        if (cancelled) return;
        setRecords(
          snap.docs.map((d) => ({
            ...(d.data() as Omit<ResultHistoryRecord, 'id'>),
            id: d.id,
          })),
        );
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoading(false);
        try {
          handleFirestoreError(err, OperationType.LIST, path);
        } catch (wrapped) {
          setErrorMsg(formatReadableError(wrapped, 'Erro ao carregar histórico de auditoria.'));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, user, canView, selectedTournamentId]);

  const filteredRecords = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return records.filter((rec) => {
      if (roundFilter !== 'ALL' && String(rec.roundNumber) !== roundFilter) return false;
      if (!q) return true;
      return (
        rec.changedByName.toLowerCase().includes(q) ||
        (rec.reason || '').toLowerCase().includes(q) ||
        String(rec.boardNumber).includes(q)
      );
    });
  }, [records, roundFilter, searchTerm]);

  const roundNumbers = useMemo(() => {
    const set = new Set(records.map((r) => r.roundNumber));
    return Array.from(set).sort((a, b) => a - b);
  }, [records]);

  const selectedTournamentName =
    tournaments.find((t) => t.id === selectedTournamentId)?.name || 'torneio';

  const handleExportExcel = () => {
    if (filteredRecords.length === 0) return;
    const rows = filteredRecords.map((r) => ({
      Torneio: selectedTournamentName,
      Rodada: r.roundNumber,
      Mesa: r.boardNumber,
      'Resultado Anterior': r.previousResult,
      'Resultado Novo': r.newResult,
      'Status Anterior': r.previousStatus,
      'Status Novo': r.newStatus,
      Responsavel: r.changedByName,
      Perfil: ROLE_LABELS[r.changedByRole],
      DataHora: formatDateTime(r.createdAt),
      Motivo: r.reason || '',
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Auditoria');
    XLSX.writeFile(wb, `historico_resultados_${selectedTournamentId}.xlsx`);
  };

  const handleClearAllHistory = async () => {
    if (!user || !canView || !selectedTournamentId) return;
    setDeleting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    const path = `tournaments/${selectedTournamentId}/result_history`;

    try {
      let totalDeleted = 0;
      while (true) {
        const snap = await getDocs(
          query(
            collection(db, 'tournaments', selectedTournamentId, 'result_history'),
            limit(450),
          ),
        );
        if (snap.empty) break;

        const batch = writeBatch(db);
        snap.docs.forEach((docSnap) => {
          batch.delete(docSnap.ref);
        });
        await batch.commit();
        totalDeleted += snap.size;

        if (snap.size < 450) break;
      }

      setRecords([]);
      setRoundFilter('ALL');
      setSearchTerm('');
      setConfirmClearOpen(false);
      setSuccessMsg(
        totalDeleted > 0
          ? `${totalDeleted} registro(s) de histórico excluído(s) da base de dados.`
          : 'O histórico deste torneio já estava vazio.',
      );
    } catch (err) {
      setConfirmClearOpen(false);
      try {
        handleFirestoreError(err, OperationType.DELETE, path);
      } catch (wrapped) {
        setErrorMsg(formatReadableError(wrapped, 'Erro ao excluir o histórico de auditoria.'));
      }
    } finally {
      setDeleting(false);
    }
  };

  if (!canView) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 max-w-2xl">
        <h2 className="font-display text-lg font-semibold">Acesso restrito</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
          O histórico de alterações e auditoria é acessível apenas ao Administrador e ao Árbitro Principal.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
            Histórico e Auditoria de Resultados
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Registro de todos os envios, aprovações, rejeições e correções de placar.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={filteredRecords.length === 0 || deleting}
            onClick={handleExportExcel}
            className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Exportar Excel (.xlsx)
          </button>

          <button
            type="button"
            disabled={!selectedTournamentId || records.length === 0 || deleting}
            onClick={() => setConfirmClearOpen(true)}
            className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            Excluir todo o histórico
          </button>
        </div>
      </div>

      {successMsg && (
        <div className="flex items-start justify-between gap-3 p-3.5 rounded-lg border text-sm bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            aria-label="Fechar aviso"
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-start justify-between gap-3 p-3.5 rounded-lg border text-sm bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Fechar erro"
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3">
        <div className="md:col-span-5">
          <select
            value={selectedTournamentId}
            onChange={(e) => {
              setSelectedTournamentId(e.target.value);
              setSuccessMsg(null);
            }}
            className="w-full min-h-[40px] px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
          >
            {tournaments.length === 0 && <option value="">Nenhum torneio cadastrado</option>}
            {tournaments.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-3">
          <select
            value={roundFilter}
            onChange={(e) => setRoundFilter(e.target.value)}
            className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
          >
            <option value="ALL">Todas as rodadas</option>
            {roundNumbers.map((rn) => (
              <option key={rn} value={String(rn)}>
                Rodada {rn}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-4 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filtrar por árbitro, mesa ou motivo..."
            className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-9 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
            ))}
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <History className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Nenhuma movimentação registrada
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Todas as alterações de placar e aprovações aparecerão aqui automaticamente.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50/70 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Data / Hora</th>
                  <th className="py-3 px-4">Rodada / Mesa</th>
                  <th className="py-3 px-4">Alteração</th>
                  <th className="py-3 px-4">Responsável</th>
                  <th className="py-3 px-4">Motivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredRecords.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                      {formatDateTime(rec.createdAt)}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums whitespace-nowrap">
                      R{rec.roundNumber} · Mesa {String(rec.boardNumber).padStart(2, '0')}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className="font-mono text-xs text-slate-500">{rec.previousResult}</span>
                      <span className="mx-1.5 text-slate-400">→</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {rec.newResult}
                      </span>
                      <span className="block text-[11px] text-slate-400">
                        {rec.previousStatus} → {rec.newStatus}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-medium text-slate-900 dark:text-slate-100 block">
                        {rec.changedByName}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {ROLE_LABELS[rec.changedByRole]}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 max-w-xs">
                      {rec.reason || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Confirm Purge Modal */}
      {confirmClearOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Excluir todo o histórico
              </h3>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmClearOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-slate-600 dark:text-slate-300">
              Tem certeza que deseja excluir permanentemente todos os registros de auditoria do torneio{' '}
              <strong className="text-slate-900 dark:text-slate-100">{selectedTournamentName}</strong>?
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Os placares atuais das mesas serão mantidos; apenas o histórico de alterações será apagado para liberar espaço na base de dados. Se desejar guardar uma cópia, exporte para Excel antes de excluir.
            </p>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmClearOpen(false)}
                className="min-h-[40px] px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleClearAllHistory()}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-60 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deleting ? 'Excluindo...' : 'Confirmar exclusão'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
