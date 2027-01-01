export type UserRole = 'ADMINISTRADOR' | 'ARBITRO_PRINCIPAL' | 'ARBITRO_AUXILIAR';

export type TournamentStatus = 'PLANEJADO' | 'EM_ANDAMENTO' | 'PAUSADO' | 'FINALIZADO';

export type ImportSource = 'CHESS_RESULTS' | 'EXCEL' | 'MANUAL';

export type RoundStatus = 'ABERTA' | 'EM_ANDAMENTO' | 'FINALIZADA';

export type MatchStatus =
  | 'PENDENTE'
  | 'AGUARDANDO_CONFERENCIA'
  | 'APROVADO'
  | 'REJEITADO';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  arbiterId?: string;
  fideId?: string;
  title?: string;
  federation?: string;
  phone?: string;
  active: boolean;
  canAccessAllBoards?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ArbiterRecord {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  title?: string;
  fideId?: string;
  federation?: string;
  phone?: string;
  notes?: string;
  active: boolean;
  canAccessAllBoards?: boolean;
  linkedUid?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TournamentRecord {
  id: string;
  name: string;
  chessResultsUrl?: string;
  location?: string;
  startDate?: string;
  endDate?: string;
  chiefArbiterId?: string;
  chiefArbiterUid?: string;
  chiefArbiterName?: string;
  status: TournamentStatus;
  roundsCount: number;
  playersCount: number;
  organizer?: string;
  timeControl?: string;
  importSource: ImportSource;
  lastSyncAt?: unknown;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlayerDraft {
  startNumber: number;
  title: string;
  name: string;
  fideId: string;
  federation: string;
  rating: number;
  nationalRating: number;
  category: string;
}

export interface PlayerRecord {
  id: string;
  tournamentId: string;
  startNumber: number;
  title?: string;
  name: string;
  fideId?: string;
  federation?: string;
  rating: number;
  nationalRating: number;
  category?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ImportedRoundLink {
  roundNumber: number;
  label: string;
  url: string;
}

export interface ImportedTournamentResponse {
  tournament: {
    name: string;
    chessResultsUrl: string;
    location: string;
    startDate: string;
    endDate: string;
    chiefArbiterName: string;
    organizer: string;
    timeControl: string;
    roundsCount: number;
    playersCount: number;
  };
  players: PlayerDraft[];
  rounds: ImportedRoundLink[];
  cached: boolean;
  fetchedAt: string;
}

export interface ImportedPairing {
  boardNumber: number;
  whiteStartNumber: number;
  whiteTitle: string;
  whiteName: string;
  whiteRating: number;
  blackStartNumber: number;
  blackTitle: string;
  blackName: string;
  blackRating: number;
  chessResultsResult: string;
}

export interface ImportedPairingsResponse {
  tournamentName: string;
  roundNumber: number;
  roundInfo: string;
  chessResultsUrl: string;
  rounds: ImportedRoundLink[];
  pairings: ImportedPairing[];
  cached: boolean;
  fetchedAt: string;
}

export interface ImportedStandingTiebreak {
  label: string;
  value: string;
}

export interface ImportedStandingRow {
  rank: number;
  startNumber: number;
  title: string;
  name: string;
  federation: string;
  rating: number;
  points: string;
  pointsNum: number;
  category?: string;
  gender?: string;
  clubOrCity?: string;
  tiebreaks: ImportedStandingTiebreak[];
}

export interface ImportedStandingsResponse {
  tournamentName: string;
  roundNumber: number;
  heading: string;
  chessResultsUrl: string;
  tiebreakLabels: string[];
  standings: ImportedStandingRow[];
  cached: boolean;
  fetchedAt: string;
}

export interface ImportedPlayerCardRound {
  roundNumber: number;
  boardNumber: number;
  opponentStartNumber: number;
  opponentTitle: string;
  opponentName: string;
  opponentRating: number;
  opponentNationalRating: number;
  opponentFederation: string;
  opponentClub: string;
  opponentPoints: string;
  color: 'white' | 'black' | null;
  result: string;
  pgnUrl?: string;
}

export interface ImportedPlayerCardResponse {
  startNumber: number;
  name: string;
  title: string;
  rank: number;
  points: string;
  ratingInternational: number;
  ratingNational: number;
  performanceRating: number;
  fideRatingDelta: number | null;
  fideRatingDeltaText: string;
  nationalRatingDelta: number | null;
  nationalRatingDeltaText: string;
  federation: string;
  clubOrCity: string;
  fideId: string;
  identNumber: string;
  yearOfBirth: string;
  chessResultsUrl: string;
  rounds: ImportedPlayerCardRound[];
  cached: boolean;
  fetchedAt: string;
}

export interface RoundRecord {
  id: string;
  tournamentId: string;
  roundNumber: number;
  label: string;
  chessResultsUrl?: string;
  status: RoundStatus;
  boardsCount: number;
  syncedAt?: unknown;
  finalizedBy?: string;
  finalizedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MatchRecord {
  id: string;
  tournamentId: string;
  roundNumber: number;
  boardNumber: number;
  whitePlayerId?: string;
  whiteStartNumber?: number;
  whitePlayerName: string;
  whiteTitle?: string;
  whiteFideId?: string;
  whiteFederation?: string;
  whiteRating?: number;
  blackPlayerId?: string;
  blackStartNumber?: number;
  blackPlayerName: string;
  blackTitle?: string;
  blackFideId?: string;
  blackFederation?: string;
  blackRating?: number;
  chessResultsResult?: string;
  submittedResult?: string;
  submittedBy?: string;
  submittedByName?: string;
  submittedAt?: unknown;
  status: MatchStatus;
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: unknown;
  rejectionReason?: string;
  incidentNote?: string;
  assignedArbiterId?: string;
  assignedArbiterUid?: string;
  assignedArbiterName?: string;
  assignedArbiterIds?: string[];
  assignedArbiterUids?: string[];
  assignedArbiterNames?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ResultHistoryRecord {
  id: string;
  tournamentId: string;
  roundNumber: number;
  boardNumber: number;
  matchId: string;
  previousResult: string;
  newResult: string;
  previousStatus: string;
  newStatus: string;
  changedBy: string;
  changedByName: string;
  changedByRole: UserRole;
  reason?: string;
  createdAt?: unknown;
}

export type BoardAlertStatus = 'ABERTO' | 'ATENDENDO' | 'RESOLVIDO';
export type BoardAlertTargetScope = 'ALL' | 'SPECIFIC';

export interface BoardAlertRecord {
  id: string;
  tournamentId: string;
  roundNumber: number;
  boardNumber: number;
  matchId: string;
  whitePlayerName: string;
  blackPlayerName: string;
  targetScope: BoardAlertTargetScope;
  targetUids: string[];
  targetNames: string[];
  message: string;
  status: BoardAlertStatus;
  createdBy: string;
  createdByName: string;
  acknowledgedBy?: string;
  acknowledgedByName?: string;
  acknowledgedAt?: unknown;
  resolvedBy?: string;
  resolvedByName?: string;
  resolvedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type TvBannerTone = 'INFO' | 'WARNING';

export interface TvBannerRecord {
  tournamentId: string;
  message: string;
  tone: TvBannerTone;
  active: boolean;
  updatedBy: string;
  updatedByName: string;
  updatedAt?: unknown;
}

export const ROLE_LABELS: Record<UserRole, string> = {
  ADMINISTRADOR: 'Administrador',
  ARBITRO_PRINCIPAL: 'Árbitro Principal',
  ARBITRO_AUXILIAR: 'Árbitro Auxiliar',
};

export const TOURNAMENT_STATUS_LABELS: Record<TournamentStatus, string> = {
  PLANEJADO: 'Planejado',
  EM_ANDAMENTO: 'Em andamento',
  PAUSADO: 'Pausado',
  FINALIZADO: 'Finalizado',
};

export const MATCH_STATUS_LABELS: Record<MatchStatus, string> = {
  PENDENTE: 'Pendente',
  AGUARDANDO_CONFERENCIA: 'Enviado — Aguardando conferência',
  APROVADO: 'Aprovado',
  REJEITADO: 'Rejeitado',
};

export const ROUND_STATUS_LABELS: Record<RoundStatus, string> = {
  ABERTA: 'Aberta',
  EM_ANDAMENTO: 'Em andamento',
  FINALIZADA: 'Finalizada',
};

export const PRIMARY_RESULT_OPTIONS = ['1 - 0', '½ - ½', '0 - 1'] as const;

export const SPECIAL_RESULT_OPTIONS = [
  { value: 'WO (1 - 0)', label: 'WO 1-0' },
  { value: 'WO (0 - 1)', label: 'WO 0-1' },
  { value: 'Duplo WO', label: '2× WO' },
] as const;

export const ALL_RESULT_OPTIONS = [
  '1 - 0',
  '½ - ½',
  '0 - 1',
  'WO (1 - 0)',
  'WO (0 - 1)',
  'Duplo WO',
] as const;

export const ARBITER_TITLES = ['', 'IA', 'FA', 'NA', 'AR', 'AN', 'AF', 'AI'] as const;
