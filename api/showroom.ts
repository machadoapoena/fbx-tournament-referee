import { handleShowroomRequest } from '../lib/showroomCache.ts';

interface VercelRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status: (code: number) => VercelResponse;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Método não permitido. Utilize GET.' });
    return;
  }

  const result = await handleShowroomRequest({
    type: firstParam(req.query?.type),
    tournamentId: firstParam(req.query?.tournamentId),
    roundNumber: firstParam(req.query?.roundNumber),
    playerName: firstParam(req.query?.playerName),
    startNumber: firstParam(req.query?.startNumber),
    forceRefresh: firstParam(req.query?.forceRefresh),
  });

  res.setHeader('Cache-Control', result.cacheControl);
  res.status(result.status).json(result.body);
}
