import React, { useEffect, useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  AlertCircle,
  Bell,
  BellRing,
  Check,
  CheckCircle2,
  Loader2,
  Send,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getMatchAssignedArbiters } from '../lib/arbiterAssignments';
import {
  BOARD_ALERT_PRESETS,
  DEFAULT_BOARD_ALERT_MESSAGE,
  formatAlertRelativeTime,
  resolveBoardAlert,
} from '../lib/boardAlerts';
import { db } from '../lib/firebase';
import { formatReadableError } from '../lib/firestoreErrors';
import {
  ROLE_LABELS,
  type ArbiterRecord,
  type BoardAlertRecord,
  type BoardAlertTargetScope,
  type MatchRecord,
} from '../types/chessArbiter';
import { ChessPawnIcon } from './ChessEmblem';

interface NotifyArbiterModalProps {
  open: boolean;
  tournamentId: string;
  match: MatchRecord | null;
  existingAlert?: BoardAlertRecord | null;
  arbiters: ArbiterRecord[];
  arbitersLoading: boolean;
  onClose: () => void;
  onSent?: (summary: string) => void;
  onResolved?: (summary: string) => void;
}

export function NotifyArbiterModal({
  open,
  tournamentId,
  match,
  existingAlert,
  arbiters,
  arbitersLoading,
  onClose,
  onSent,
  onResolved,
}: NotifyArbiterModalProps) {
  const { user, profile } = useAuth();
  const [targetScope, setTargetScope] = useState<BoardAlertTargetScope>('ALL');
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [message, setMessage] = useState<string>(DEFAULT_BOARD_ALERT_MESSAGE);
  const [submitting, setSubmitting] = useState(false);
  const [closingAlert, setClosingAlert] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const assignedArbiters = useMemo(
    () => (match ? getMatchAssignedArbiters(match) : []),
    [match],
  );

  const assignedUidSet = useMemo(
    () => new Set(assignedArbiters.map((a) => a.uid).filter(Boolean)),
    [assignedArbiters],
  );

  // Active arbiters ordered: assigned to this board first, then auxiliary, then others
  const selectableArbiters = useMemo(() => {
    const active = arbiters.filter((a) => a.active);
    return [...active].sort((a, b) => {
      const aAssigned = a.linkedUid && assignedUidSet.has(a.linkedUid) ? 0 : 1;
      const bAssigned = b.linkedUid && assignedUidSet.has(b.linkedUid) ? 0 : 1;
      if (aAssigned !== bAssigned) return aAssigned - bAssigned;
      const aLinked = a.linkedUid ? 0 : 1;
      const bLinked = b.linkedUid ? 0 : 1;
      if (aLinked !== bLinked) return aLinked - bLinked;
      const aAux = a.role === 'ARBITRO_AUXILIAR' ? 0 : 1;
      const bAux = b.role === 'ARBITRO_AUXILIAR' ? 0 : 1;
      if (aAux !== bAux) return aAux - bAux;
      return a.fullName.localeCompare(b.fullName, 'pt-BR');
    });
  }, [arbiters, assignedUidSet]);

  const linkedUidToName = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of arbiters) {
      if (a.linkedUid) map.set(a.linkedUid, a.fullName);
    }
    for (const assigned of assignedArbiters) {
      if (assigned.uid && !map.has(assigned.uid)) {
        map.set(assigned.uid, assigned.name);
      }
    }
    return map;
  }, [arbiters, assignedArbiters]);

  // Initialize form whenever modal opens for a match
  useEffect(() => {
    if (!open || !match) return;
    setError(null);

    const assignedLinkedUids = assignedArbiters
      .map((a) => a.uid)
      .filter((uid): uid is string => Boolean(uid));

    if (existingAlert && existingAlert.status !== 'RESOLVIDO') {
      setTargetScope(existingAlert.targetScope);
      setSelectedUids(
        existingAlert.targetScope === 'SPECIFIC' ? existingAlert.targetUids.slice(0, 10) : [],
      );
      setMessage(existingAlert.message || DEFAULT_BOARD_ALERT_MESSAGE);
      return;
    }

    if (assignedLinkedUids.length > 0) {
      setTargetScope('SPECIFIC');
      setSelectedUids(assignedLinkedUids.slice(0, 10));
    } else {
      setTargetScope('ALL');
      setSelectedUids([]);
    }
    setMessage(DEFAULT_BOARD_ALERT_MESSAGE);
  }, [open, match?.id, existingAlert?.id, existingAlert?.status]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting && !closingAlert) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, closingAlert, onClose]);

  if (!open || !match) return null;

  const boardLabel = String(match.boardNumber).padStart(2, '0');
  const hasActiveAlert = Boolean(existingAlert && existingAlert.status !== 'RESOLVIDO');

  const toggleRecipientUid = (uid: string) => {
    setSelectedUids((prev) => {
      if (prev.includes(uid)) {
        return prev.filter((item) => item !== uid);
      }
      if (prev.length >= 10) return prev;
      return [...prev, uid];
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile || !tournamentId) return;

    const cleanMessage = (message.trim() || DEFAULT_BOARD_ALERT_MESSAGE).slice(0, 240);
    if (targetScope === 'SPECIFIC' && selectedUids.length === 0) {
      setError('Selecione pelo menos um árbitro ou escolha "Todos os árbitros".');
      return;
    }

    const finalUids = targetScope === 'SPECIFIC' ? selectedUids.slice(0, 10) : [];
    const finalNames =
      targetScope === 'SPECIFIC'
        ? finalUids.map((uid) => (linkedUidToName.get(uid) || 'Árbitro').slice(0, 120))
        : [];
    const actorName = (profile.displayName || user.email || 'Árbitro Principal')
      .trim()
      .slice(0, 120);

    setSubmitting(true);
    setError(null);

    try {
      const alertRef = doc(db, 'tournaments', tournamentId, 'board_alerts', match.id);
      await setDoc(alertRef, {
        id: match.id,
        tournamentId,
        roundNumber: match.roundNumber,
        boardNumber: match.boardNumber,
        matchId: match.id,
        whitePlayerName: match.whitePlayerName.slice(0, 160),
        blackPlayerName: match.blackPlayerName.slice(0, 160),
        targetScope,
        targetUids: finalUids,
        targetNames: finalNames,
        message: cleanMessage,
        status: 'ABERTO',
        createdBy: user.uid,
        createdByName: actorName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const targetSummary =
        targetScope === 'ALL'
          ? 'todos os árbitros'
          : finalNames.length === 1
            ? finalNames[0]
            : `${finalNames.length} árbitros`;

      onSent?.(`Notificação enviada para ${targetSummary} (Mesa ${boardLabel}).`);
      onClose();
    } catch (err) {
      setError(formatReadableError(err, 'Não foi possível enviar a notificação.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseActiveAlert = async () => {
    if (!user || !profile || !existingAlert) return;
    setClosingAlert(true);
    setError(null);
    try {
      const actorName = (profile.displayName || user.email || 'Árbitro Principal')
        .trim()
        .slice(0, 120);
      await resolveBoardAlert(tournamentId, existingAlert.id, user.uid, actorName);
      onResolved?.(`Chamado da Mesa ${boardLabel} encerrado.`);
      onClose();
    } catch (err) {
      setError(formatReadableError(err, 'Não foi possível encerrar o chamado.'));
    } finally {
      setClosingAlert(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting && !closingAlert) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="max-w-lg w-full max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 shrink-0">
              {hasActiveAlert ? <BellRing className="w-4 h-4" /> : <Bell className="w-4 h-4" />}
            </span>
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Notificar coleta · Mesa {boardLabel}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rodada {match.roundNumber} · Aviso em tempo real para o salão
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting || closingAlert}
            onClick={onClose}
            aria-label="Fechar notificação"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Board Pairing Summary */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
              <ChessPawnIcon pieceColor="white" className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {match.whiteTitle ? (
                  <span className="font-mono text-xs text-slate-500 mr-1">{match.whiteTitle}</span>
                ) : null}
                {match.whitePlayerName}
              </span>
            </div>
            <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
              <ChessPawnIcon pieceColor="black" className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {match.blackTitle ? (
                  <span className="font-mono text-xs text-slate-500 mr-1">{match.blackTitle}</span>
                ) : null}
                {match.blackPlayerName}
              </span>
            </div>
            {assignedArbiters.length > 0 && (
              <div className="pt-2 mt-1 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                <UserCheck className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                <span>Escalado nesta mesa:</span>
                <strong className="font-medium text-slate-700 dark:text-slate-200">
                  {assignedArbiters.map((a) => a.name).join(', ')}
                </strong>
              </div>
            )}
          </div>

          {/* Current Active Alert Banner */}
          {hasActiveAlert && existingAlert && (
            <div
              className={`p-3 rounded-lg border text-xs flex items-start justify-between gap-3 ${
                existingAlert.status === 'ATENDENDO'
                  ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-900 text-sky-900 dark:text-sky-200'
                  : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
              }`}
            >
              <div className="space-y-0.5 min-w-0">
                <p className="font-semibold flex items-center gap-1.5">
                  {existingAlert.status === 'ATENDENDO' ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      {existingAlert.acknowledgedByName || 'Árbitro'} está atendendo esta mesa
                    </>
                  ) : (
                    <>
                      <BellRing className="w-3.5 h-3.5 shrink-0" />
                      Chamado ativo ({formatAlertRelativeTime(existingAlert.createdAt)})
                    </>
                  )}
                </p>
                <p className="opacity-85">
                  Destino:{' '}
                  {existingAlert.targetScope === 'ALL'
                    ? 'Todos os árbitros'
                    : existingAlert.targetNames.join(', ') || 'Árbitro específico'}
                </p>
              </div>
              <button
                type="button"
                disabled={closingAlert || submitting}
                onClick={() => void handleCloseActiveAlert()}
                className="px-2.5 py-1.5 text-[11px] font-semibold rounded-md bg-white/80 dark:bg-slate-900/70 border border-current/20 hover:bg-white dark:hover:bg-slate-900 shrink-0 cursor-pointer"
              >
                {closingAlert ? 'Encerrando...' : 'Encerrar'}
              </button>
            </div>
          )}

          {/* Recipient Scope */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Quem deve receber o aviso?
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setTargetScope('ALL');
                  setError(null);
                }}
                className={`min-h-[42px] px-3 py-2 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                  targetScope === 'ALL'
                    ? 'bg-[#0F1E36] text-white border-[#0F1E36] dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                    : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-400'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                Todos os árbitros
              </button>
              <button
                type="button"
                onClick={() => {
                  setTargetScope('SPECIFIC');
                  setError(null);
                }}
                className={`min-h-[42px] px-3 py-2 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                  targetScope === 'SPECIFIC'
                    ? 'bg-[#0F1E36] text-white border-[#0F1E36] dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                    : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-400'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                Árbitro específico
              </button>
            </div>

            {targetScope === 'SPECIFIC' && (
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 max-h-48 overflow-y-auto bg-slate-50/50 dark:bg-slate-950/40">
                {arbitersLoading ? (
                  <div className="p-4 text-xs text-slate-500 flex items-center justify-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Carregando equipe de arbitragem...
                  </div>
                ) : selectableArbiters.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500 text-center">
                    Nenhum árbitro ativo cadastrado. Use &ldquo;Todos os árbitros&rdquo;.
                  </div>
                ) : (
                  selectableArbiters.map((arbiter) => {
                    const uid = arbiter.linkedUid || '';
                    const canReceive = Boolean(uid);
                    const isChecked = Boolean(uid && selectedUids.includes(uid));
                    const isAssigned = Boolean(uid && assignedUidSet.has(uid));

                    return (
                      <button
                        key={arbiter.id}
                        type="button"
                        disabled={!canReceive}
                        onClick={() => {
                          if (uid) toggleRecipientUid(uid);
                        }}
                        className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left transition-colors ${
                          !canReceive
                            ? 'opacity-50 cursor-not-allowed'
                            : isChecked
                              ? 'bg-amber-50/70 dark:bg-amber-950/30 cursor-pointer'
                              : 'hover:bg-white dark:hover:bg-slate-900 cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                              isChecked
                                ? 'bg-[#0F1E36] border-[#0F1E36] text-white dark:bg-slate-100 dark:border-slate-100 dark:text-slate-900'
                                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
                            }`}
                          >
                            {isChecked && <Check className="w-3 h-3" />}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {arbiter.title ? `${arbiter.title} ` : ''}
                              {arbiter.fullName}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {ROLE_LABELS[arbiter.role]}
                              {!canReceive ? ' · Aguardando primeiro login' : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {isAssigned && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                              Escalado
                            </span>
                          )}
                          {arbiter.role === 'ARBITRO_AUXILIAR' && arbiter.canAccessAllBoards && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                              Todas mesas
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Message & Quick Presets */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Orientação ao árbitro
            </label>
            <div className="flex flex-wrap gap-1.5">
              {BOARD_ALERT_PRESETS.map((preset) => {
                const active = message.trim() === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setMessage(preset)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-100 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-400'
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              maxLength={240}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Ex.: Coletar resultado da mesa"
              className="w-full min-h-[42px] px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
            />
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
          <button
            type="button"
            disabled={submitting || closingAlert}
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={submitting || closingAlert}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg disabled:opacity-60 cursor-pointer"
          >
            {submitting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            {hasActiveAlert ? 'Reenviar notificação' : 'Enviar notificação'}
          </button>
        </div>
      </form>
    </div>
  );
}
