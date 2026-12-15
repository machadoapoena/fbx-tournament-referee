import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Clock,
  MinusCircle,
  MonitorPlay,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { db } from '../lib/firebase';
import { formatReadableError } from '../lib/firestoreErrors';
import {
  MATCH_STATUS_LABELS,
  type MatchRecord,
  type TournamentRecord,
} from '../types/chessArbiter';
import { getPlayerOutcomes, isNonPlayableMatch, PlayerOutcomeTag } from './ArbiterBoardsView';
import { ChessPawnIcon } from './ChessEmblem';

interface ShowroomModalProps {
  open: boolean;
  onClose: () => void;
  tournamentName?: string;
  roundNumber?: number;
  matches?: MatchRecord[];
  allowSelection?: boolean;
}

interface DustParticle {
  id: number;
  posClass: string;
  sizeClass: string;
  colorClass: string;
  dx: number;
  dy: number;
  rotate: number;
  delay: number;
  duration: number;
}

// Partículas determinísticas para o efeito de desintegração em cinzas (da direita para a esquerda)
const THANOS_DUST_PARTICLES: DustParticle[] = [
  // Onda direita (jogador das pretas)
  { id: 1, posClass: 'left-[88%] top-[18%]', sizeClass: 'w-1.5 h-1.5 rounded-xs', colorClass: 'bg-slate-200', dx: 64, dy: -42, rotate: 95, delay: 0.0, duration: 0.52 },
  { id: 2, posClass: 'left-[84%] top-[34%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-amber-300', dx: 82, dy: -28, rotate: 140, delay: 0.02, duration: 0.48 },
  { id: 3, posClass: 'left-[91%] top-[52%]', sizeClass: 'w-2 h-1 rounded-xs', colorClass: 'bg-slate-300', dx: 58, dy: -56, rotate: -70, delay: 0.03, duration: 0.55 },
  { id: 4, posClass: 'left-[79%] top-[24%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-orange-300', dx: 76, dy: -36, rotate: 110, delay: 0.04, duration: 0.5 },
  { id: 5, posClass: 'left-[86%] top-[68%]', sizeClass: 'w-1.5 h-1.5 rounded-full', colorClass: 'bg-slate-400', dx: 90, dy: -48, rotate: 165, delay: 0.05, duration: 0.54 },
  { id: 6, posClass: 'left-[74%] top-[44%]', sizeClass: 'w-1 h-1.5 rounded-xs', colorClass: 'bg-amber-400', dx: 68, dy: -62, rotate: -120, delay: 0.06, duration: 0.52 },
  { id: 7, posClass: 'left-[82%] top-[78%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-slate-200', dx: 54, dy: -32, rotate: 85, delay: 0.04, duration: 0.46 },
  { id: 8, posClass: 'left-[76%] top-[14%]', sizeClass: 'w-1.5 h-1 rounded-xs', colorClass: 'bg-amber-200', dx: 96, dy: -40, rotate: 130, delay: 0.07, duration: 0.56 },
  { id: 9, posClass: 'left-[69%] top-[58%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-slate-300', dx: 72, dy: -52, rotate: -95, delay: 0.08, duration: 0.5 },
  { id: 10, posClass: 'left-[72%] top-[30%]', sizeClass: 'w-1.5 h-1.5 rounded-xs', colorClass: 'bg-orange-300/90', dx: 84, dy: -26, rotate: 75, delay: 0.09, duration: 0.53 },
  { id: 11, posClass: 'left-[89%] top-[41%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-amber-300', dx: 66, dy: -46, rotate: 150, delay: 0.02, duration: 0.49 },
  { id: 12, posClass: 'left-[66%] top-[74%]', sizeClass: 'w-1.5 h-1 rounded-xs', colorClass: 'bg-slate-400', dx: 78, dy: -58, rotate: -60, delay: 0.1, duration: 0.52 },
  { id: 13, posClass: 'left-[80%] top-[55%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-white/90', dx: 92, dy: -34, rotate: 115, delay: 0.05, duration: 0.47 },
  { id: 14, posClass: 'left-[64%] top-[20%]', sizeClass: 'w-1 h-1.5 rounded-xs', colorClass: 'bg-amber-400/90', dx: 70, dy: -44, rotate: 90, delay: 0.11, duration: 0.51 },

  // Onda central (placar)
  { id: 15, posClass: 'left-[58%] top-[28%]', sizeClass: 'w-1.5 h-1.5 rounded-xs', colorClass: 'bg-slate-200', dx: 88, dy: -50, rotate: 125, delay: 0.12, duration: 0.54 },
  { id: 16, posClass: 'left-[52%] top-[48%]', sizeClass: 'w-2 h-1 rounded-xs', colorClass: 'bg-amber-300', dx: 74, dy: -66, rotate: -105, delay: 0.13, duration: 0.52 },
  { id: 17, posClass: 'left-[48%] top-[22%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-slate-300', dx: 96, dy: -38, rotate: 160, delay: 0.14, duration: 0.56 },
  { id: 18, posClass: 'left-[55%] top-[72%]', sizeClass: 'w-1.5 h-1 rounded-xs', colorClass: 'bg-orange-300', dx: 64, dy: -54, rotate: 80, delay: 0.13, duration: 0.5 },
  { id: 19, posClass: 'left-[44%] top-[60%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-white/85', dx: 82, dy: -42, rotate: -85, delay: 0.15, duration: 0.49 },
  { id: 20, posClass: 'left-[50%] top-[82%]', sizeClass: 'w-1.5 h-1.5 rounded-full', colorClass: 'bg-slate-400', dx: 72, dy: -60, rotate: 135, delay: 0.16, duration: 0.53 },
  { id: 21, posClass: 'left-[41%] top-[36%]', sizeClass: 'w-1 h-1.5 rounded-xs', colorClass: 'bg-amber-400', dx: 90, dy: -32, rotate: 100, delay: 0.17, duration: 0.51 },
  { id: 22, posClass: 'left-[57%] top-[14%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-slate-200', dx: 68, dy: -48, rotate: -115, delay: 0.12, duration: 0.47 },
  { id: 23, posClass: 'left-[46%] top-[44%]', sizeClass: 'w-1.5 h-1.5 rounded-xs', colorClass: 'bg-amber-200', dx: 104, dy: -58, rotate: 145, delay: 0.15, duration: 0.55 },
  { id: 24, posClass: 'left-[38%] top-[74%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-slate-300', dx: 76, dy: -40, rotate: 70, delay: 0.18, duration: 0.5 },
  { id: 25, posClass: 'left-[53%] top-[34%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-orange-300/90', dx: 86, dy: -70, rotate: -75, delay: 0.14, duration: 0.54 },
  { id: 26, posClass: 'left-[42%] top-[16%]', sizeClass: 'w-1.5 h-1 rounded-xs', colorClass: 'bg-slate-400', dx: 62, dy: -44, rotate: 120, delay: 0.18, duration: 0.48 },

  // Onda esquerda (jogador das brancas)
  { id: 27, posClass: 'left-[34%] top-[28%]', sizeClass: 'w-1.5 h-1.5 rounded-xs', colorClass: 'bg-slate-200', dx: 94, dy: -52, rotate: 110, delay: 0.2, duration: 0.53 },
  { id: 28, posClass: 'left-[30%] top-[54%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-amber-300', dx: 78, dy: -36, rotate: -90, delay: 0.22, duration: 0.5 },
  { id: 29, posClass: 'left-[26%] top-[18%]', sizeClass: 'w-2 h-1 rounded-xs', colorClass: 'bg-slate-300', dx: 88, dy: -60, rotate: 155, delay: 0.23, duration: 0.54 },
  { id: 30, posClass: 'left-[22%] top-[42%]', sizeClass: 'w-1 h-1.5 rounded-xs', colorClass: 'bg-orange-300', dx: 70, dy: -46, rotate: 85, delay: 0.24, duration: 0.49 },
  { id: 31, posClass: 'left-[28%] top-[76%]', sizeClass: 'w-1.5 h-1.5 rounded-full', colorClass: 'bg-slate-400', dx: 98, dy: -54, rotate: -130, delay: 0.22, duration: 0.52 },
  { id: 32, posClass: 'left-[18%] top-[64%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-white/90', dx: 82, dy: -38, rotate: 140, delay: 0.25, duration: 0.48 },
  { id: 33, posClass: 'left-[14%] top-[26%]', sizeClass: 'w-1.5 h-1 rounded-xs', colorClass: 'bg-amber-400', dx: 74, dy: -48, rotate: 95, delay: 0.26, duration: 0.51 },
  { id: 34, posClass: 'left-[16%] top-[48%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-slate-200', dx: 92, dy: -64, rotate: -65, delay: 0.27, duration: 0.5 },
  { id: 35, posClass: 'left-[10%] top-[36%]', sizeClass: 'w-1.5 h-1.5 rounded-xs', colorClass: 'bg-amber-200', dx: 84, dy: -42, rotate: 125, delay: 0.28, duration: 0.49 },
  { id: 36, posClass: 'left-[12%] top-[72%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-slate-300', dx: 68, dy: -50, rotate: 105, delay: 0.28, duration: 0.47 },
  { id: 37, posClass: 'left-[8%] top-[56%]', sizeClass: 'w-1.5 h-1 rounded-xs', colorClass: 'bg-orange-300/85', dx: 86, dy: -34, rotate: -110, delay: 0.29, duration: 0.48 },
  { id: 38, posClass: 'left-[20%] top-[84%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-slate-400', dx: 76, dy: -56, rotate: 150, delay: 0.26, duration: 0.5 },
  { id: 39, posClass: 'left-[32%] top-[38%]', sizeClass: 'w-1 h-1 rounded-full', colorClass: 'bg-amber-300/90', dx: 106, dy: -44, rotate: 75, delay: 0.21, duration: 0.52 },
  { id: 40, posClass: 'left-[9%] top-[20%]', sizeClass: 'w-1 h-1.5 rounded-xs', colorClass: 'bg-slate-200/90', dx: 80, dy: -30, rotate: -80, delay: 0.3, duration: 0.46 },
];

export function ShowroomModal({
  open,
  onClose,
  tournamentName: externalTournamentName,
  roundNumber: externalRoundNumber = 1,
  matches: externalMatches,
  allowSelection = false,
}: ShowroomModalProps) {
  const [carouselIndex, setCarouselIndex] = useState(0);

  // Self-managed state when allowSelection is true (e.g., public Showroom from Login screen)
  const [tournaments, setTournaments] = useState<TournamentRecord[]>([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState('');
  const [selectedRound, setSelectedRound] = useState(1);
  const [internalMatches, setInternalMatches] = useState<MatchRecord[]>([]);
  const [loadingTournaments, setLoadingTournaments] = useState(false);
  const [loadingMatches, setLoadingMatches] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Fetch tournaments when opened in selection mode
  useEffect(() => {
    if (!open || !allowSelection) return;

    let cancelled = false;
    setLoadingTournaments(true);
    setLoadError(null);

    getDocs(query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'), limit(100)))
      .then((snap) => {
        if (cancelled) return;
        const list = snap.docs.map((d) => ({
          ...(d.data() as Omit<TournamentRecord, 'id'>),
          id: d.id,
        }));
        setTournaments(list);
        if (list.length > 0) {
          setSelectedTournamentId((prev) => {
            if (prev && list.some((t) => t.id === prev)) return prev;
            const active = list.find((t) => t.status === 'EM_ANDAMENTO') || list[0];
            return active.id;
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(formatReadableError(err, 'Erro ao carregar torneios para o Showroom.'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingTournaments(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, allowSelection]);

  const selectedTournament = useMemo(
    () => tournaments.find((t) => t.id === selectedTournamentId) || null,
    [tournaments, selectedTournamentId],
  );

  const roundOptions = useMemo(() => {
    const count = Math.max(selectedTournament?.roundsCount || 6, 1);
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [selectedTournament?.roundsCount]);

  // Clamp selectedRound when switching to a tournament with fewer rounds
  useEffect(() => {
    if (!allowSelection || !selectedTournament) return;
    const maxRounds = Math.max(selectedTournament.roundsCount || 1, 1);
    if (selectedRound > maxRounds) {
      setSelectedRound(1);
    }
  }, [allowSelection, selectedTournament, selectedRound]);

  // Real-time listener for matches when opened in selection mode
  useEffect(() => {
    if (!open || !allowSelection || !selectedTournamentId) {
      if (allowSelection) {
        setInternalMatches([]);
        setLoadingMatches(false);
      }
      return;
    }

    setLoadingMatches(true);
    setLoadError(null);

    const mQuery = query(
      collection(db, 'tournaments', selectedTournamentId, 'matches'),
      where('roundNumber', '==', selectedRound),
      limit(300),
    );

    const unsubscribe = onSnapshot(
      mQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<MatchRecord, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => a.boardNumber - b.boardNumber);
        setInternalMatches(list);
        setLoadingMatches(false);
      },
      (err) => {
        setLoadingMatches(false);
        setLoadError(formatReadableError(err, 'Erro ao carregar resultados em tempo real.'));
      },
    );

    return () => unsubscribe();
  }, [open, allowSelection, selectedTournamentId, selectedRound]);

  const activeMatches = allowSelection ? internalMatches : externalMatches || [];
  const activeTournamentName = allowSelection
    ? selectedTournament?.name || 'Torneio'
    : externalTournamentName || 'Torneio';
  const activeRoundNumber = allowSelection ? selectedRound : externalRoundNumber;

  const metrics = useMemo(() => {
    const countable = activeMatches.filter((m) => !isNonPlayableMatch(m));
    const total = countable.length;
    const approved = countable.filter((m) => m.status === 'APROVADO').length;
    const completionPct = total > 0 ? Math.round((approved / total) * 100) : 0;
    return { total, approved, completionPct };
  }, [activeMatches]);

  const showroomSlides = useMemo(() => {
    const playable = activeMatches.filter((m) => !isNonPlayableMatch(m));
    return playable.length > 0 ? playable : activeMatches;
  }, [activeMatches]);

  useEffect(() => {
    setCarouselIndex(0);
  }, [open, selectedTournamentId, activeRoundNumber]);

  useEffect(() => {
    if (!open || showroomSlides.length <= 1) return;
    const timer = window.setInterval(() => {
      setCarouselIndex((prev) => (prev + 1) % showroomSlides.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [open, showroomSlides.length]);

  if (!open) return null;

  const totalSlides = showroomSlides.length;
  const safeIndex = totalSlides > 0 ? carouselIndex % totalSlides : 0;
  const currentSlide = totalSlides > 0 ? showroomSlides[safeIndex] : null;
  const slideOutcomes =
    currentSlide && !isNonPlayableMatch(currentSlide)
      ? getPlayerOutcomes(currentSlide.submittedResult || currentSlide.chessResultsResult)
      : { white: null, black: null };
  const slideScore = currentSlide
    ? currentSlide.submittedResult || currentSlide.chessResultsResult || '×'
    : '×';

  const isLoading = allowSelection && (loadingTournaments || loadingMatches);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-3 sm:p-6">
      <div className="max-w-7xl w-full max-h-[94vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col gap-3 bg-slate-50/80 dark:bg-slate-950/70">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <MonitorPlay className="w-5 h-5 text-[#0F1E36] dark:text-slate-100 shrink-0" />
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
                  {activeTournamentName}
                </h2>
                <span className="px-2.5 py-0.5 rounded-md text-xs font-mono font-semibold bg-[#0F1E36] text-white dark:bg-slate-100 dark:text-slate-900">
                  Rodada {activeRoundNumber}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Showroom ao vivo · {metrics.approved}/{metrics.total} mesas aprovadas ({metrics.completionPct}%)
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar Showroom"
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {allowSelection && (
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-1">
              <div className="sm:col-span-8">
                <label htmlFor="showroom-tournament" className="sr-only">
                  Selecionar torneio
                </label>
                <select
                  id="showroom-tournament"
                  value={selectedTournamentId}
                  onChange={(e) => {
                    setSelectedTournamentId(e.target.value);
                    setSelectedRound(1);
                  }}
                  disabled={loadingTournaments || tournaments.length === 0}
                  className="w-full min-h-[40px] px-3 py-2 text-xs sm:text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                >
                  {tournaments.length === 0 && (
                    <option value="">
                      {loadingTournaments ? 'Carregando torneios...' : 'Nenhum torneio cadastrado'}
                    </option>
                  )}
                  {tournaments.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4">
                <label htmlFor="showroom-round" className="sr-only">
                  Selecionar rodada
                </label>
                <select
                  id="showroom-round"
                  value={selectedRound}
                  onChange={(e) => setSelectedRound(Number(e.target.value))}
                  disabled={!selectedTournamentId}
                  className="w-full min-h-[40px] px-3 py-2 text-xs sm:text-sm font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                >
                  {roundOptions.map((r) => (
                    <option key={r} value={r}>
                      Rodada {r}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Showroom Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {loadError ? (
            <div className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{loadError}</span>
            </div>
          ) : isLoading ? (
            <div className="space-y-4">
              <div className="h-44 rounded-2xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
              <div className="grid grid-cols-3 sm:grid-cols-6 md:grid-cols-8 gap-3">
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <div key={n} className="aspect-square rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
                ))}
              </div>
            </div>
          ) : activeMatches.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-2 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
              <MonitorPlay className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Nenhuma mesa encontrada para a Rodada {activeRoundNumber}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Selecione outro torneio ou rodada acima para acompanhar o placar e o mapa de mesas ao vivo.
              </p>
            </div>
          ) : (
            <>
              {/* Football-Broadcast Style Scoreboard Carousel (5s auto-advance) */}
              {currentSlide && (
                <div className="rounded-2xl bg-slate-950 text-white border border-slate-800 p-4 sm:p-6 shadow-lg overflow-hidden">
                  {/* Top Scoreboard Bar */}
                  <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-800">
                    <div className="flex items-center gap-2.5">
                      <span className="px-2.5 py-1 rounded-md bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 font-mono text-xs font-bold tracking-wider">
                        MESA {String(currentSlide.boardNumber).padStart(2, '0')}
                      </span>
                      <span className="text-xs text-slate-300 font-medium">
                        {MATCH_STATUS_LABELS[currentSlide.status]}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono text-slate-400 hidden sm:inline">
                        Atualiza a cada 5s
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setCarouselIndex((prev) => (prev - 1 + totalSlides) % totalSlides)
                        }
                        aria-label="Partida anterior"
                        className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="font-mono text-xs tabular-nums text-slate-300 min-w-[44px] text-center">
                        {safeIndex + 1}/{totalSlides}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setCarouselIndex((prev) => (prev + 1) % totalSlides)
                        }
                        aria-label="Próxima partida"
                        className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Animated Football Scoreboard Row (Thanos Snap Dust Disintegration) */}
                  <div className="relative pt-5">
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.div
                        key={currentSlide.id}
                        initial={{ opacity: 0, filter: 'blur(8px)', scale: 0.985 }}
                        animate={{
                          opacity: 1,
                          filter: 'blur(0px)',
                          scale: 1,
                          transition: {
                            duration: 0.42,
                            ease: [0.22, 1, 0.36, 1],
                          },
                        }}
                        exit={{
                          opacity: [1, 1, 0],
                          transition: {
                            duration: 0.78,
                            times: [0, 0.82, 1],
                            ease: 'easeOut',
                          },
                        }}
                        className="relative grid grid-cols-1 md:grid-cols-11 items-center gap-4"
                      >
                        {/* White Player (dissolve por último na onda da direita para a esquerda) */}
                        <motion.div
                          initial={{ opacity: 1, x: 0, y: 0, filter: 'blur(0px)', scale: 1 }}
                          animate={{ opacity: 1, x: 0, y: 0, filter: 'blur(0px)', scale: 1 }}
                          exit={{
                            opacity: 0,
                            x: 28,
                            y: -14,
                            scale: 0.94,
                            filter: 'blur(14px)',
                            transition: {
                              duration: 0.5,
                              delay: 0.22,
                              ease: [0.4, 0, 0.2, 1],
                            },
                          }}
                          className="md:col-span-4 flex items-center gap-3 min-w-0"
                        >
                          <ChessPawnIcon pieceColor="white" className="w-8 h-8 shrink-0" />
                          <div className="min-w-0 flex flex-col items-start gap-1.5">
                            <div className="flex flex-wrap items-baseline gap-2">
                              {currentSlide.whiteTitle && (
                                <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 font-semibold">
                                  {currentSlide.whiteTitle}
                                </span>
                              )}
                              <span className="font-display text-lg sm:text-2xl font-bold text-white leading-tight break-words">
                                {currentSlide.whitePlayerName}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 flex-wrap">
                              {currentSlide.whiteRating ? (
                                <span className="font-mono text-xs text-slate-400">
                                  Rating {currentSlide.whiteRating}
                                </span>
                              ) : null}
                              {slideOutcomes.white && (
                                <PlayerOutcomeTag outcome={slideOutcomes.white} />
                              )}
                            </div>
                          </div>
                        </motion.div>

                        {/* Center Scoreboard Box (dissolve no meio da onda) */}
                        <motion.div
                          initial={{ opacity: 1, x: 0, y: 0, filter: 'blur(0px)', scale: 1 }}
                          animate={{ opacity: 1, x: 0, y: 0, filter: 'blur(0px)', scale: 1 }}
                          exit={{
                            opacity: 0,
                            x: 32,
                            y: -16,
                            scale: 0.94,
                            filter: 'blur(12px)',
                            transition: {
                              duration: 0.5,
                              delay: 0.11,
                              ease: [0.4, 0, 0.2, 1],
                            },
                          }}
                          className="md:col-span-3 flex flex-col items-center justify-center"
                        >
                          <div className="px-6 py-3 rounded-xl bg-slate-900 border-2 border-slate-700 text-center min-w-[148px]">
                            <div className="font-mono text-3xl sm:text-4xl font-extrabold tabular-nums tracking-tight text-white leading-none">
                              {slideScore}
                            </div>
                            <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mt-1.5">
                              {currentSlide.submittedResult
                                ? currentSlide.status === 'APROVADO'
                                  ? 'Resultado Oficial'
                                  : 'Aguardando Conferência'
                                : 'Em andamento'}
                            </div>
                          </div>
                        </motion.div>

                        {/* Black Player (começa a desintegrar primeiro) */}
                        <motion.div
                          initial={{ opacity: 1, x: 0, y: 0, filter: 'blur(0px)', scale: 1 }}
                          animate={{ opacity: 1, x: 0, y: 0, filter: 'blur(0px)', scale: 1 }}
                          exit={{
                            opacity: 0,
                            x: 36,
                            y: -18,
                            scale: 0.94,
                            filter: 'blur(14px)',
                            transition: {
                              duration: 0.5,
                              delay: 0,
                              ease: [0.4, 0, 0.2, 1],
                            },
                          }}
                          className="md:col-span-4 flex items-center md:flex-row-reverse gap-3 min-w-0"
                        >
                          <ChessPawnIcon pieceColor="black" className="w-8 h-8 shrink-0" />
                          <div className="min-w-0 flex flex-col items-start md:items-end md:text-right gap-1.5">
                            <div className="flex flex-wrap items-baseline md:justify-end gap-2">
                              {currentSlide.blackTitle && (
                                <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 font-semibold">
                                  {currentSlide.blackTitle}
                                </span>
                              )}
                              <span className="font-display text-lg sm:text-2xl font-bold text-white leading-tight break-words">
                                {currentSlide.blackPlayerName}
                              </span>
                            </div>
                            <div className="flex items-center md:justify-end gap-2 flex-wrap">
                              {slideOutcomes.black && (
                                <PlayerOutcomeTag outcome={slideOutcomes.black} />
                              )}
                              {currentSlide.blackRating ? (
                                <span className="font-mono text-xs text-slate-400">
                                  Rating {currentSlide.blackRating}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </motion.div>

                        {/* Camada de cinzas/poeira do estalo (visível somente na saída) */}
                        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-visible">
                          {THANOS_DUST_PARTICLES.map((p) => (
                            <motion.span
                              key={p.id}
                              initial={{ opacity: 0, x: 0, y: 0, scale: 0.4, rotate: 0 }}
                              animate={{ opacity: 0, x: 0, y: 0, scale: 0.4, rotate: 0 }}
                              exit={{
                                opacity: [0, 0.95, 0.72, 0],
                                x: p.dx,
                                y: p.dy,
                                scale: [0.5, 1.35, 0.9, 0.15],
                                rotate: p.rotate,
                                transition: {
                                  duration: p.duration,
                                  delay: p.delay,
                                  ease: [0.22, 1, 0.36, 1],
                                },
                              }}
                              className={`absolute block ${p.posClass} ${p.sizeClass} ${p.colorClass}`}
                            />
                          ))}
                        </div>
                      </motion.div>
                    </AnimatePresence>
                  </div>

                  {/* Smooth 5s Auto-Advance Progress Indicator */}
                  {totalSlides > 1 && (
                    <div className="mt-5 h-0.5 w-full bg-slate-800/80 rounded-full overflow-hidden">
                      <motion.div
                        key={`${currentSlide.id}-${safeIndex}`}
                        initial={{ scaleX: 0 }}
                        animate={{ scaleX: 1 }}
                        transition={{ duration: 5, ease: 'linear' }}
                        style={{ transformOrigin: 'left center' }}
                        className="h-full w-full bg-emerald-500/70"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Legend + Full Board Map for Selected Tournament & Round */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3.5 h-3.5 rounded border-2 border-slate-400 dark:border-slate-500 bg-white dark:bg-slate-900 inline-block" />
                      Falta resultado
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3.5 h-3.5 rounded border-2 border-amber-500 bg-amber-100 dark:bg-amber-950/60 inline-block" />
                      Aguardando conferência
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3.5 h-3.5 rounded border-2 border-emerald-500 bg-emerald-100 dark:bg-emerald-950/60 inline-block" />
                      Aprovado
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3.5 h-3.5 rounded border-2 border-red-500 bg-red-100 dark:bg-red-950/60 inline-block" />
                      Rejeitado
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3.5 h-3.5 rounded border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 inline-block" />
                      BYE / Automática
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-400">
                    Clique em uma mesa para destacá-la no placar
                  </span>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10 gap-3">
                  {activeMatches.map((m) => {
                    const nonPlayable = isNonPlayableMatch(m);
                    const isFeatured = currentSlide?.id === m.id;
                    let tileStyle =
                      'border-slate-400 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100';
                    let icon = <CircleDashed className="w-3.5 h-3.5 text-slate-400" />;

                    if (nonPlayable) {
                      tileStyle =
                        'border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 text-slate-400 dark:text-slate-500 opacity-75';
                      icon = <MinusCircle className="w-3.5 h-3.5 text-slate-400" />;
                    } else if (m.status === 'APROVADO') {
                      tileStyle =
                        'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100';
                      icon = <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />;
                    } else if (m.status === 'AGUARDANDO_CONFERENCIA') {
                      tileStyle =
                        'border-amber-500 bg-amber-50/80 dark:bg-amber-950/40 text-amber-950 dark:text-amber-100';
                      icon = <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />;
                    } else if (m.status === 'REJEITADO') {
                      tileStyle =
                        'border-red-500 bg-red-50/80 dark:bg-red-950/40 text-red-950 dark:text-red-100';
                      icon = <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />;
                    }

                    const slideIdx = showroomSlides.findIndex((s) => s.id === m.id);

                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          if (slideIdx >= 0) setCarouselIndex(slideIdx);
                        }}
                        title={`Mesa ${String(m.boardNumber).padStart(2, '0')}: ${m.whitePlayerName} × ${m.blackPlayerName}`}
                        className={`aspect-square min-h-[86px] rounded-xl border-2 p-2.5 flex flex-col justify-between text-left transition-all duration-500 ease-out cursor-pointer ${tileStyle} ${
                          isFeatured
                            ? 'ring-2 ring-offset-2 ring-[#0F1E36] dark:ring-white dark:ring-offset-slate-900 scale-[1.03]'
                            : 'hover:-translate-y-0.5'
                        }`}
                      >
                        <div className="w-full flex items-center justify-between gap-1">
                          <span className="text-[10px] font-medium uppercase tracking-wider opacity-70">
                            Mesa
                          </span>
                          {icon}
                        </div>

                        <div className="w-full text-center font-mono text-2xl font-bold tabular-nums leading-none">
                          {String(m.boardNumber).padStart(2, '0')}
                        </div>

                        <div className="w-full text-center font-mono text-[11px] font-semibold truncate opacity-85">
                          {nonPlayable ? 'BYE' : m.submittedResult || 'Sem placar'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
