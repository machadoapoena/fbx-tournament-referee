import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, QrCode, X } from 'lucide-react';
import { buildShowroomPublicUrl } from '../lib/showroomUrl';
import type { TournamentRecord } from '../types/chessArbiter';

interface ShowroomQrModalProps {
  open: boolean;
  onClose: () => void;
  tournament: TournamentRecord | null;
  currentRound?: number;
}

type QrLinkTarget = 'AUTO' | 'ROUND' | 'STANDINGS';

export function ShowroomQrModal({
  open,
  onClose,
  tournament,
  currentRound,
}: ShowroomQrModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrError, setQrError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [linkTarget, setLinkTarget] = useState<QrLinkTarget>('AUTO');
  const [fixedRound, setFixedRound] = useState<number>(() => Math.max(1, currentRound || 1));

  const maxRounds = Math.max(tournament?.roundsCount || 6, 1);

  const roundOptions = useMemo(
    () => Array.from({ length: maxRounds }, (_, idx) => idx + 1),
    [maxRounds],
  );

  useEffect(() => {
    if (!open) return;
    setLinkTarget('AUTO');
    const initial = Math.min(Math.max(1, currentRound || 1), maxRounds);
    setFixedRound(initial);
    setCopied(false);
  }, [open, tournament?.id, currentRound, maxRounds]);

  const publicUrl = useMemo(() => {
    if (!tournament) return '';
    if (linkTarget === 'ROUND') {
      return buildShowroomPublicUrl(tournament.id, { roundNumber: fixedRound });
    }
    if (linkTarget === 'STANDINGS') {
      return buildShowroomPublicUrl(tournament.id, { tab: 'STANDINGS' });
    }
    return buildShowroomPublicUrl(tournament.id);
  }, [tournament, linkTarget, fixedRound]);

  useEffect(() => {
    setCopied(false);
  }, [publicUrl]);

  useEffect(() => {
    if (!open || !publicUrl) {
      setQrDataUrl('');
      setQrError(null);
      setCopied(false);
      return;
    }

    let cancelled = false;
    setQrError(null);

    import('qrcode')
      .then(({ default: QRCode }) =>
        QRCode.toDataURL(publicUrl, {
          width: 320,
          margin: 2,
          errorCorrectionLevel: 'M',
          color: {
            dark: '#0F1E36',
            light: '#FFFFFF',
          },
        }),
      )
      .then((dataUrl) => {
        if (!cancelled) {
          setQrDataUrl(dataUrl);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrError('Não foi possível gerar o QR Code neste navegador.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, publicUrl]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !tournament) return null;

  const handleCopy = async () => {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      const input = document.createElement('input');
      input.value = publicUrl;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  };

  const helperText =
    linkTarget === 'ROUND'
      ? `Abre diretamente na Rodada ${fixedRound} deste torneio, ideal para compartilhar após o emparceiramento.`
      : linkTarget === 'STANDINGS'
        ? 'Abre diretamente na aba de Classificação oficial deste torneio, sem precisar fazer login.'
        : 'Abre automaticamente na rodada mais recente do torneio. Ideal para imprimir e manter o mesmo QR durante todo o evento.';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="showroom-qr-title"
        className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#0F1E36]/10 dark:bg-slate-800 text-[#0F1E36] dark:text-slate-200 flex items-center justify-center shrink-0">
              <QrCode className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="showroom-qr-title"
                className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate"
              >
                Showroom Público
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {tournament.name}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar QR Code"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Destination selector */}
          <div className="space-y-2">
            <div
              role="radiogroup"
              aria-label="Destino do link do Showroom"
              className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              {(
                [
                  { id: 'AUTO', label: 'Rodada atual' },
                  { id: 'ROUND', label: 'Rodada fixa' },
                  { id: 'STANDINGS', label: 'Classificação' },
                ] as const
              ).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={linkTarget === option.id}
                  onClick={() => setLinkTarget(option.id)}
                  className={`min-h-[34px] px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer truncate ${
                    linkTarget === option.id
                      ? 'bg-[#0F1E36] text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            {linkTarget === 'ROUND' && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <label
                  htmlFor="qr-fixed-round"
                  className="text-xs font-medium text-slate-600 dark:text-slate-300"
                >
                  Abrir direto na rodada:
                </label>
                <select
                  id="qr-fixed-round"
                  value={fixedRound}
                  onChange={(e) => setFixedRound(Number(e.target.value))}
                  className="min-h-[32px] px-2.5 py-1 text-xs font-mono font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                >
                  {roundOptions.map((r) => (
                    <option key={r} value={r}>
                      Rodada {r}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-center">
            {qrError ? (
              <p className="text-xs text-red-600 text-center py-8">{qrError}</p>
            ) : qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`QR Code do Showroom de ${tournament.name}`}
                className="w-52 h-52 object-contain"
              />
            ) : (
              <div className="w-52 h-52 bg-slate-100 rounded-lg animate-pulse" />
            )}
          </div>

          <p className="text-xs text-center text-slate-600 dark:text-slate-400 leading-relaxed">
            {helperText}
          </p>

          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={publicUrl}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="Link público do Showroom"
              className="flex-1 min-w-0 min-h-[38px] px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-700 dark:text-slate-300"
            />
            <button
              type="button"
              onClick={() => void handleCopy()}
              className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer shrink-0 ${
                copied
                  ? 'bg-emerald-600 text-white'
                  : 'bg-[#0F1E36] hover:bg-[#192F52] text-white dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200'
              }`}
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copiado!' : 'Copiar link'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
