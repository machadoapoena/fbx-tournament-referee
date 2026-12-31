import { handleChessResultsPlayerCard, parseJsonBody } from '../../lib/chessResults.ts';

interface VercelRequest {
  method?: string;
  body?: unknown;
}

interface VercelResponse {
  status: (code: number) => VercelResponse;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Método não permitido. Utilize POST.' });
    return;
  }

  const result = await handleChessResultsPlayerCard(parseJsonBody(req.body));
  res.status(result.status).json(result.body);
}
