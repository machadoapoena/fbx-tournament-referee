import type { jsPDF as JsPDFType } from 'jspdf';
import type { MatchRecord, TournamentRecord } from '../types/chessArbiter';

function isNonPlayable(match: MatchRecord): boolean {
  const white = (match.whitePlayerName || '').trim().toLowerCase();
  const black = (match.blackPlayerName || '').trim().toLowerCase();
  const cr = (match.chessResultsResult || '').trim().toLowerCase();
  const sub = (match.submittedResult || '').trim().toLowerCase();

  return (
    white === 'bye' ||
    black === 'bye' ||
    white.includes('not paired') ||
    black.includes('not paired') ||
    cr === 'bye' ||
    cr.includes('not paired') ||
    sub === 'bye'
  );
}

function buildSlug(name?: string): string {
  const safeSlug = (name || 'torneio')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return safeSlug || 'torneio';
}

function formatGeneratedAt(): string {
  return new Date().toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatPlayerLine(name: string, title?: string, rating?: number): string {
  const prefix = title ? `${title} ` : '';
  const rtg = rating && rating > 0 ? ` (${rating})` : '';
  return `${prefix}${name}${rtg}`;
}

export interface ExportPairingsPdfOptions {
  tournament: TournamentRecord | null;
  roundNumber: number;
  matches: MatchRecord[];
}

export async function exportPairingsWallSheetPdf({
  tournament,
  roundNumber,
  matches,
}: ExportPairingsPdfOptions): Promise<{ fileName: string; count: number }> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const sorted = [...matches].sort((a, b) => a.boardNumber - b.boardNumber);
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const tournamentTitle = tournament?.name || 'Torneio de Xadrez';
  const generatedAt = formatGeneratedAt();
  const hasArbiters = sorted.some((m) => Boolean(m.assignedArbiterName?.trim()));

  // Header Banner
  pdf.setFillColor(15, 30, 54);
  pdf.rect(0, 0, 210, 27, 'F');

  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13);
  pdf.text(tournamentTitle, 13, 11, { maxWidth: 184 });

  const metaParts = [
    `Emparceiramento · Rodada ${roundNumber}`,
    `${sorted.length} mesa(s)`,
    tournament?.timeControl ? `Ritmo: ${tournament.timeControl}` : '',
    tournament?.location || '',
  ].filter(Boolean);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.text(metaParts.join('  ·  '), 13, 19.5, { maxWidth: 184 });

  const bodyRows = sorted.map((m) => {
    const nonPlayable = isNonPlayable(m);
    const whiteLabel = formatPlayerLine(m.whitePlayerName, m.whiteTitle, m.whiteRating);
    const blackLabel = formatPlayerLine(m.blackPlayerName, m.blackTitle, m.blackRating);
    const scoreBox = nonPlayable ? 'BYE' : '_____ : _____';

    return hasArbiters
      ? [
          String(m.boardNumber).padStart(2, '0'),
          whiteLabel,
          scoreBox,
          blackLabel,
          nonPlayable ? '—' : m.assignedArbiterName?.trim() || '—',
        ]
      : [String(m.boardNumber).padStart(2, '0'), whiteLabel, scoreBox, blackLabel];
  });

  autoTable(pdf, {
    startY: 32,
    head: [
      hasArbiters
        ? ['Mesa', 'Brancas', 'Placar', 'Negras', 'Árbitro']
        : ['Mesa', 'Brancas', 'Placar', 'Negras'],
    ],
    body: bodyRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: { top: 2.6, right: 2.4, bottom: 2.6, left: 2.4 },
      textColor: [15, 23, 42],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      valign: 'middle',
    },
    headStyles: {
      fillColor: [15, 30, 54],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: hasArbiters
      ? {
          0: { halign: 'center', cellWidth: 13, fontStyle: 'bold' },
          1: { cellWidth: 59 },
          2: { halign: 'center', cellWidth: 26, fontStyle: 'bold' },
          3: { cellWidth: 59 },
          4: { cellWidth: 27 },
        }
      : {
          0: { halign: 'center', cellWidth: 14, fontStyle: 'bold' },
          1: { cellWidth: 71 },
          2: { halign: 'center', cellWidth: 28, fontStyle: 'bold' },
          3: { cellWidth: 71 },
        },
    margin: { left: 13, right: 13, bottom: 16 },
    didDrawPage: () => {
      const pageCount = pdf.getNumberOfPages();
      const pageCurrent = pdf.getCurrentPageInfo().pageNumber;
      pdf.setFontSize(8);
      pdf.setTextColor(100, 116, 139);
      pdf.text(`Emitido em ${generatedAt}`, 13, 289);
      pdf.text(`Página ${pageCurrent} de ${pageCount}`, 197, 289, { align: 'right' });
    },
  });

  const fileName = `${buildSlug(tournament?.name)}_rodada_${roundNumber}_emparceiramento.pdf`;
  pdf.save(fileName);
  return { fileName, count: sorted.length };
}

export interface ExportMatchSlipsPdfOptions {
  tournament: TournamentRecord | null;
  roundNumber: number;
  matches: MatchRecord[];
  rangeSuffix?: string;
}

function drawCheckbox(pdf: JsPDFType, x: number, y: number, size = 3.2) {
  pdf.setDrawColor(51, 65, 85);
  pdf.setLineWidth(0.35);
  pdf.rect(x, y, size, size, 'S');
}

export async function exportMatchSlipsPdf({
  tournament,
  roundNumber,
  matches,
  rangeSuffix,
}: ExportMatchSlipsPdfOptions): Promise<{ fileName: string; count: number }> {
  const playable = [...matches]
    .filter((m) => !isNonPlayable(m))
    .sort((a, b) => a.boardNumber - b.boardNumber);

  if (playable.length === 0) {
    return { fileName: '', count: 0 };
  }

  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const tournamentTitle = tournament?.name || 'Torneio de Xadrez';
  const generatedAt = formatGeneratedAt();

  // 4 slips per A4 page (210mm x 297mm)
  const marginX = 13;
  const slipW = 184;
  const slipH = 63;
  const startY = 10;
  const gapY = 5.5;
  const slipsPerPage = 4;
  const totalPages = Math.ceil(playable.length / slipsPerPage);

  playable.forEach((match, idx) => {
    const slotOnPage = idx % slipsPerPage;
    const pageIndex = Math.floor(idx / slipsPerPage);

    if (idx > 0 && slotOnPage === 0) {
      pdf.addPage();
    }

    // Page footer on the first slip of each page
    if (slotOnPage === 0) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.5);
      pdf.setTextColor(100, 116, 139);
      pdf.text(
        `Súmulas Oficiais · Rodada ${roundNumber} · Emitido em ${generatedAt}`,
        marginX,
        291,
      );
      pdf.text(`Página ${pageIndex + 1} de ${totalPages}`, 197, 291, { align: 'right' });
    }

    const y = startY + slotOnPage * (slipH + gapY);

    // Outer slip frame
    pdf.setDrawColor(148, 163, 184);
    pdf.setLineWidth(0.35);
    pdf.setFillColor(255, 255, 255);
    pdf.roundedRect(marginX, y, slipW, slipH, 1.5, 1.5, 'FD');

    // Top bar
    pdf.setFillColor(15, 30, 54);
    pdf.rect(marginX, y, slipW, 8.5, 'F');

    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    const headerLeft = `${tournamentTitle.slice(0, 54)}  ·  RODADA ${roundNumber}`;
    pdf.text(headerLeft, marginX + 3.5, y + 5.6);

    const boardBadge = `MESA ${String(match.boardNumber).padStart(2, '0')}`;
    const arbiterRight = match.assignedArbiterName
      ? `Árb: ${match.assignedArbiterName.slice(0, 24)}   |   ${boardBadge}`
      : boardBadge;
    pdf.text(arbiterRight, marginX + slipW - 3.5, y + 5.6, { align: 'right' });

    // Middle Players & Result Zone
    const midY = y + 10.5;
    const midH = 22.5;
    const sideW = 70;
    const centerW = slipW - sideW * 2; // 44mm

    // Subtle divider lines between White | Result | Black
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.25);
    pdf.line(marginX + sideW, midY, marginX + sideW, midY + midH);
    pdf.line(marginX + sideW + centerW, midY, marginX + sideW + centerW, midY + midH);

    // WHITE PLAYER (Left)
    const whiteX = marginX + 3.5;
    pdf.setDrawColor(15, 23, 42);
    pdf.setLineWidth(0.35);
    pdf.rect(whiteX, midY + 1.5, 2.8, 2.8, 'S');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7);
    pdf.setTextColor(71, 85, 105);
    pdf.text('BRANCAS', whiteX + 4.2, midY + 3.8);

    const whiteFull = [match.whiteTitle, match.whitePlayerName].filter(Boolean).join(' ');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text(whiteFull, whiteX, midY + 9.5, { maxWidth: sideW - 7 });

    const whiteMetaParts = [
      match.whiteRating && match.whiteRating > 0 ? `Rtg: ${match.whiteRating}` : '',
      match.whiteFideId ? `FIDE: ${match.whiteFideId}` : '',
    ].filter(Boolean);
    if (whiteMetaParts.length > 0) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.2);
      pdf.setTextColor(100, 116, 139);
      pdf.text(whiteMetaParts.join(' · '), whiteX, midY + 19.5, { maxWidth: sideW - 7 });
    }

    // RESULT CHECKBOXES (Center)
    const centerX = marginX + sideW;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.8);
    pdf.setTextColor(71, 85, 105);
    pdf.text('RESULTADO', centerX + centerW / 2, midY + 3.6, { align: 'center' });

    const boxStartX = centerX + 5.5;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(15, 23, 42);

    drawCheckbox(pdf, boxStartX, midY + 5.5, 3.1);
    pdf.text('1 - 0  (Brancas)', boxStartX + 4.5, midY + 8.1);

    drawCheckbox(pdf, boxStartX, midY + 10.2, 3.1);
    pdf.text('1/2 - 1/2  (Empate)', boxStartX + 4.5, midY + 12.8);

    drawCheckbox(pdf, boxStartX, midY + 14.9, 3.1);
    pdf.text('0 - 1  (Negras)', boxStartX + 4.5, midY + 17.5);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.6);
    pdf.setTextColor(71, 85, 105);
    pdf.text('WO:', boxStartX, midY + 21.8);
    drawCheckbox(pdf, boxStartX + 6.5, midY + 19.6, 2.6);
    pdf.text('Br', boxStartX + 10, midY + 21.8);
    drawCheckbox(pdf, boxStartX + 16, midY + 19.6, 2.6);
    pdf.text('Ng', boxStartX + 19.5, midY + 21.8);
    drawCheckbox(pdf, boxStartX + 25.5, midY + 19.6, 2.6);
    pdf.text('2x', boxStartX + 29, midY + 21.8);

    // BLACK PLAYER (Right)
    const blackX = marginX + sideW + centerW + 3.5;
    pdf.setFillColor(15, 23, 42);
    pdf.rect(blackX, midY + 1.5, 2.8, 2.8, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7);
    pdf.setTextColor(71, 85, 105);
    pdf.text('NEGRAS', blackX + 4.2, midY + 3.8);

    const blackFull = [match.blackTitle, match.blackPlayerName].filter(Boolean).join(' ');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text(blackFull, blackX, midY + 9.5, { maxWidth: sideW - 7 });

    const blackMetaParts = [
      match.blackRating && match.blackRating > 0 ? `Rtg: ${match.blackRating}` : '',
      match.blackFideId ? `FIDE: ${match.blackFideId}` : '',
    ].filter(Boolean);
    if (blackMetaParts.length > 0) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.2);
      pdf.setTextColor(100, 116, 139);
      pdf.text(blackMetaParts.join(' · '), blackX, midY + 19.5, { maxWidth: sideW - 7 });
    }

    // Occurrence line
    const noteY = y + 36.5;
    pdf.setDrawColor(226, 232, 240);
    pdf.line(marginX + 3, noteY - 2, marginX + slipW - 3, noteY - 2);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.2);
    pdf.setTextColor(71, 85, 105);
    pdf.text('Ocorrências:', marginX + 3.5, noteY + 2.5);

    if (match.incidentNote?.trim()) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.5);
      pdf.setTextColor(15, 23, 42);
      pdf.text(match.incidentNote.trim().slice(0, 120), marginX + 23, noteY + 2.5, {
        maxWidth: slipW - 27,
      });
    } else {
      pdf.setDrawColor(148, 163, 184);
      pdf.setLineWidth(0.25);
      pdf.line(marginX + 22, noteY + 2.8, marginX + slipW - 4, noteY + 2.8);
    }

    // Signature Lines
    const sigLineY = y + 54.5;
    const sigWidth = 52;
    const sigXs = [marginX + 5, marginX + 66, marginX + 127];
    const sigLabels = ['Assinatura Brancas', 'Assinatura Negras', 'Visto do Árbitro'];

    pdf.setDrawColor(100, 116, 139);
    pdf.setLineWidth(0.3);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.2);
    pdf.setTextColor(71, 85, 105);

    sigXs.forEach((sx, sIdx) => {
      pdf.line(sx, sigLineY, sx + sigWidth, sigLineY);
      pdf.text(sigLabels[sIdx], sx + sigWidth / 2, sigLineY + 4, { align: 'center' });
    });

    // Dashed cut guide between slips
    if (slotOnPage < slipsPerPage - 1 && idx < playable.length - 1) {
      const cutY = y + slipH + gapY / 2;
      pdf.setDrawColor(148, 163, 184);
      pdf.setLineWidth(0.25);
      pdf.setLineDashPattern([2, 2], 0);
      pdf.line(marginX - 4, cutY, marginX + slipW + 4, cutY);
      pdf.setLineDashPattern([], 0);
    }
  });

  const suffix = rangeSuffix ? `_${rangeSuffix}` : '';
  const fileName = `${buildSlug(tournament?.name)}_rodada_${roundNumber}_sumulas${suffix}.pdf`;
  pdf.save(fileName);
  return { fileName, count: playable.length };
}
