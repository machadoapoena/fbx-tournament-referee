import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  getHealthPayload,
  handleChessResultsImport,
  handleChessResultsPairings,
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

  app.get('/api/showroom', async (req, res) => {
    const result = await handleShowroomRequest({
      type: req.query.type,
      tournamentId: req.query.tournamentId,
      roundNumber: req.query.roundNumber,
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
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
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
