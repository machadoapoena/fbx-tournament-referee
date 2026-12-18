import { useEffect, useState } from 'react';
import { Check, Copy, QrCode, X } from 'lucide-react';
import { buildShowroomPublicUrl } from '../lib/showroomUrl';
import type { TournamentRecord } from '../types/chessArbiter';

interface ShowroomQrModalProps {
  open: boolean;
  onClose: () => void;
  tournament: TournamentRecord | null;
}

export function ShowroomQrModal({ open, onClose, tournament }: ShowroomQrModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrError, setQrError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const publicUrl = tournament ? buildShowroomPublicUrl(tournament.id) : '';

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
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-center">
            {qrError ? (
              <p className="text-xs text-red-600 text-center py-8">{qrError}</p>
            ) : qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`QR Code do Showroom de ${tournament.name}`}
                className="w-56 h-56 object-contain"
              />
            ) : (
              <div className="w-56 h-56 bg-slate-100 rounded-lg animate-pulse" />
            )}
          </div>

          <p className="text-xs text-center text-slate-600 dark:text-slate-400 leading-relaxed">
            Jogadores e acompanhantes podem escanear este QR Code ou abrir o link para acompanhar
            mesas e classificação ao vivo sem fazer login.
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
