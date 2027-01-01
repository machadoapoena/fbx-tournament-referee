import React, { useEffect, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { AlertTriangle, Info, Megaphone, Send, Trash2, X } from 'lucide-react';
import { db } from '../lib/firebase';
import { formatReadableError, handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import type { TvBannerRecord, TvBannerTone, UserProfile } from '../types/chessArbiter';

interface TvBannerModalProps {
  open: boolean;
  tournamentId: string;
  tournamentName: string;
  currentBanner: TvBannerRecord | null;
  profile: UserProfile | null;
  userUid: string;
  onClose: () => void;
  onSaved: (feedback: string) => void;
}

const MAX_BANNER_LENGTH = 240;

const QUICK_PRESETS: Array<{ label: string; text: string; tone: TvBannerTone }> = [
  {
    label: 'Próxima rodada',
    text: 'Atenção: próxima rodada prevista para começar às __:__.',
    tone: 'INFO',
  },
  {
    label: 'Silêncio no salão',
    text: 'Pedimos silêncio no salão de jogos enquanto houver partidas em andamento.',
    tone: 'INFO',
  },
  {
    label: 'Celulares',
    text: 'Lembrete: celulares e dispositivos eletrônicos devem permanecer desligados na área de jogo.',
    tone: 'WARNING',
  },
  {
    label: 'Premiação',
    text: 'A cerimônia de premiação será realizada logo após o encerramento da última rodada.',
    tone: 'INFO',
  },
];

export function TvBannerModal({
  open,
  tournamentId,
  tournamentName,
  currentBanner,
  profile,
  userUid,
  onClose,
  onSaved,
}: TvBannerModalProps) {
  const [message, setMessage] = useState('');
  const [tone, setTone] = useState<TvBannerTone>('INFO');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMessage(currentBanner?.active ? currentBanner.message : '');
    setTone(currentBanner?.active ? currentBanner.tone : 'INFO');
    setError(null);
    setBusy(false);
  }, [open, currentBanner]);

  if (!open) return null;

  const trimmed = message.trim();
  const hasLiveBanner = Boolean(currentBanner?.active && currentBanner.message.trim());

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed) {
      setError('Digite a mensagem que será exibida na TV.');
      return;
    }

    setBusy(true);
    setError(null);
    const path = `tournaments/${tournamentId}/tv_banner/current`;
    try {
      const safeName = (profile?.displayName?.trim() || profile?.email?.trim() || 'Arbitragem').slice(
        0,
        120,
      );
      await setDoc(doc(db, 'tournaments', tournamentId, 'tv_banner', 'current'), {
        tournamentId,
        message: trimmed.slice(0, MAX_BANNER_LENGTH),
        tone,
        active: true,
        updatedBy: userUid,
        updatedByName: safeName,
        updatedAt: serverTimestamp(),
      });
      onSaved('Recado publicado na TV em tempo real.');
      onClose();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
      setError(formatReadableError(err, 'Não foi possível publicar o recado na TV.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setBusy(true);
    setError(null);
    const path = `tournaments/${tournamentId}/tv_banner/current`;
    try {
      await deleteDoc(doc(db, 'tournaments', tournamentId, 'tv_banner', 'current'));
      onSaved('Recado removido da TV.');
      onClose();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
      setError(formatReadableError(err, 'Não foi possível remover o recado da TV.'));
    } finally {
      setBusy(false);
    }
  };

  const previewText = trimmed || 'Prévia do recado que aparecerá no topo do Modo TV...';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tv-banner-modal-title"
    >
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#0F1E36] dark:bg-slate-100 text-white dark:text-slate-900 inline-flex items-center justify-center shrink-0">
              <Megaphone className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3
                id="tv-banner-modal-title"
                className="font-display text-base font-bold text-slate-900 dark:text-slate-100 truncate"
              >
                Recado ao vivo na TV
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {tournamentName} · Faixa no topo do Modo TV
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Fechar modal de recado na TV"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handlePublish} className="p-5 space-y-4 overflow-y-auto">
          {hasLiveBanner && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/70 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                  Recado ativo na TV agora
                </p>
                <p className="text-xs text-slate-700 dark:text-slate-200 truncate mt-0.5">
                  {currentBanner?.message}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRemove()}
                className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold text-red-700 dark:text-red-300 bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 hover:bg-red-50 dark:hover:bg-red-950/50 cursor-pointer shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remover
              </button>
            </div>
          )}

          {/* Tone Selection */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Estilo da faixa
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTone('INFO')}
                className={`min-h-[42px] px-3 py-2 rounded-xl border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                  tone === 'INFO'
                    ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-500 text-sky-900 dark:text-sky-100 ring-1 ring-sky-500/40'
                    : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold">Informativo</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Azul discreto de transmissão
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTone('WARNING')}
                className={`min-h-[42px] px-3 py-2 rounded-xl border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                  tone === 'WARNING'
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-500 text-amber-950 dark:text-amber-100 ring-1 ring-amber-500/40'
                    : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold">Destaque / Urgente</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Âmbar para chamar atenção
                  </div>
                </div>
              </button>
            </div>
          </div>

          {/* Quick Presets */}
          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Modelos rápidos
            </span>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setMessage(preset.text);
                    setTone(preset.tone);
                    setError(null);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Message Input */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="tv-banner-message"
                className="text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Texto do aviso
              </label>
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                {message.length}/{MAX_BANNER_LENGTH}
              </span>
            </div>
            <textarea
              id="tv-banner-message"
              rows={3}
              maxLength={MAX_BANNER_LENGTH}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Ex.: Rodada 4 prevista para 14h30. Todos os jogadores devem retornar ao salão 5 minutos antes."
              className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F1E36] dark:focus:ring-slate-200 resize-none"
            />
          </div>

          {/* Live TV Preview */}
          <div className="space-y-1.5">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Prévia no topo da TV
            </span>
            <div
              className={`rounded-xl px-3.5 py-2.5 border flex items-center gap-2.5 overflow-hidden ${
                tone === 'WARNING'
                  ? 'bg-amber-950/95 border-amber-500/50 text-amber-100'
                  : 'bg-sky-950/95 border-sky-500/40 text-sky-100'
              }`}
            >
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold uppercase tracking-wider shrink-0 ${
                  tone === 'WARNING'
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-sky-500/25 text-sky-200 border border-sky-400/40'
                }`}
              >
                Aviso da Arbitragem
              </span>
              <span
                className={`text-xs sm:text-sm font-semibold truncate ${
                  trimmed ? '' : 'opacity-50 italic font-normal'
                }`}
              >
                {previewText}
              </span>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Footer Actions */}
          <div className="pt-2 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="min-h-[40px] px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy || !trimmed}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 rounded-lg cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Send className="w-3.5 h-3.5" />
              {busy ? 'Salvando...' : hasLiveBanner ? 'Atualizar na TV' : 'Publicar na TV'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
