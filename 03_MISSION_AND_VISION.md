# 03 — BALSONS Enterprise Command Portal v2027: Mandatory Project Mission & Vision

**Document No.:** `BHLS-V27-03`  
**Status:** Mandatory Governance Charter  
**Applies To:** All BHLS-JTRWF Project Managers, Developers, Auditors & Site Operators

---

## 1. Mission Statement
> **To deliver a fast, offline-resilient, zero-leakage digital command system for BALSONS Heavy Lift & Shift (JTRWF Project) that connects HR, Main Gate, Store, and Executive Admin through one verified source of truth — protecting worker safety, statutory compliance, material accountability, and real-time operational visibility on every shift.**

---

## 2. Vision Statement
> **To operate a paper-light, audit-ready industrial project site where every worker badge, tool, returnable challan, safety certificate, and payroll rupee is traceable in seconds — from a guard's smartphone at the Main Gate to the Executive 360° Dossier — with zero conflicting records, zero manual reconciliation gaps, and complete operational continuity even when site internet fails.**

---

## 3. Mandatory Core Principles (Non-Negotiable Mandates)

Every design decision, code commit, and operational workflow in Version 2027 **must** satisfy these 7 mandates:

### Mandate 1 — Single Source of Truth
- No duplicate demo databases masquerading as live KPIs.
- One canonical field dictionary across Admin, HR, Gate, Store, Bridge, Expiry Radar, and 360° Dossier.
- If a metric is `0`, display `0` honestly — never mask it with stale seed numbers.

### Mandate 2 — Privacy by Design & Strict Role Isolation
- Sensitive personal and financial data (**salary, bank account, IFSC, Aadhaar, PAN**) belongs **exclusively** to HR & authorized Admin.
- Cross-portal bridges carry only the **minimum necessary fields** (`empId`, `name`, `dept`, `status` for Gate/Store; `openToolsCount` for HR exit clearance).
- Public URLs (`hr-register.html`, `hr-verify.html`) must never expose private tables or bypass authentication.

### Mandate 3 — Security Without Shortcuts
- **Username + 6-Digit PIN** authentication for every user — zero 4-digit role-only PINs, zero hardcoded sub-portal Admin PINs, and zero default PIN hints in UI notifications.
- Admin creates, manages, disables, and resets all user accounts and 6-Digit PINs centrally inside the Admin Portal (salted SHA-256 hashed).
- Server-verified credentials, expiring session tokens, per-username brute-force lockout, and consistent idle auto-lock across every authenticated page.
- Tamper-evident audit logging tagged by **exact `username`** for logins, role switches, approvals, payroll locks, deletions, and sync events.

### Mandate 4 — Safety & Compliance First
- Expired safety certificates, medical fitness checks, police verification, TPI certificates, or calibration dates **must surface immediately** on both the department portal and the Admin Expiry Radar.
- Issuing a tool with an expired TPI/calibration certificate triggers an explicit safety lock warning.
- Exited workers are immediately flagged at the Main Gate; workers holding unreturned Store tools trigger a `HOLD_EXIT` flag in HR.

### Mandate 5 — Offline-First Field Reliability
- Construction and industrial factory gates experience weak or dropped cellular signals.
- Every portal shell, stylesheet, icon set, and QR utility must function offline after initial load — **no silent dependency on live CDNs**.
- Actions taken offline are saved locally, visibly marked as queued, and synced automatically once connectivity returns without losing operator entries.

### Mandate 6 — Honest Feedback & Auditability
- Never fake success: every sync push/pull must confirm real server acknowledgement or clearly report failure and retain data safely in the retry queue.
- Every printed statutory/site document (Challan v4, ID Card, Payslip, RFQ) must be reproducible, properly timestamped, and traceable by a collision-free unique reference ID.

### Mandate 7 — Simplicity, Speed & Accessibility for Every Worker
- Self-registration must stay accessible in **10 Indian languages** on entry-level Android phones.
- Gate and Store screens must prioritize one-thumb mobile usability, crisp print fidelity, and lightweight assets (no redundant Base64 duplication).

---

## 4. Stakeholder Commitments

| Stakeholder | Commitment Delivered by v2027 |
|---|---|
| **Executive / Admin** | Real-time 360° visibility across workforce, tools, challans, vaults, expiries, and tamper-evident audit logs from one clean command screen. |
| **HR Manager** | Clean 3-basis workforce control (Monthly / Daily / Contract), multilingual onboarding, accurate payroll/advance ledgers, compliance vaults, and automated Store exit-clearance checks. |
| **Main Gate Manager / Guard** | Fast mobile gate check-in/out, weighbridge tracking, smart QR routing (never mixing worker & material fields), locked Challan v4 printing, and reliable offline queuing. |
| **Store Manager** | Complete 261-SKU+ asset control, HR-linked tool custody with signatures, TPI safety locks, rental burn-rate insight, 3-vendor GST 18% RFQs, and low-stock reorder alerts. |
| **Workers & Contractors** | Dignified, native-language onboarding, tamper-proof scannable QR ID cards, and transparent salary/wage slips. |
| **Client (JTRWFPL)** | Audit-ready gate movement records, traceable returnable challans, verified statutory & safety compliance on site. |

---

## 5. Mandatory Release Gates (Definition of "Mission Met")
No Version 2027 release may be declared **Production Live** unless:
1. All **P0** functional & non-functional requirements pass automated and manual UAT tests.
2. Zero cross-portal schema mismatches remain (HR, Gate, Store expiries & holds appear accurately in Admin Radar and 360° Dossier).
3. All default PINs are replaced and server-side Apps Script authentication + Audit Chain verification pass.
4. Full offline reload & queue-sync test succeeds with internet disabled on a mobile device.
5. Print fidelity verified on physical/PDF output for: **62×96mm ID Card**, **Challan v4**, **Monthly & Daily Slips**, and **GST 18% RFQ**.
6. **HD Illustrated User Manual in English & Hindi** (with 2× annotated photos/screenshots & plain-language step-by-step usage details) completed in offline HTML + HD PDFs (`EN` & `HI`), linked inside the portals, and validated by at least one operator per department **before closing the project**.
