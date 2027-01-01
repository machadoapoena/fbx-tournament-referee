import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Check,
  Clock,
  Copy,
  FileWarning,
  GitCompareArrows,
  X,
} from 'lucide-react';
import {
  hasChessResultsDivergence,
  isNonPlayableMatch,
  normalizeResultKey,
} from '../lib/matchOutcomes';
import type { MatchRecord } from '../types/chessArbiter';

interface RoundStatsModalProps {
  open: boolean;
  tournamentName: string;
  roundNumber: number;
  matches: MatchRecord[];
  onClose: () => void;
}

type StatsScope = 'APPROVED' | 'ALL_SUBMITTED';

function extractTimestampMs(ts: unknown): number | null {
  if (!ts) return null;
  if (ts instanceof Date) {
    const ms = ts.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    return ts;
  }
  if (typeof ts === 'string') {
    const ms = Date.parse(ts);
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof ts === 'object') {
    const maybe = ts as { toDate?: () => Date; seconds?: number };
    if (typeof maybe.toDate === 'function') {
      const ms = maybe.toDate().getTime();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof maybe.seconds === 'number' && Number.isFinite(maybe.seconds)) {
      return maybe.seconds * 1000;
    }
  }
  return null;
}

function formatClockTime(ms: number | null): string {
  if (ms === null) return '—';
  return new Date(ms).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDuration(durationMs: number | null): string {
  if (durationMs === null || durationMs < 0) return '—';
  const totalMinutes = Math.round(durationMs / 60000);
  if (totalMinutes < 1) return '< 1 min';
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins} min`;
  return mins > 0 ? `${hours}h ${String(mins).padStart(2, '0')}min` : `${hours}h`;
}

function formatPct(count: number, total: number): string {
  if (total <= 0) return '0%';
  return `${Math.round((count / total) * 100)}%`;
}

export function RoundStatsModal({
  open,
  tournamentName,
  roundNumber,
  matches,
  onClose,
}: RoundStatsModalProps) {
  const [scope, setScope] = useState<StatsScope>('APPROVED');
  const [copied, setCopied] = useState(false);

  const hasAnyApproved = useMemo(
    () => matches.some((m) => !isNonPlayableMatch(m) && m.status === 'APROVADO'),
    [matches],
  );

  useEffect(() => {
    if (!open) return;
    setScope(hasAnyApproved ? 'APPROVED' : 'ALL_SUBMITTED');
    setCopied(false);
  }, [open, hasAnyApproved]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const stats = useMemo(() => {
    const playable = matches.filter((m) => !isNonPlayableMatch(m));
    const nonPlayableCount = matches.length - playable.length;
    const totalPlayable = playable.length;

    let approvedCount = 0;
    let waitingCount = 0;
    let pendingCount = 0;
    let rejectedCount = 0;
    let incidentCount = 0;
    let divergentCount = 0;

    for (const m of playable) {
      if (m.status === 'APROVADO') approvedCount += 1;
      else if (m.status === 'AGUARDANDO_CONFERENCIA') waitingCount += 1;
      else if (m.status === 'REJEITADO') rejectedCount += 1;
      else pendingCount += 1;

      if (m.incidentNote?.trim()) incidentCount += 1;
      if (hasChessResultsDivergence(m)) divergentCount += 1;
    }

    const scopedMatches = playable.filter((m) => {
      if (!m.submittedResult?.trim()) return false;
      if (scope === 'APPROVED') return m.status === 'APROVADO';
      return m.status === 'APROVADO' || m.status === 'AGUARDANDO_CONFERENCIA';
    });

    let whiteWins = 0;
    let draws = 0;
    let blackWins = 0;
    let woWhite = 0;
    let woBlack = 0;
    let doubleWo = 0;
    let otherCount = 0;

    const timestamps: number[] = [];

    for (const m of scopedMatches) {
      const key = normalizeResultKey(m.submittedResult);
      if (key === '1-0') whiteWins += 1;
      else if (key === 'DRAW') draws += 1;
      else if (key === '0-1') blackWins += 1;
      else if (key === 'WO_WHITE') woWhite += 1;
      else if (key === 'WO_BLACK') woBlack += 1;
      else if (key === 'DOUBLE_WO') doubleWo += 1;
      else otherCount += 1;

      const tsMs =
        scope === 'APPROVED'
          ? extractTimestampMs(m.approvedAt) ?? extractTimestampMs(m.submittedAt)
          : extractTimestampMs(m.submittedAt) ?? extractTimestampMs(m.approvedAt);
      if (tsMs !== null) {
        timestamps.push(tsMs);
      }
    }

    const woTotal = woWhite + woBlack + doubleWo;
    const classifiedTotal = whiteWins + draws + blackWins + woTotal + otherCount;

    let firstTs: number | null = null;
    let lastTs: number | null = null;
    let durationMs: number | null = null;
    let paceLabel = '—';

    if (timestamps.length > 0) {
      timestamps.sort((a, b) => a - b);
      firstTs = timestamps[0];
      lastTs = timestamps[timestamps.length - 1];
      durationMs = Math.max(0, lastTs - firstTs);
      if (timestamps.length >= 2 && durationMs >= 120000) {
        const perTenMin = (timestamps.length / (durationMs / 60000)) * 10;
        paceLabel = `${perTenMin.toFixed(1).replace('.', ',')} mesas / 10min`;
      }
    }

    const completionPct =
      totalPlayable > 0 ? Math.round((approvedCount / totalPlayable) * 100) : 0;

    return {
      totalPlayable,
      nonPlayableCount,
      approvedCount,
      waitingCount,
      pendingCount,
      rejectedCount,
      openCount: pendingCount + rejectedCount,
      incidentCount,
      divergentCount,
      completionPct,
      scopedCount: scopedMatches.length,
      classifiedTotal,
      whiteWins,
      draws,
      blackWins,
      woWhite,
      woBlack,
      doubleWo,
      woTotal,
      firstTs,
      lastTs,
      durationMs,
      paceLabel,
    };
  }, [matches, scope]);

  if (!open) return null;

  const handleCopySummary = () => {
    const scopeText =
      scope === 'APPROVED' ? 'resultados aprovados' : 'todos os resultados lançados';
    const lines = [
      `📊 ${tournamentName} — Rodada ${roundNumber}`,
      `Concluídas (aprovadas): ${stats.approvedCount}/${stats.totalPlayable} (${stats.completionPct}%)`,
      stats.waitingCount > 0 ? `Aguardando conferência: ${stats.waitingCount}` : null,
      stats.openCount > 0 ? `Em aberto: ${stats.openCount}` : null,
      '',
      `Distribuição (${stats.scopedCount} ${scopeText}):`,
      `• Brancas (1-0): ${stats.whiteWins} (${formatPct(stats.whiteWins, stats.classifiedTotal)})`,
      `• Empates (½-½): ${stats.draws} (${formatPct(stats.draws, stats.classifiedTotal)})`,
      `• Pretas (0-1): ${stats.blackWins} (${formatPct(stats.blackWins, stats.classifiedTotal)})`,
      `• WOs: ${stats.woTotal} (${formatPct(stats.woTotal, stats.classifiedTotal)})`,
      stats.nonPlayableCount > 0 ? `• BYE / Automáticas: ${stats.nonPlayableCount}` : null,
      stats.firstTs !== null
        ? `\n⏱ Ritmo: 1º às ${formatClockTime(stats.firstTs)} · Último às ${formatClockTime(stats.lastTs)} (${formatDuration(stats.durationMs)})`
        : null,
      stats.incidentCount > 0 || stats.divergentCount > 0
        ? `⚠️ Ocorrências: ${stats.incidentCount} · Divergências Chess-Results: ${stats.divergentCount}`
        : null,
    ]
      .filter((line): line is string => line !== null)
      .join('\n');

    const markCopied = () => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    };

    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(lines).then(markCopied).catch(() => {
        const textarea = document.createElement('textarea');
        textarea.value = lines;
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
        markCopied();
      });
    } else {
      const textarea = document.createElement('textarea');
      textarea.value = lines;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      markCopied();
    }
  };

  const barTotal = Math.max(1, stats.classifiedTotal);
  const whitePctWidth = (stats.whiteWins / barTotal) * 100;
  const drawPctWidth = (stats.draws / barTotal) * 100;
  const blackPctWidth = (stats.blackWins / barTotal) * 100;
  const woPctWidth = (stats.woTotal / barTotal) * 100;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="round-stats-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border-t sm:border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88dvh] sm:max-h-[88vh]">
        {/* Mobile Sheet Handle */}
        <div className="sm:hidden pt-2.5 pb-0.5 flex justify-center shrink-0">
          <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Sticky Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#0F1E36] dark:bg-slate-100 text-white dark:text-slate-900 inline-flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3
                id="round-stats-modal-title"
                className="font-display text-base font-bold text-slate-900 dark:text-slate-100 truncate"
              >
                Estatísticas da Rodada {roundNumber}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {tournamentName}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar estatísticas da rodada"
            className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
          {/* Top Overview KPI Grid */}
          <div className="grid grid-cols-3 gap-2">
            <div className="p-2.5 sm:p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/60">
              <p className="text-[11px] text-emerald-800 dark:text-emerald-300 font-medium truncate">
                Aprovadas
              </p>
              <p className="font-mono text-base sm:text-lg font-bold tabular-nums text-emerald-950 dark:text-emerald-100 mt-0.5 leading-tight">
                {stats.approvedCount}/{stats.totalPlayable}
              </p>
              <p className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                {stats.completionPct}% concluído
              </p>
            </div>

            <div className="p-2.5 sm:p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate">
                Em aberto
              </p>
              <p className="font-mono text-base sm:text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5 leading-tight">
                {stats.openCount}
              </p>
              <p className="text-[11px] text-amber-600 dark:text-amber-400 truncate mt-0.5">
                {stats.waitingCount > 0 ? `${stats.waitingCount} p/ conferir` : 'Fila zerada'}
              </p>
            </div>

            <div className="p-2.5 sm:p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate">
                Alertas
              </p>
              <div className="mt-1 space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 truncate">
                    <FileWarning className="w-3 h-3 text-amber-500 shrink-0" />
                    Ocorr.
                  </span>
                  <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {stats.incidentCount}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 truncate">
                    <GitCompareArrows className="w-3 h-3 text-red-500 shrink-0" />
                    Diverg.
                  </span>
                  <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {stats.divergentCount}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Scope Switcher */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Distribuição dos resultados
            </span>
            <div
              role="group"
              aria-label="Base de cálculo das estatísticas"
              className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            >
              <button
                type="button"
                onClick={() => setScope('APPROVED')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  scope === 'APPROVED'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Aprovados ({stats.approvedCount})
              </button>
              <button
                type="button"
                onClick={() => setScope('ALL_SUBMITTED')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  scope === 'ALL_SUBMITTED'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Todos ({stats.approvedCount + stats.waitingCount})
              </button>
            </div>
          </div>

          {/* Outcome Distribution */}
          {stats.classifiedTotal === 0 ? (
            <div className="p-5 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-1">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Ainda não há resultados nesta seleção
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Assim que os resultados forem lançados ou aprovados, os percentuais aparecem aqui.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Proportional Stacked Bar */}
              <div
                className="h-3 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex"
                aria-label="Barra proporcional de resultados"
              >
                {whitePctWidth > 0 && (
                  <div
                    className="h-full bg-sky-500 transition-all duration-300"
                    style={{ width: `${whitePctWidth}%` }}
                    title={`Brancas: ${stats.whiteWins} (${formatPct(stats.whiteWins, stats.classifiedTotal)})`}
                  />
                )}
                {drawPctWidth > 0 && (
                  <div
                    className="h-full bg-amber-400 transition-all duration-300"
                    style={{ width: `${drawPctWidth}%` }}
                    title={`Empates: ${stats.draws} (${formatPct(stats.draws, stats.classifiedTotal)})`}
                  />
                )}
                {blackPctWidth > 0 && (
                  <div
                    className="h-full bg-emerald-600 transition-all duration-300"
                    style={{ width: `${blackPctWidth}%` }}
                    title={`Pretas: ${stats.blackWins} (${formatPct(stats.blackWins, stats.classifiedTotal)})`}
                  />
                )}
                {woPctWidth > 0 && (
                  <div
                    className="h-full bg-rose-500 transition-all duration-300"
                    style={{ width: `${woPctWidth}%` }}
                    title={`WOs: ${stats.woTotal} (${formatPct(stats.woTotal, stats.classifiedTotal)})`}
                  />
                )}
              </div>

              {/* 2x2 Outcome Cards */}
              <div className="grid grid-cols-2 gap-2">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-sky-500 shrink-0" />
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                        Brancas (1 - 0)
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      {formatPct(stats.whiteWins, stats.classifiedTotal)}
                    </p>
                  </div>
                  <span className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {stats.whiteWins}
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                        Empates (½ - ½)
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      {formatPct(stats.draws, stats.classifiedTotal)}
                    </p>
                  </div>
                  <span className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {stats.draws}
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 shrink-0" />
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                        Pretas (0 - 1)
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      {formatPct(stats.blackWins, stats.classifiedTotal)}
                    </p>
                  </div>
                  <span className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {stats.blackWins}
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                        WOs
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5 truncate">
                      {stats.woTotal > 0
                        ? `${formatPct(stats.woTotal, stats.classifiedTotal)} · B:${stats.woWhite} P:${stats.woBlack}${stats.doubleWo > 0 ? ` 2×:${stats.doubleWo}` : ''}`
                        : '0%'}
                    </p>
                  </div>
                  <span className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {stats.woTotal}
                  </span>
                </div>
              </div>

              {stats.nonPlayableCount > 0 && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  + {stats.nonPlayableCount}{' '}
                  {stats.nonPlayableCount === 1
                    ? 'partida automática (BYE)'
                    : 'partidas automáticas (BYE)'}{' '}
                  fora da contagem de percentuais.
                </p>
              )}
            </div>
          )}

          {/* Round Pace Section */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span>Ritmo da rodada</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">1º resultado</p>
                <p className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  {formatClockTime(stats.firstTs)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Mais recente</p>
                <p className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  {formatClockTime(stats.lastTs)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Janela</p>
                <p className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  {formatDuration(stats.durationMs)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Velocidade</p>
                <p className="font-mono text-xs sm:text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                  {stats.paceLabel}
                </p>
              </div>
            </div>
          </div>

          {stats.rejectedCount > 0 && (
            <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 flex items-center gap-2 text-xs text-red-700 dark:text-red-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {stats.rejectedCount}{' '}
                {stats.rejectedCount === 1
                  ? 'mesa rejeitada aguardando correção.'
                  : 'mesas rejeitadas aguardando correção.'}
              </span>
            </div>
          )}
        </div>

        {/* Sticky Footer (mobile-friendly full-width buttons) */}
        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopySummary}
            disabled={stats.totalPlayable === 0}
            className={`flex-1 sm:flex-none min-h-[42px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              copied
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-[#0F1E36] hover:bg-[#192F52] text-white border-[#0F1E36] dark:bg-slate-100 dark:hover:bg-slate-200 dark:text-slate-900 dark:border-slate-100'
            }`}
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 shrink-0" />
                <span>Resumo copiado!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 shrink-0" />
                <span>Copiar resumo</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 cursor-pointer sm:ml-auto"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
