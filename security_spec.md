# Chess Arbiter — Security Specification (Phase 0)

## 1. Data Invariants
1. **Role Integrity**: No user may self-assign `ADMINISTRADOR` or `ARBITRO_PRINCIPAL` upon registration. Only the bootstrapped administrator (`machadoapoena@gmail.com` with `email_verified == true`), an existing active `ADMINISTRADOR`, or a verified email matching an Admin-created `/arbiters/{arbiterId}` record may hold privileged roles.
2. **Email Verification Gate**: Every authenticated write and every email-based rule lookup (`request.auth.token.email`) strictly requires `request.auth.token.email_verified == true`.
3. **Referential Integrity (Master Gate)**: Every player document under `/tournaments/{tournamentId}/players/{playerId}` requires its parent `/tournaments/{tournamentId}` document to exist and `incoming().tournamentId == tournamentId`.
4. **Immutable Ownership & Timestamps**: `createdBy` and `createdAt` are immutable after document creation. All `createdAt` and `updatedAt` fields must equal `request.time`.
5. **PII Isolation**: User emails, phone numbers, and arbiter contact details in `/users` and `/arbiters` are never readable by unauthenticated clients or arbitrary authenticated users; only the owning user (matching UID or verified email) and Administrators may read PII.

## 2. Dirty Dozen Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Self-Privilege Escalation**: Uninvited user creates `/users/{uid}` with `role: "ADMINISTRADOR"` and `active: true`.
2. **Unverified Admin Email Spoof**: User with `email: "machadoapoena@gmail.com"` and `email_verified: false` attempts to write `/tournaments/t1`.
3. **Ghost Field Shadow Write**: Admin creates `/tournaments/t1` with an extra undeclared property `shadowFlag: true`.
4. **ID Poisoning**: Admin attempts to create `/tournaments/bad$id/with/slashes` or a 200-character document ID.
5. **Non-Admin Arbiter Creation**: `ARBITRO_AUXILIAR` attempts to create `/arbiters/a1`.
6. **Non-Admin Tournament Creation**: `ARBITRO_PRINCIPAL` attempts to create `/tournaments/t1`.
7. **Orphan Player Injection**: Admin attempts to create `/tournaments/nonexistent/players/p1`.
8. **Cross-User PII Read**: `ARBITRO_AUXILIAR` calls `getDoc` on another user's `/users/otherUid`.
9. **Blanket List Query**: `ARBITRO_AUXILIAR` attempts `getDocs(collection(db, 'arbiters'))` without matching `where('email', '==', ownVerifiedEmail)`.
10. **Role Escalation via Profile Update**: `ARBITRO_AUXILIAR` attempts `updateDoc(/users/{uid}, { role: "ADMINISTRADOR" })`.
11. **Timestamp Forgery**: Admin creates `/tournaments/t1` with client-supplied `createdAt: new Date('2020-01-01')` instead of `serverTimestamp()`.
12. **Audit Log Tampering**: Even an `ADMINISTRADOR` attempts to update or delete `/sync_logs/log1`.
