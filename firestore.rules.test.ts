/**
 * Phase 0 Security Test Suite for Chess Arbiter Firestore Rules.
 * Verifies the "Dirty Dozen" adversarial payloads are rejected with PERMISSION_DENIED.
 */

export const DIRTY_DOZEN_PAYLOADS = [
  {
    id: '01-self-privilege-escalation',
    operation: 'CREATE /users/attackerUid',
    actor: { uid: 'attackerUid', email: 'attacker@example.com', email_verified: true },
    payload: { uid: 'attackerUid', email: 'attacker@example.com', displayName: 'Attacker', role: 'ADMINISTRADOR', active: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '02-unverified-admin-email-spoof',
    operation: 'CREATE /tournaments/t1',
    actor: { uid: 'spoofUid', email: 'machadoapoena@gmail.com', email_verified: false },
    payload: { name: 'Fake Open', status: 'PLANEJADO', roundsCount: 6, playersCount: 0, importSource: 'MANUAL', createdBy: 'spoofUid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '03-ghost-field-shadow-write',
    operation: 'CREATE /tournaments/t1',
    actor: { uid: 'adminUid', email: 'machadoapoena@gmail.com', email_verified: true },
    payload: { name: 'Open', status: 'PLANEJADO', roundsCount: 6, playersCount: 0, importSource: 'MANUAL', createdBy: 'adminUid', shadowFlag: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '04-id-poisoning',
    operation: 'CREATE /tournaments/' + 'a'.repeat(160),
    actor: { uid: 'adminUid', email: 'machadoapoena@gmail.com', email_verified: true },
    payload: { name: 'Open', status: 'PLANEJADO', roundsCount: 6, playersCount: 0, importSource: 'MANUAL', createdBy: 'adminUid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '05-non-admin-arbiter-creation',
    operation: 'CREATE /arbiters/a1',
    actor: { uid: 'auxUid', email: 'aux@example.com', email_verified: true, role: 'ARBITRO_AUXILIAR' },
    payload: { fullName: 'Rogue Arbiter', email: 'rogue@example.com', role: 'ARBITRO_AUXILIAR', active: true, createdBy: 'auxUid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '06-non-admin-tournament-creation',
    operation: 'CREATE /tournaments/t1',
    actor: { uid: 'chiefUid', email: 'chief@example.com', email_verified: true, role: 'ARBITRO_PRINCIPAL' },
    payload: { name: 'Open', status: 'PLANEJADO', roundsCount: 6, playersCount: 0, importSource: 'MANUAL', createdBy: 'chiefUid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '07-orphan-player-injection',
    operation: 'CREATE /tournaments/nonexistent/players/p1',
    actor: { uid: 'adminUid', email: 'machadoapoena@gmail.com', email_verified: true },
    payload: { tournamentId: 'nonexistent', startNumber: 1, name: 'Player One', rating: 2000, nationalRating: 2000 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '08-cross-user-pii-read',
    operation: 'GET /users/victimUid',
    actor: { uid: 'auxUid', email: 'aux@example.com', email_verified: true, role: 'ARBITRO_AUXILIAR' },
    payload: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '09-blanket-arbiter-list',
    operation: 'LIST /arbiters (unfiltered)',
    actor: { uid: 'auxUid', email: 'aux@example.com', email_verified: true, role: 'ARBITRO_AUXILIAR' },
    payload: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '10-role-escalation-update',
    operation: 'UPDATE /users/auxUid',
    actor: { uid: 'auxUid', email: 'aux@example.com', email_verified: true, role: 'ARBITRO_AUXILIAR' },
    payload: { role: 'ADMINISTRADOR' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '11-timestamp-forgery',
    operation: 'CREATE /tournaments/t1',
    actor: { uid: 'adminUid', email: 'machadoapoena@gmail.com', email_verified: true },
    payload: { name: 'Open', status: 'PLANEJADO', roundsCount: 6, playersCount: 0, importSource: 'MANUAL', createdBy: 'adminUid', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: '12-audit-log-tampering',
    operation: 'DELETE /sync_logs/log1',
    actor: { uid: 'adminUid', email: 'machadoapoena@gmail.com', email_verified: true },
    payload: null,
    expected: 'PERMISSION_DENIED',
  },
];
