import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Edit3,
  FileText,
  X,
  XCircle,
} from 'lucide-react';
import { formatMatchArbitersLabel } from '../lib/arbiterAssignments';
import { getPlayerOutcomes, hasChessResultsDivergence } from '../lib/matchOutcomes';
import type { MatchRecord } from '../types/chessArbiter';
import { ChessPawnIcon } from './ChessEmblem';
import { FederationBadge } from './FederationBadge';
import { PlayerOutcomeTag } from './PlayerOutcomeTag';

interface QueueReviewModalProps {
  open: boolean;
  onClose: () => void;
  tournamentName: string;
  roundNumber: number;
  waitingQueue: MatchRecord[];
  totalPlayable: number;
  approvedCount: number;
  busyAction: boolean;
  suspendShortcuts?: boolean;
  onApprove: (match: MatchRecord) => Promise<boolean>;
  onReject: (match: MatchRecord, reason: string) => Promise<boolean>;
  onEdit: (match: MatchRecord) => void;
}

const QUICK_REJECT_REASONS = [
  'Placar invertido',
  'Conferir W.O.',
  'Confirmar com os jogadores',
  'Informar ocorrência na mesa',
] as const;

function formatSubmittedTime(ts: unknown): string {
  if (!ts) return '';
  try {
    const asObj = ts as { toDate?: () => Date; seconds?: number };
    const date =
      typeof asObj.toDate === 'function'
        ? asObj.toDate()
        : typeof asObj.seconds === 'number'
          ? new Date(asObj.seconds * 1000)
          : null;
    if (!date || Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function QueueReviewModal({
  open,
  onClose,
  tournamentName,
  roundNumber,
  waitingQueue,
  totalPlayable,
  approvedCount,
  busyAction,
  suspendShortcuts = false,
  onApprove,
  onReject,
  onEdit,
}: QueueReviewModalProps) {
  const [currentMatchId, setCurrentMatchId] = useState<string | null>(null);
  const [sessionApproved, setSessionApproved] = useState(0);
  const [sessionRejected, setSessionRejected] = useState(0);
  const [inlineRejectOpen, setInlineRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const modalCardRef = useRef<HTMLDivElement | null>(null);
  const rejectTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Reset session counters whenever modal opens
  useEffect(() => {
    if (!open) {
      setInlineRejectOpen(false);
      setRejectReason('');
      return;
    }
    setSessionApproved(0);
    setSessionRejected(0);
    setInlineRejectOpen(false);
    setRejectReason('');
    setCurrentMatchId(waitingQueue[0]?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Keep currentMatchId pointing to a valid waiting match when queue updates live
  useEffect(() => {
    if (!open) return;
    if (waitingQueue.length === 0) {
      setCurrentMatchId(null);
      setInlineRejectOpen(false);
      return;
    }
    if (!currentMatchId || !waitingQueue.some((m) => m.id === currentMatchId)) {
      setCurrentMatchId(waitingQueue[0].id);
      setInlineRejectOpen(false);
      setRejectReason('');
    }
  }, [open, waitingQueue, currentMatchId]);

  useEffect(() => {
    if (inlineRejectOpen) {
      window.setTimeout(() => {
        rejectTextareaRef.current?.focus();
      }, 20);
    }
  }, [inlineRejectOpen]);

  const currentIndex = useMemo(() => {
    if (waitingQueue.length === 0) return -1;
    const idx = waitingQueue.findIndex((m) => m.id === currentMatchId);
    return idx >= 0 ? idx : 0;
  }, [waitingQueue, currentMatchId]);

  const currentMatch = currentIndex >= 0 ? waitingQueue[currentIndex] : null;

  const goToRelative = (delta: number) => {
    if (waitingQueue.length <= 1) return;
    const nextIdx = (currentIndex + delta + waitingQueue.length) % waitingQueue.length;
    setInlineRejectOpen(false);
    setRejectReason('');
    setCurrentMatchId(waitingQueue[nextIdx].id);
  };

  const handleApproveCurrent = async () => {
    if (!currentMatch || busyAction) return;
    // Pre-compute fallback next match ID in case Firestore updates async
    const nextAfterCurrent =
      waitingQueue.length > 1
        ? waitingQueue[(currentIndex + 1) % waitingQueue.length]?.id ?? null
        : null;
    const ok = await onApprove(currentMatch);
    if (ok) {
      setSessionApproved((n) => n + 1);
      setInlineRejectOpen(false);
      setRejectReason('');
      if (nextAfterCurrent && nextAfterCurrent !== currentMatch.id) {
        setCurrentMatchId(nextAfterCurrent);
      }
    }
  };

  const handleSubmitInlineReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentMatch || busyAction) return;
    const nextAfterCurrent =
      waitingQueue.length > 1
        ? waitingQueue[(currentIndex + 1) % waitingQueue.length]?.id ?? null
        : null;
    const ok = await onReject(currentMatch, rejectReason);
    if (ok) {
      setSessionRejected((n) => n + 1);
      setInlineRejectOpen(false);
      setRejectReason('');
      if (nextAfterCurrent && nextAfterCurrent !== currentMatch.id) {
        setCurrentMatchId(nextAfterCurrent);
      }
    }
  };

  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const target = e.target as HTMLElement | null;
    const tagName = target?.tagName?.toLowerCase();
    const isTyping =
      tagName === 'input' ||
      tagName === 'textarea' ||
      tagName === 'select' ||
      Boolean(target?.isContentEditable);

    if (e.key === 'Escape') {
      e.preventDefault();
      if (inlineRejectOpen) {
        setInlineRejectOpen(false);
      } else if (!busyAction) {
        onClose();
      }
      return;
    }

    if (isTyping || busyAction || inlineRejectOpen || !currentMatch) return;

    const lower = e.key.toLowerCase();
    if (lower === 'a') {
      e.preventDefault();
      void handleApproveCurrent();
    } else if (e.key === 'Enter' && tagName !== 'button') {
      e.preventDefault();
      void handleApproveCurrent();
    } else if (lower === 'r') {
      e.preventDefault();
      setRejectReason('');
      setInlineRejectOpen(true);
    } else if (lower === 'e') {
      e.preventDefault();
      onEdit(currentMatch);
    } else if (e.key === 'ArrowRight' || lower === 'j') {
      e.preventDefault();
      goToRelative(1);
    } else if (e.key === 'ArrowLeft' || lower === 'k') {
      e.preventDefault();
      goToRelative(-1);
    }
  };

  // Desktop keyboard shortcuts when not typing in an input/textarea
  useEffect(() => {
    if (!open || suspendShortcuts) return;
    const onKeyDown = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, suspendShortcuts]);

  if (!open) return null;

  const progressPct = totalPlayable > 0 ? Math.round((approvedCount / totalPlayable) * 100) : 0;
  const outcomes = currentMatch
    ? getPlayerOutcomes(currentMatch.submittedResult)
    : { white: null, black: null };
  const hasDivergence = currentMatch ? hasChessResultsDivergence(currentMatch) : false;
  const submittedAtText = currentMatch ? formatSubmittedTime(currentMatch.submittedAt) : '';
  const arbiterLabel = currentMatch
    ? currentMatch.submittedByName || formatMatchArbitersLabel(currentMatch) || 'Sem árbitro'
    : '';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="queue-review-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 sm:p-6"
    >
      <div
        ref={modalCardRef}
        className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3
                id="queue-review-title"
                className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100"
              >
                Conferência em fila · Rodada {roundNumber}
              </h3>
              {waitingQueue.length > 0 && (
                <span className="font-mono text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                  {currentIndex + 1} de {waitingQueue.length}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {tournamentName} · {approvedCount}/{totalPlayable} aprovadas ({progressPct}%)
            </p>
          </div>

          <button
            type="button"
            disabled={busyAction}
            onClick={onClose}
            aria-label="Fechar conferência em fila"
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Round Progress Hairline */}
        <div className="h-1 w-full bg-slate-100 dark:bg-slate-800 shrink-0">
          <div
            className="h-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5">
          {!currentMatch ? (
            <div className="py-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h4 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                  Fila de conferência zerada
                </h4>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {sessionApproved + sessionRejected > 0
                    ? `Nesta revisão: ${sessionApproved} aprovada(s) e ${sessionRejected} devolvida(s) para correção.`
                    : `Não há nenhuma mesa aguardando conferência na Rodada ${roundNumber}.`}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-5 py-2 text-sm font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 rounded-lg cursor-pointer transition-colors"
              >
                Voltar ao painel
              </button>
            </div>
          ) : (
            <>
              {/* Quiet metadata row */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                    Mesa {String(currentMatch.boardNumber).padStart(2, '0')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{arbiterLabel}</span>
                  {submittedAtText && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{submittedAtText}</span>
                    </>
                  )}
                  {Boolean(currentMatch.rejectionReason) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-amber-700 dark:text-amber-400">
                        Correção reenviada
                      </span>
                    </>
                  )}
                </div>

                {sessionApproved + sessionRejected > 0 && (
                  <span className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                    {sessionApproved} aprov. · {sessionRejected} rej.
                  </span>
                )}
              </div>

              {/* Focal Players + Score Block */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-3 min-w-0 flex-1">
                    {/* White */}
                    <div className="flex items-start gap-2.5">
                      <ChessPawnIcon pieceColor="white" className="w-5 h-5 shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1 flex flex-col items-start gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {currentMatch.whiteTitle && (
                            <span className="font-mono text-xs text-slate-500">
                              {currentMatch.whiteTitle}
                            </span>
                          )}
                          <span className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
                            {currentMatch.whitePlayerName}
                          </span>
                          {currentMatch.whiteFederation && (
                            <FederationBadge
                              code={currentMatch.whiteFederation}
                              showCode
                              showName
                              size="xs"
                            />
                          )}
                          {currentMatch.whiteRating ? (
                            <span className="font-mono text-xs text-slate-400 tabular-nums">
                              ({currentMatch.whiteRating})
                            </span>
                          ) : null}
                        </div>
                        {outcomes.white && <PlayerOutcomeTag outcome={outcomes.white} />}
                      </div>
                    </div>

                    <div className="border-t border-slate-200/80 dark:border-slate-800" />

                    {/* Black */}
                    <div className="flex items-start gap-2.5">
                      <ChessPawnIcon pieceColor="black" className="w-5 h-5 shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1 flex flex-col items-start gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {currentMatch.blackTitle && (
                            <span className="font-mono text-xs text-slate-500">
                              {currentMatch.blackTitle}
                            </span>
                          )}
                          <span className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
                            {currentMatch.blackPlayerName}
                          </span>
                          {currentMatch.blackFederation && (
                            <FederationBadge
                              code={currentMatch.blackFederation}
                              showCode
                              showName
                              size="xs"
                            />
                          )}
                          {currentMatch.blackRating ? (
                            <span className="font-mono text-xs text-slate-400 tabular-nums">
                              ({currentMatch.blackRating})
                            </span>
                          ) : null}
                        </div>
                        {outcomes.black && <PlayerOutcomeTag outcome={outcomes.black} />}
                      </div>
                    </div>
                  </div>

                  {/* Submitted Result Highlight */}
                  <div className="sm:border-l sm:border-slate-200 sm:dark:border-slate-800 sm:pl-5 pt-3 sm:pt-0 border-t sm:border-t-0 border-slate-200 dark:border-slate-800 flex sm:flex-col items-center justify-between sm:justify-center gap-1 shrink-0 min-w-[120px]">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Placar informado
                    </span>
                    <span className="font-mono text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                      {currentMatch.submittedResult || '—'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Alerts: Divergence / Incident / Previous Rejection */}
              {hasDivergence && (
                <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold">Divergência com o Chess-Results</p>
                    <p className="font-mono">
                      Informado: <strong>{currentMatch.submittedResult}</strong> · Publicado:{' '}
                      <strong>{currentMatch.chessResultsResult}</strong>
                    </p>
                  </div>
                </div>
              )}

              {currentMatch.incidentNote && (
                <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                  <FileText className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold">Ocorrência registrada pelo árbitro</p>
                    <p className="leading-relaxed">{currentMatch.incidentNote}</p>
                  </div>
                </div>
              )}

              {currentMatch.rejectionReason && (
                <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300">
                  <strong>Observação anterior:</strong> {currentMatch.rejectionReason}
                </div>
              )}

              {/* Inline Rejection Form */}
              {inlineRejectOpen ? (
                <form
                  onSubmit={handleSubmitInlineReject}
                  className="p-4 rounded-xl border border-red-200 dark:border-red-900/80 bg-red-50/50 dark:bg-red-950/20 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="queue-reject-reason"
                      className="text-xs font-semibold text-red-900 dark:text-red-200"
                    >
                      Motivo da devolução para o árbitro *
                    </label>
                    <button
                      type="button"
                      onClick={() => setInlineRejectOpen(false)}
                      className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_REJECT_REASONS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setRejectReason(preset)}
                        className={`min-h-[32px] px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                          rejectReason === preset
                            ? 'bg-red-600 text-white border-red-600'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>

                  <textarea
                    id="queue-reject-reason"
                    ref={rejectTextareaRef}
                    rows={2}
                    required
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Descreva a orientação para correção..."
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500/30"
                  />

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => setInlineRejectOpen(false)}
                      className="min-h-[40px] px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 rounded-lg cursor-pointer"
                    >
                      Voltar
                    </button>
                    <button
                      type="submit"
                      disabled={busyAction}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer disabled:opacity-60"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      {busyAction ? 'Devolvendo...' : 'Rejeitar e avançar'}
                    </button>
                  </div>
                </form>
              ) : (
                /* Primary Action Bar */
                <div className="space-y-3 pt-1">
                  <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyAction || waitingQueue.length <= 1}
                        onClick={() => goToRelative(-1)}
                        title="Mesa anterior na fila (←)"
                        className="min-h-[42px] inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-40"
                      >
                        <ChevronLeft className="w-4 h-4" />
                        <span>Anterior</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyAction || waitingQueue.length <= 1}
                        onClick={() => goToRelative(1)}
                        title="Pular para próxima mesa na fila (→)"
                        className="min-h-[42px] inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-40"
                      >
                        <span>Pular</span>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-3 sm:flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => onEdit(currentMatch)}
                        title="Editar placar desta mesa (E)"
                        className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5 shrink-0" />
                        <span>Editar</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => {
                          setRejectReason('');
                          setInlineRejectOpen(true);
                        }}
                        title="Rejeitar e solicitar correção (R)"
                        className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 hover:bg-red-100 dark:hover:bg-red-950/70 rounded-lg cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>Rejeitar</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleApproveCurrent()}
                        title="Aprovar e avançar para a próxima mesa (A)"
                        className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer disabled:opacity-60 shadow-xs"
                      >
                        <Check className="w-4 h-4 shrink-0" />
                        <span className="sm:hidden">{busyAction ? '...' : 'Aprovar'}</span>
                        <span className="hidden sm:inline">
                          {busyAction ? 'Aprovando...' : 'Aprovar e avançar'}
                        </span>
                      </button>
                    </div>
                  </div>

                  <p className="hidden sm:block text-[11px] text-slate-400 dark:text-slate-500 text-right">
                    Atalhos: <span className="font-mono">A</span> aprovar ·{' '}
                    <span className="font-mono">R</span> rejeitar ·{' '}
                    <span className="font-mono">E</span> editar ·{' '}
                    <span className="font-mono">←/→</span> navegar ·{' '}
                    <span className="font-mono">Esc</span> fechar
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
