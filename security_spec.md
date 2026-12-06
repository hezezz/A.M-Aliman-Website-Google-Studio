# Security Specification — A.M. Aliman Firestore Rules

## 1. Data Invariants

1. **PII Isolation (`bookings`)**: Customer bookings contain PII (`name`, `phone`, `email`, `address`). Public unauthenticated callers may ONLY `create` a new booking with `status == "Pending"` and server timestamps; they can NEVER `get`, `list`, `update`, or `delete` any booking.
2. **Verified Admin Allowlist**: Admin access (`isAdmin()`) requires `request.auth != null && request.auth.token.email_verified == true` AND either one of the two verified business emails (`adrianaliman86@gmail.com`, `nuevahezekiah00@gmail.com`) or an explicit `/admins/$(request.auth.uid)` registry doc.
3. **Strict Schema & Bounds**: Every string field enforces explicit `.size()` bounds and every document enforces `keys().hasAll(...)` + `keys().hasOnly(...)` on creation and `affectedKeys().hasOnly(...)` on update.
4. **Immutable Audit Fields**: `createdAt`, `ticketId`, and `createdByUid` cannot be altered after creation. `createdAt == request.time` on create; `updatedAt == request.time` on update.
5. **Bounded Line Items**: `paperwork.lineItems` is strictly bounded (`<= 25` items) with element type verification.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Public Booking Read Leak**: Unauthenticated `get(/bookings/AMA-1001)` -> `PERMISSION_DENIED`.
2. **Public Booking List Scrape**: Signed-in non-admin Gmail `list(/bookings)` -> `PERMISSION_DENIED`.
3. **Unverified Admin Email Spoof**: Auth token with `email: "adrianaliman86@gmail.com"`, `email_verified: false` -> `PERMISSION_DENIED`.
4. **Shadow Field Injection on Booking Create**: Public `create(/bookings/AMA-9999)` with extra field `isAdmin: true` -> `PERMISSION_DENIED`.
5. **Status Shortcutting on Public Create**: Public `create(/bookings/AMA-9998)` with `status: "Completed"` -> `PERMISSION_DENIED`.
6. **Client Timestamp Forgery**: Public `create(/bookings/AMA-9997)` with backdated `createdAt` (`!= request.time`) -> `PERMISSION_DENIED`.
7. **ID Poisoning**: Creating `/bookings/../../etc/passwd` or 200-char ID -> `PERMISSION_DENIED` via `isValidId()`.
8. **Denial-of-Wallet String Overflow**: Public booking with 100KB `address` string -> `PERMISSION_DENIED` (`address.size() <= 300`).
9. **Unauthorized Paperwork Access**: Non-admin authenticated user reading `/paperwork/QTN-001` -> `PERMISSION_DENIED`.
10. **Paperwork Creator Spoofing**: Admin creating `/paperwork/QTN-002` with `createdByUid != request.auth.uid` -> `PERMISSION_DENIED`.
11. **Paperwork Array Flood**: Admin creating `/paperwork/QTN-003` with 100 `lineItems` -> `PERMISSION_DENIED` (`lineItems.size() <= 25`).
12. **Self-Assigned Admin Escalation**: Non-admin user creating `/admins/<theirUid>` with `role: "Owner"` -> `PERMISSION_DENIED`.
