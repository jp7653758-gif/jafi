# Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
- Every user profile (`/users/{userId}`) is strictly owned by `userId == request.auth.uid`, never exposes password hashes, and prevents self-assigned admin roles or unverified credit inflation.
- Subcollections (`/users/{userId}/transfers/{transferCode}`, `/users/{userId}/invoices/{invoiceId}`, `/users/{userId}/paymentMethods/{methodId}`) verify parent user existence via `exists(/databases/$(database)/documents/users/$(userId))` and enforce owner UID immutability.
- Monthly invoices (`/users/{userId}/invoices/{invoiceId}`) have immutable `userId`, `month`, and `createdAt`, and only authorized transitions (`open -> paid`) or admin updates are permitted.
- Activity logs (`/activityLogs/{logId}`, `/adminActivityLogs/{logId}`) and blocked file logs (`/securityRejections/{rejectionId}`) are strictly append-only (`allow update, delete: if false;`) to prevent audit tampering.
- Privileged role elevation (`/admins/{adminUid}`) is restricted exclusively to the verified Bootstrapped Super Admin (`email_verified == true`).

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Shadow Field Injection on User Create**: `/users/u1` with extra field `isAdmin: true` -> denied by `keys().hasOnly(...)`.
2. **Self-Credit Inflation on User Create**: `/users/u1` with `creditGb: 9999` and no referral -> denied (`creditGb == 0`).
3. **Unverified Admin Email Spoof**: Request with `request.auth.token.email == 'jp7653758@gmail.com'` and `email_verified: false` attempting to list `/users` or write `/admins` -> denied by `isBootstrappedSuperAdmin()`.
4. **Cross-User PII Read**: Authenticated `u2` attempting `get(/users/u1)` -> denied (`isOwner(userId) || isAdmin()`).
5. **Blanket User List Scraping**: Non-admin user calling `list(/users)` -> denied.
6. **Invoice Forgery by Non-Owner**: `u2` writing `/users/u1/invoices/inv_2026_11` -> denied by `isOwner(userId)` + parent check.
7. **Invoice Amount Tampering on Update**: User `u1` updating `amountDue: 0` when marking invoice paid -> denied by `affectedKeys().hasOnly(['status', 'paidAt', 'updatedAt'])`.
8. **Activity Log Tampering**: Any user or admin attempting `update` or `delete` on `/activityLogs/{logId}` -> denied (`allow update, delete: if false`).
9. **Actor Spoofing in ActivityLogger**: `u1` creating `/activityLogs/{logId}` with `actorId: 'admin_1'` or `actorRole: 'super_admin'` -> denied (`actorId == request.auth.uid && actorRole == 'user'`).
10. **Path Variable ID Poisoning**: Creating `/securityRejections/` with invalid slashes or >128 char ID -> denied by `isValidId(rejectionId)`.
11. **Transfer Owner Impersonation**: `u1` creating `/users/u1/transfers/CODE1` with `ownerUid: 'u2'` -> denied (`ownerUid == request.auth.uid`).
12. **Terminal Transfer Mutation**: Updating `/users/u1/transfers/CODE1` after `status == 'deleted'` -> denied (`existing().status != 'deleted'`).
