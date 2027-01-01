import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { isNonPlayableMatch, normalizeResultKey } from '../lib/matchOutcomes';
import {
  MATCH_STATUS_LABELS,
  type ImportedPairing,
  type ImportedPairingsResponse,
  type MatchRecord,
} from '../types/chessArbiter';

type CompareFilter = 'DIFFERENCES' | 'DIVERGENT' | 'APPROVED_BLANK_CR' | 'MATCHED';

type CompareRowKind =
  | 'DIVERGENT'
  | 'APPROVED_BLANK_CR'
  | 'ONLY_CR'
  | 'MATCHED'
  | 'BOTH_OPEN';

interface CompareRow {
  match: MatchRecord;
  pairing: ImportedPairing | null;
  kind: CompareRowKind;
  appResultLabel: string;
  crResultLabel: string;
}

interface ChessResultsCompareModalProps {
  open: boolean;
  onClose: () => void;
  tournamentName: string;
  chessResultsUrl: string;
  roundNumber: number;
  matches: MatchRecord[];
  onEditMatch?: (match: MatchRecord) => void;
  onApproveMatched?: (targets: MatchRecord[]) => Promise<number>;
  approvingBatch?: boolean;
  suspendEscape?: boolean;
}

function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function ChessResultsCompareModal({
  open,
  onClose,
  tournamentName,
  chessResultsUrl,
  roundNumber,
  matches,
  onEditMatch,
  onApproveMatched,
  approvingBatch = false,
  suspendEscape = false,
}: ChessResultsCompareModalProps) {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pairings, setPairings] = useState<ImportedPairing[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [filter, setFilter] = useState<CompareFilter>('DIFFERENCES');
  const [search, setSearch] = useState('');
  const [batchApprovedCount, setBatchApprovedCount] = useState<number | null>(null);

  const fetchComparison = useCallback(
    async (signal?: AbortSignal) => {
      if (!chessResultsUrl) return;
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetch('/api/chess-results/pairings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            url: chessResultsUrl,
            roundNumber,
            forceRefresh: true,
          }),
        });
        const data = (await res.json()) as Partial<ImportedPairingsResponse> & {
          error?: string;
        };

        if (!res.ok || !Array.isArray(data.pairings)) {
          throw new Error(
            data.error || 'Não foi possível consultar os resultados desta rodada no Chess-Results.',
          );
        }

        setPairings(data.pairings);
        setFetchedAt(data.fetchedAt || new Date().toISOString());
        setResolvedUrl(data.chessResultsUrl || null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Falha ao consultar o Chess-Results. Tente novamente.',
        );
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [chessResultsUrl, roundNumber],
  );

  useEffect(() => {
    if (!open) return;
    setFilter('DIFFERENCES');
    setSearch('');
    setBatchApprovedCount(null);
    const controller = new AbortController();
    void fetchComparison(controller.signal);
    return () => controller.abort();
  }, [open, fetchComparison]);

  useEffect(() => {
    if (!open || suspendEscape || approvingBatch) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, suspendEscape, approvingBatch, onClose]);

  const pairingsByBoard = useMemo(() => {
    const map = new Map<number, ImportedPairing>();
    for (const p of pairings) {
      map.set(p.boardNumber, p);
    }
    return map;
  }, [pairings]);

  const rows = useMemo<CompareRow[]>(() => {
    const playable = matches
      .filter((m) => !isNonPlayableMatch(m))
      .slice()
      .sort((a, b) => a.boardNumber - b.boardNumber);

    return playable.map((match) => {
      const pairing = pairingsByBoard.get(match.boardNumber) || null;
      const appRaw = (match.submittedResult || '').trim();
      const crRaw = (pairing?.chessResultsResult || '').trim();
      const appKey = normalizeResultKey(appRaw);
      const crKey = normalizeResultKey(crRaw);

      let kind: CompareRowKind = 'BOTH_OPEN';
      if (appKey !== null && crKey !== null) {
        kind = appKey === crKey ? 'MATCHED' : 'DIVERGENT';
      } else if (appKey !== null && crKey === null) {
        kind = match.status === 'APROVADO' ? 'APPROVED_BLANK_CR' : 'BOTH_OPEN';
      } else if (appKey === null && crKey !== null) {
        kind = 'ONLY_CR';
      }

      return {
        match,
        pairing,
        kind,
        appResultLabel: appRaw || '—',
        crResultLabel: crKey ? crRaw : crRaw && crRaw !== '-' && crRaw !== '-:-' ? crRaw : 'Em branco',
      };
    });
  }, [matches, pairingsByBoard]);

  const counts = useMemo(() => {
    let divergent = 0;
    let approvedBlankCr = 0;
    let onlyCr = 0;
    let matched = 0;

    for (const r of rows) {
      if (r.kind === 'DIVERGENT') divergent++;
      else if (r.kind === 'APPROVED_BLANK_CR') approvedBlankCr++;
      else if (r.kind === 'ONLY_CR') onlyCr++;
      else if (r.kind === 'MATCHED') matched++;
    }

    return {
      total: rows.length,
      divergent,
      approvedBlankCr,
      onlyCr,
      differences: divergent + approvedBlankCr + onlyCr,
      matched,
    };
  }, [rows]);

  const matchedPendingMatches = useMemo(
    () =>
      rows
        .filter(
          (r) =>
            r.kind === 'MATCHED' &&
            r.match.status === 'AGUARDANDO_CONFERENCIA' &&
            Boolean(r.match.submittedResult),
        )
        .map((r) => r.match),
    [rows],
  );

  const visibleRows = useMemo(() => {
    const q = normalizeSearch(search);
    const priority: Record<CompareRowKind, number> = {
      DIVERGENT: 0,
      APPROVED_BLANK_CR: 1,
      ONLY_CR: 2,
      MATCHED: 3,
      BOTH_OPEN: 4,
    };

    return rows
      .filter((r) => {
        if (filter === 'DIFFERENCES') {
          if (
            r.kind !== 'DIVERGENT' &&
            r.kind !== 'APPROVED_BLANK_CR' &&
            r.kind !== 'ONLY_CR'
          ) {
            return false;
          }
        } else if (filter === 'DIVERGENT' && r.kind !== 'DIVERGENT') {
          return false;
        } else if (filter === 'APPROVED_BLANK_CR' && r.kind !== 'APPROVED_BLANK_CR') {
          return false;
        } else if (filter === 'MATCHED' && r.kind !== 'MATCHED') {
          return false;
        }

        if (!q) return true;
        return (
          String(r.match.boardNumber).includes(q) ||
          normalizeSearch(r.match.whitePlayerName).includes(q) ||
          normalizeSearch(r.match.blackPlayerName).includes(q)
        );
      })
      .sort((a, b) => {
        if (filter === 'DIFFERENCES' && priority[a.kind] !== priority[b.kind]) {
          return priority[a.kind] - priority[b.kind];
        }
        return a.match.boardNumber - b.match.boardNumber;
      });
  }, [rows, filter, search]);

  if (!open) return null;

  const formattedTime = fetchedAt
    ? new Date(fetchedAt).toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cr-compare-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-5"
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h2
              id="cr-compare-title"
              className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate"
            >
              <span className="sm:hidden">Conferir CR · R{roundNumber}</span>
              <span className="hidden sm:inline">
                Conferência Chess-Results · Rodada {roundNumber}
              </span>
            </h2>
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {tournamentName}
              {formattedTime ? ` · ${formattedTime}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {resolvedUrl && (
              <a
                href={resolvedUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Abrir rodada no Chess-Results"
                title="Abrir rodada no Chess-Results"
                className="min-h-[40px] min-w-[40px] sm:min-h-[34px] sm:min-w-[34px] inline-flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <ExternalLink className="w-4 h-4" />
              </a>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => void fetchComparison()}
              aria-label="Atualizar resultados do Chess-Results"
              title="Atualizar do Chess-Results"
              className="min-h-[40px] min-w-[40px] sm:min-h-[34px] sm:min-w-0 inline-flex items-center justify-center gap-1.5 sm:px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">
                {loading ? 'Atualizando...' : 'Atualizar'}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar conferência"
              className="min-h-[40px] min-w-[40px] sm:min-h-[34px] sm:min-w-[34px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-4 border-b border-slate-200 dark:border-slate-800 divide-x divide-slate-200 dark:divide-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
          <div className="px-3 sm:px-5 py-2.5">
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Divergências
            </p>
            <p
              className={`font-mono text-base sm:text-lg font-semibold tabular-nums mt-0.5 ${
                counts.divergent > 0
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {counts.divergent}
            </p>
          </div>
          <div className="px-3 sm:px-5 py-2.5">
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Aprov. / Em branco CR
            </p>
            <p
              className={`font-mono text-base sm:text-lg font-semibold tabular-nums mt-0.5 ${
                counts.approvedBlankCr > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {counts.approvedBlankCr}
            </p>
          </div>
          <div className="px-3 sm:px-5 py-2.5">
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Só no CR
            </p>
            <p className="font-mono text-base sm:text-lg font-semibold tabular-nums mt-0.5 text-slate-900 dark:text-slate-100">
              {counts.onlyCr}
            </p>
          </div>
          <div className="px-3 sm:px-5 py-2.5">
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Conferidos
            </p>
            <p className="font-mono text-base sm:text-lg font-semibold tabular-nums mt-0.5 text-emerald-600 dark:text-emerald-400">
              {counts.matched}/{counts.total}
            </p>
          </div>
        </div>

        {/* Batch Approve Matched Waiting Boards Banner */}
        {!loading && !errorMsg && onApproveMatched && matchedPendingMatches.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 sm:px-5 py-2.5 border-b border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/80 dark:bg-emerald-950/35">
            <div className="flex items-start sm:items-center gap-2 text-xs text-emerald-900 dark:text-emerald-200 min-w-0">
              <CheckCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
              <span>
                <strong>
                  {matchedPendingMatches.length}{' '}
                  {matchedPendingMatches.length === 1
                    ? 'mesa aguardando aprovação bate'
                    : 'mesas aguardando aprovação batem'}
                </strong>{' '}
                100% com o Chess-Results
                {counts.divergent > 0
                  ? ` (${counts.divergent} divergente${counts.divergent === 1 ? '' : 's'} ficará${counts.divergent === 1 ? '' : 'o'} para revisão manual)`
                  : ''}.
              </span>
            </div>
            <button
              type="button"
              disabled={approvingBatch}
              onClick={async () => {
                const approved = await onApproveMatched(matchedPendingMatches);
                if (approved > 0) {
                  setBatchApprovedCount(approved);
                }
              }}
              className="min-h-[38px] sm:min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <CheckCheck className="w-3.5 h-3.5 shrink-0" />
              <span>
                {approvingBatch
                  ? 'Aprovando...'
                  : `Aprovar ${matchedPendingMatches.length} conferida${matchedPendingMatches.length === 1 ? '' : 's'}`}
              </span>
            </button>
          </div>
        )}

        {batchApprovedCount !== null && matchedPendingMatches.length === 0 && (
          <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-2 border-b border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-200">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              {batchApprovedCount}{' '}
              {batchApprovedCount === 1
                ? 'mesa conferida aprovada com sucesso.'
                : 'mesas conferidas aprovadas com sucesso.'}
            </span>
            <button
              type="button"
              onClick={() => setBatchApprovedCount(null)}
              aria-label="Fechar confirmação"
              className="text-emerald-700 dark:text-emerald-300 hover:opacity-80 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Filter & Search Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 sm:px-5 py-2.5 border-b border-slate-200 dark:border-slate-800">
          <div
            role="tablist"
            aria-label="Filtrar comparação"
            className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto"
          >
            {(
              [
                { id: 'DIFFERENCES', label: 'Diferenças', count: counts.differences },
                { id: 'DIVERGENT', label: 'Divergências', count: counts.divergent },
                {
                  id: 'APPROVED_BLANK_CR',
                  label: 'Em branco CR',
                  count: counts.approvedBlankCr,
                },
                { id: 'MATCHED', label: 'Conferidos', count: counts.matched },
              ] as const
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[36px] sm:min-h-[30px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="font-mono text-[11px] tabular-nums opacity-75">
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-52">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Mesa ou jogador..."
              className="w-full min-h-[40px] sm:min-h-[34px] pl-8 pr-8 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Limpar busca"
                className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center absolute right-1 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4">
          {errorMsg ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-800 dark:text-red-200">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => void fetchComparison()}
                className="min-h-[36px] px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg cursor-pointer shrink-0"
              >
                Tentar novamente
              </button>
            </div>
          ) : loading && pairings.length === 0 ? (
            <div className="space-y-2.5 py-4">
              {Array.from({ length: 5 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-12 bg-slate-100 dark:bg-slate-800/70 rounded-lg animate-pulse"
                />
              ))}
            </div>
          ) : visibleRows.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {filter === 'DIFFERENCES' && !search
                  ? 'Nenhuma divergência ou pendência de publicação!'
                  : 'Nenhuma mesa encontrada neste filtro.'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {filter === 'DIFFERENCES' && !search
                  ? 'Todos os resultados lançados e aprovados no app estão alinhados com o que foi publicado no Chess-Results.'
                  : 'Tente limpar a busca ou alternar as abas acima.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              {visibleRows.map((row) => {
                const { match, kind, appResultLabel, crResultLabel } = row;
                const boardLabel = String(match.boardNumber).padStart(2, '0');

                return (
                  <div
                    key={match.id}
                    className="flex flex-col md:flex-row md:items-center justify-between gap-3 px-3.5 py-3 bg-white dark:bg-slate-900 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          Mesa {boardLabel}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                          ·
                        </span>
                        {kind === 'DIVERGENT' && (
                          <span className="inline-flex items-center gap-1 font-medium text-red-700 dark:text-red-400">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            Divergência de placar
                          </span>
                        )}
                        {kind === 'APPROVED_BLANK_CR' && (
                          <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            Aprovado no app · Em branco no Chess-Results
                          </span>
                        )}
                        {kind === 'ONLY_CR' && (
                          <span className="inline-flex items-center gap-1 font-medium text-sky-700 dark:text-sky-400">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                            Publicado no Chess-Results · {MATCH_STATUS_LABELS[match.status]} no app
                          </span>
                        )}
                        {kind === 'MATCHED' && (
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            Conferido
                          </span>
                        )}
                      </div>

                      <p className="text-sm font-medium text-slate-800 dark:text-slate-200 truncate">
                        {match.whitePlayerName} <span className="text-slate-400">×</span>{' '}
                        {match.blackPlayerName}
                      </p>
                    </div>

                    <div className="flex items-center justify-between md:justify-end gap-4 shrink-0">
                      <div className="flex items-center gap-3 text-xs">
                        <div>
                          <span className="block text-[10px] text-slate-400 dark:text-slate-500">
                            App ({match.status === 'APROVADO' ? 'Aprov.' : MATCH_STATUS_LABELS[match.status]})
                          </span>
                          <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {appResultLabel}
                          </span>
                        </div>
                        <span className="text-slate-300 dark:text-slate-700">/</span>
                        <div>
                          <span className="block text-[10px] text-slate-400 dark:text-slate-500">
                            Chess-Results
                          </span>
                          <span
                            className={`font-mono font-semibold tabular-nums ${
                              kind === 'DIVERGENT'
                                ? 'text-red-600 dark:text-red-400'
                                : kind === 'APPROVED_BLANK_CR'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {crResultLabel}
                          </span>
                        </div>
                      </div>

                      {onEditMatch && (kind === 'DIVERGENT' || kind === 'ONLY_CR') && (
                        <button
                          type="button"
                          onClick={() => onEditMatch(match)}
                          className="min-h-[40px] sm:min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer whitespace-nowrap transition-colors"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>{match.submittedResult ? 'Corrigir' : 'Lançar'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-xs text-slate-500 dark:text-slate-400">
          <span className="tabular-nums truncate">
            {counts.total} mesa(s) comparadas
            {pairings.length === 0 && !loading && !errorMsg
              ? ' · Sem dados no CR'
              : ''}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] sm:min-h-[34px] px-3.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer shrink-0 transition-colors"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
