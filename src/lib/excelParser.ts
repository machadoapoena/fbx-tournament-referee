import type { ImportedPairing, PlayerDraft } from '../types/chessArbiter';

function normalizeCell(val: unknown): string {
  return String(val ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseIntSafe(val: unknown): number {
  const digits = normalizeCell(val).replace(/[^\d]/g, '');
  if (!digits) return 0;
  const num = parseInt(digits, 10);
  return Number.isFinite(num) ? Math.min(4000, num) : 0;
}

export async function parsePlayersFromExcel(file: File): Promise<{
  players: PlayerDraft[];
  detectedTitle: string;
}> {
  const XLSX = await import('xlsx');
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('A planilha enviada não possui abas legíveis.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });

  if (rows.length < 2) {
    throw new Error('A planilha não contém linhas suficientes para importar jogadores.');
  }

  let detectedTitle = '';
  let headerRowIndex = -1;

  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const rowLower = rows[i].map((c) => normalizeCell(c).toLowerCase());
    if (
      rowLower.some((c) => c === 'name' || c === 'nome' || c === 'player' || c === 'jogador') &&
      rowLower.some((c) => c.includes('no') || c.includes('nr') || c.includes('fide') || c.includes('rtg'))
    ) {
      headerRowIndex = i;
      break;
    }
    if (!detectedTitle && rows[i].length > 0) {
      const candidate = normalizeCell(rows[i][0]);
      if (candidate.length >= 4 && i < 3) {
        detectedTitle = candidate.slice(0, 200);
      }
    }
  }

  if (headerRowIndex === -1) {
    throw new Error(
      'Cabeçalho não reconhecido. Certifique-se de enviar a planilha padrão do Chess-Results/Swiss-Manager contendo colunas como No., Name/Nome, FideID, FED e Rtg.',
    );
  }

  const headers = rows[headerRowIndex].map((c) => normalizeCell(c).toLowerCase());
  const idxNo = headers.findIndex((h) => h === 'no.' || h === 'nr' || h === 'snr' || h === 'no');
  const idxTitle = headers.findIndex((h) => h === 'title' || h === 'tit' || h === 'título' || h === '');
  const idxName = headers.findIndex((h) => h === 'name' || h === 'nome' || h === 'player' || h === 'jogador');
  const idxFide = headers.findIndex((h) => h.includes('fideid') || h.includes('fide id') || h === 'id');
  const idxFed = headers.findIndex((h) => h === 'fed' || h === 'land' || h === 'federação');
  const idxRtgI = headers.findIndex((h) => h === 'rtgi' || h === 'rtg' || h === 'elo' || h === 'rating');
  const idxRtgN = headers.findIndex((h) => h === 'rtgn' || h === 'rtg nat' || h === 'rating nacional');
  const idxTyp = headers.findIndex((h) => h === 'typ' || h === 'cat' || h === 'categoria');

  const players: PlayerDraft[] = [];
  for (let r = headerRowIndex + 1; r < rows.length; r++) {
    const row = rows[r];
    const name = idxName >= 0 ? normalizeCell(row[idxName]) : '';
    if (!name || /^(total|média|average|anzahl)/i.test(name)) continue;

    const startNumber =
      idxNo >= 0 ? parseIntSafe(row[idxNo]) || players.length + 1 : players.length + 1;
    const title =
      idxTitle >= 0 && idxTitle !== idxName ? normalizeCell(row[idxTitle]).slice(0, 16) : '';
    const fideId =
      idxFide >= 0 ? normalizeCell(row[idxFide]).replace(/[^\d]/g, '').slice(0, 24) : '';
    const federation = idxFed >= 0 ? normalizeCell(row[idxFed]).toUpperCase().slice(0, 10) : '';
    const rating = idxRtgI >= 0 ? parseIntSafe(row[idxRtgI]) : 0;
    const nationalRating = idxRtgN >= 0 ? parseIntSafe(row[idxRtgN]) : 0;
    const category = idxTyp >= 0 ? normalizeCell(row[idxTyp]).slice(0, 32) : '';

    players.push({
      startNumber,
      title,
      name: name.slice(0, 160),
      fideId,
      federation,
      rating,
      nationalRating,
      category,
    });
  }

  if (players.length === 0) {
    throw new Error('Nenhum jogador válido foi encontrado após o cabeçalho da planilha.');
  }

  return { players, detectedTitle };
}

export async function parsePairingsFromExcel(file: File): Promise<ImportedPairing[]> {
  const XLSX = await import('xlsx');
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('A planilha enviada não possui abas legíveis.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });

  let headerRowIndex = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const rowLower = rows[i].map((c) => normalizeCell(c).toLowerCase());
    if (
      rowLower.some((c) => c === 'white' || c === 'brancas' || c === 'weiß') &&
      rowLower.some((c) => c === 'black' || c === 'negras' || c === 'pretas' || c === 'schwarz')
    ) {
      headerRowIndex = i;
      break;
    }
  }

  if (headerRowIndex === -1) {
    throw new Error(
      'Cabeçalho de emparceiramento não reconhecido. Utilize a planilha exportada do Chess-Results com colunas Bo./Mesa, White/Brancas, Result e Black/Negras.',
    );
  }

  const headers = rows[headerRowIndex].map((c) => normalizeCell(c).toLowerCase());
  const idxBoard = headers.findIndex((h) => h === 'bo.' || h === 'br.' || h === 'mesa' || h === 'board');
  const idxWhite = headers.findIndex((h) => h === 'white' || h === 'brancas' || h === 'weiß');
  const idxBlack = headers.findIndex((h) => h === 'black' || h === 'negras' || h === 'pretas' || h === 'schwarz');
  const idxResult = headers.findIndex((h) => h === 'result' || h === 'resultado' || h === 'res.');

  const pairings: ImportedPairing[] = [];
  for (let r = headerRowIndex + 1; r < rows.length; r++) {
    const row = rows[r];
    const whiteName = idxWhite >= 0 ? normalizeCell(row[idxWhite]) : '';
    const blackName = idxBlack >= 0 ? normalizeCell(row[idxBlack]) : '';
    if (!whiteName && !blackName) continue;

    const boardNumber =
      idxBoard >= 0 ? parseIntSafe(row[idxBoard]) || pairings.length + 1 : pairings.length + 1;
    const rawResult = idxResult >= 0 ? normalizeCell(row[idxResult]) : '';

    pairings.push({
      boardNumber,
      whiteStartNumber: 0,
      whiteTitle: '',
      whiteName: (whiteName || 'BYE').slice(0, 160),
      whiteRating: 0,
      blackStartNumber: 0,
      blackTitle: '',
      blackName: (blackName || 'BYE').slice(0, 160),
      blackRating: 0,
      chessResultsResult: rawResult.replace(/0\.5/g, '½').slice(0, 32),
    });
  }

  if (pairings.length === 0) {
    throw new Error('Nenhuma mesa válida encontrada na planilha de emparceiramento.');
  }

  return pairings;
}
