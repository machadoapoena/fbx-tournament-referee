import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  getHealthPayload,
  handleChessResultsImport,
  handleChessResultsPairings,
  handleChessResultsPlayerCard,
  handleChessResultsStandings,
  parseJsonBody,
} from './lib/chessResults.ts';
import { handleShowroomRequest } from './lib/showroomCache.ts';

export type {
  ImportedPlayer,
  ImportedRoundLink,
  ImportedTournamentData,
  ImportedPairingRow,
  ImportedPairingsData,
  ImportedStandingTiebreak,
  ImportedStandingRow,
  ImportedStandingsData,
  ImportedPlayerCardRound,
  ImportedPlayerCardData,
} from './lib/chessResults.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json(getHealthPayload());
  });

  app.post('/api/chess-results/import', async (req, res) => {
    const result = await handleChessResultsImport(parseJsonBody(req.body));
    res.status(result.status).json(result.body);
  });

  app.post('/api/chess-results/pairings', async (req, res) => {
    const result = await handleChessResultsPairings(parseJsonBody(req.body));
    res.status(result.status).json(result.body);
  });

  app.post('/api/chess-results/standings', async (req, res) => {
    const result = await handleChessResultsStandings(parseJsonBody(req.body));
    res.status(result.status).json(result.body);
  });

  app.post('/api/chess-results/player', async (req, res) => {
    const result = await handleChessResultsPlayerCard(parseJsonBody(req.body));
    res.status(result.status).json(result.body);
  });

  app.get('/api/showroom', async (req, res) => {
    const result = await handleShowroomRequest({
      type: req.query.type,
      tournamentId: req.query.tournamentId,
      roundNumber: req.query.roundNumber,
      playerName: req.query.playerName,
      startNumber: req.query.startNumber,
      forceRefresh: req.query.forceRefresh,
    });
    res.setHeader('Cache-Control', result.cacheControl);
    res.status(result.status).json(result.body);
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const NO_CACHE_FILES = new Set([
      '/index.html',
      '/sw.js',
      '/registerSW.js',
      '/manifest.webmanifest',
    ]);

    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          const relPath = `/${path.relative(distPath, filePath).replace(/\\/g, '/')}`;
          if (NO_CACHE_FILES.has(relPath) || /^\/workbox-[^/]+\.js$/.test(relPath)) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          } else if (relPath.startsWith('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );

    // Never return index.html (text/html) for missing JS/CSS/asset files (prevents blank screen MIME errors after PWA/deploy updates)
    app.get(/^\/assets\/|\/[^/]+\.(?:js|mjs|css|map|png|svg|ico|woff2?|json|webmanifest)$/i, (_req, res) => {
      res.status(404).type('text/plain').send('Not found');
    });

    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Chess Arbiter server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Chess Arbiter server:', err);
  process.exit(1);
});
