import type { ArbiterRecord, MatchRecord } from '../types/chessArbiter';

export const MAX_ARBITERS_PER_BOARD = 10;

export interface AssignedArbiterEntry {
  id: string;
  uid: string;
  name: string;
}

export function getMatchAssignedArbiters(match: MatchRecord): AssignedArbiterEntry[] {
  const ids = Array.isArray(match.assignedArbiterIds)
    ? match.assignedArbiterIds.filter(Boolean)
    : [];
  const uids = Array.isArray(match.assignedArbiterUids) ? match.assignedArbiterUids : [];
  const names = Array.isArray(match.assignedArbiterNames) ? match.assignedArbiterNames : [];

  if (ids.length > 0) {
    return ids.map((id, idx) => ({
      id,
      uid: (uids[idx] || '').trim(),
      name: (names[idx] || match.assignedArbiterName || 'Árbitro').trim(),
    }));
  }

  if (match.assignedArbiterId) {
    return [
      {
        id: match.assignedArbiterId,
        uid: (match.assignedArbiterUid || '').trim(),
        name: (match.assignedArbiterName || 'Árbitro').trim(),
      },
    ];
  }

  return [];
}

export function isMatchAssignedToUid(match: MatchRecord, uid: string): boolean {
  if (!uid) return false;
  if (match.assignedArbiterUid === uid) return true;
  if (Array.isArray(match.assignedArbiterUids) && match.assignedArbiterUids.includes(uid)) {
    return true;
  }
  return false;
}

export function buildMatchArbiterFields(entries: AssignedArbiterEntry[]) {
  const deduped: AssignedArbiterEntry[] = [];
  const seenIds = new Set<string>();

  for (const entry of entries) {
    const cleanId = entry.id.trim();
    if (!cleanId || seenIds.has(cleanId)) continue;
    seenIds.add(cleanId);
    deduped.push({
      id: cleanId,
      uid: entry.uid.trim(),
      name: entry.name.trim().slice(0, 120),
    });
    if (deduped.length >= MAX_ARBITERS_PER_BOARD) break;
  }

  const primary = deduped[0];
  const joinedNames = deduped.map((e) => e.name).join(', ').slice(0, 120);

  return {
    assignedArbiterId: primary ? primary.id : '',
    assignedArbiterUid: primary ? primary.uid : '',
    assignedArbiterName: joinedNames,
    assignedArbiterIds: deduped.map((e) => e.id),
    assignedArbiterUids: deduped.map((e) => e.uid).filter(Boolean),
    assignedArbiterNames: deduped.map((e) => e.name),
  };
}

export function toArbiterEntry(arbiter: ArbiterRecord): AssignedArbiterEntry {
  return {
    id: arbiter.id,
    uid: arbiter.linkedUid || '',
    name: arbiter.fullName.slice(0, 120),
  };
}

export function formatMatchArbitersLabel(match: MatchRecord): string {
  const list = getMatchAssignedArbiters(match);
  if (list.length === 0) return '';
  return list.map((a) => a.name).join(', ');
}
