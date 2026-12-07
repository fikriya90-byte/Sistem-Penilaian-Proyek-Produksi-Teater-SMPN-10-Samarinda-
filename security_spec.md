# Security Specification — SP-PPT v2 (SMP Negeri 10 Samarinda)

## 1. Data Invariants
1. **Identity Integrity**: Every user profile (`users/{uid}`), PII record (`userPrivate/{uid}`), assessment (`assessments`), submission (`deadlineSubmissions`), attendance record (`attendanceRecords`), and complaint (`complaints`) MUST bind its owner/author/assessor UID to `request.auth.uid` unless created/moderated by an authorized Teacher (`Guru Pengampu`) or Administrator (`Super Admin` / `Admin`).
2. **Privilege Escalation Guard**: Students cannot self-assign `Guru Pengampu`, `Admin`, or `Super Admin` roles during registration or profile updates. Only verified bootstrapped Super Admins (`fikriya90@gmail.com` or `fikri.yassaar15@guru.smp.belajar.id` with `email_verified == true`) or existing `admins/{uid}` entries can grant elevated roles.
3. **PII Isolation**: Email addresses, WhatsApp phone numbers, and NIS/NIP are isolated in `userPrivate/{uid}` and `userCredentials/{uid}`, never exposed to unauthorized peers.
4. **Path Variable Hardening**: Every single-document operation validates document IDs (`^[a-zA-Z0-9_\-]+$`, max 128 chars) and enforces strict string/array size limits to prevent resource poisoning.
5. **Assessment Integrity**: Peer assessments can only be created or updated by the `assessorId` (matching `request.auth.uid`) or moderated/deleted by `Guru Pengampu` / `Admin`.
