# 02 — BALSONS Enterprise Command Portal v2027: Project Requirements

**Document No.:** `BHLS-V27-02`  
**Status:** Draft — Baseline Specification  
**Priority Scale:** **P0** (Mandatory / Launch Blocker) · **P1** (Core Release) · **P2** (Enhancement)

---

## 1. Functional Requirements (FR)

### 1.1 Unified Authentication, Session & RBAC (`FR-AUTH`)
| ID | Requirement | Priority |
|---|---|---|
| FR-AUTH-01 | Single login entry (`index.html`) using **Username + 6-Digit PIN** with **strictly 1 user seat per department** (`admin`, `hr`, `gate`, `store`) and role-scoped redirect after login. | P0 |
| FR-AUTH-02 | **First-run Admin Setup Wizard** when no Admin account exists (zero hardcoded default PINs) + server-side **Username + 6-Digit PIN** verification via Admin Apps Script returning a signed expiring `serverToken`, with per-username brute-force lockout (5 attempts → temporary lock + audit alert). | P0 |
| FR-AUTH-03 | Configurable idle auto-lock timeout (`idleMinutes`, 2–120 min) persisted in Admin policy and **propagated identically** to all 4 portals via session object. | P0 |
| FR-AUTH-04 | Public routes (`hr-register.html`, `hr-verify.html`) must load **without** requiring an authenticated session and must expose zero private data. | P0 |
| FR-AUTH-05 | Zero hardcoded sub-portal Admin PINs (`1234`, `1357`), zero plaintext default PIN hints in UI toasts/labels, and **zero Admin-by-default opening** (`gate.html` starts in `Guard` mode unless logged in as Admin; `store.html` starts in `Storekeeper`/`Procurement` unless logged in as Admin). | P0 |
| FR-AUTH-06 | Runtime `requireRole()` guard on every state mutation, sync push/pull, export, and Vault upload. | P0 |
| FR-AUTH-07 | Explicit Lock/Logout revokes `serverToken`, clears local session, stops active camera streams, and returns to `index.html`. | P1 |

### 1.2 Admin Executive Command Center & 360° Dossier (`FR-ADM`)
| ID | Requirement | Priority |
|---|---|---|
| FR-ADM-01 | Live KPI dashboard reading directly from canonical `hr`, `gate`, `store`, and `vault` stores (handling `0` legitimately without falling back to demo data). | P0 |
| FR-ADM-02 | One-click launcher cards to `hr.html`, `gate.html`, `store.html`, and all 4 Google Drive Vaults with `← Admin` return navigation. | P0 |
| FR-ADM-03 | **360° Unified Dossier** indexing Employees, Tools/SKUs, Challans, and Drive Vaults with instant search, type/status chips, printable slide-over drawer, and RFC-4180 CSV export. | P0 |
| FR-ADM-04 | **Unified Expiry Radar** aggregating 30/15/7-day and expired alerts from **live** HR (medical, police verification, safety cert, ID pass), Gate (overdue returnable challans), and Store (TPI & calibration due dates). | P0 |
| FR-ADM-05 | Database Connection Matrix showing real sync status, last successful sync timestamp, pending offline queue depth, and explicit error details per DB. | P1 |
| FR-ADM-06 | **User & Security Management Console (Admin Only):** create/edit/disable **Usernames**, assign role & sub-role, set or reset **6-Digit PINs** (salted SHA-256 hashed, never displayed in plaintext), configure idle timeout & Vault root URL, trigger Audit Chain integrity verification, Daily Digest, and Weekly Backup. | P0 |
| FR-ADM-07 | Tamper-evident Audit Log viewer (Admin only) with filter/search and CSV/JSON export. | P1 |
| FR-ADM-08 | Remove stale inline demo preview DBs (`*_db_v3`); Admin views link directly to real portals or read-only live summaries. | P1 |

### 1.3 HR Manager Portal & Public Field Pages (`FR-HR`)
| ID | Requirement | Priority |
|---|---|---|
| FR-HR-01 | **Full editable HR workspace** with Employee directory supporting **3 clear employment categories**: `Monthly Basis`, `Daily Wages Basis`, and `Contract Employee` (with **its own dedicated tab** for contractor name, work order, muster/days, billing rate, and payment tracking). | P0 |
| FR-HR-02 | Collision-free auto-generated Employee IDs (`BHLS-OR-M-xxx`, `BHLS-OR-D-xxx`, `BHLS-OR-C-xxx`) computed from `max(existing) + 1`. | P0 |
| FR-HR-03 | **Standalone Public Self-Registration** (`hr-register.html`) in **10 Indian languages** (`en`, `hi`, `mr`, `or`, `bn`, `gu`, `ta`, `te`, `ml`, `kn`) with passport photo compression, KYC/bank fields, document attachments, declaration, and digital signature pad. | P0 |
| FR-HR-04 | HR Registration Inbox to review attachments, assign category (`Monthly`/`Daily`/`Contract`), approve into Directory, or reject with reason. | P0 |
| FR-HR-05 | **Standalone Public QR Verification Page** (`hr-verify.html?id=...`) showing read-only active/exited status, name, role, site, blood group, and compliance badges (no salary, Aadhaar, or bank details). | P0 |
| FR-HR-06 | Daily Attendance & OT tracker keyed by `date|empId` with monthly rollup and category filters. | P1 |
| FR-HR-07 | **3 Dedicated Payroll & Billing Tabs:** **Monthly** (Basic/DA/HRA/Conv/Allow, EPF 12% capped at ₹15,000 or ₹25,000 / EPS 8.33% / EDLI 0.5%, ESI 0.75% employee & 3.25% employer when gross ≤ ₹21,000, **Professional Tax ₹200 when gross ≥ ₹21,000**, TDS, Advance), **Daily Wages** (days×rate + bata, D1–D31 cash advance register, opening/paid/closing balance), and **Contract Employees** (dedicated tab: Contractor, Work Order, muster/man-days, rate/billing calculation, advances, net payable & CSV/print summary). | P0 |
| FR-HR-08 | Printable 62×96mm front/back Employee ID Cards (with crop marks & QR), bulk Payslips/Wage Slips, Compliance Dossiers, NEFT bank CSV export, and WhatsApp pay summary share. | P1 |
| FR-HR-09 | Employee Document Vault modal tracking all **6 document slots** (`aadhaar`, `pan`, `bank`, `cert`, `police`, `medical`) plus structured `policeVerif` (`status`, `ref`, `issue`, `expiry`, `remarks`) and `medicalFit` (`status`, `clinic`, `issue`, `expiry`, `remarks`) with Drive subfolder sync (`01_Monthly_Basis_Employees`, `02_Daily_Wages_Employees`, `03_Contract_Employees`). | P1 |
| FR-HR-10 | Maker-Checker Payroll Month Lock **persisted in storage and synced to HR DB** (fixing v3.0 bug where `saveState()` dropped `lockedMonths`), authenticated via Admin/Finance policy (no hardcoded `1357`). | P0 |
| FR-HR-11 | Exit Clearance Integration: display Store `HOLD_EXIT` status if an employee has unreturned tools before approving exit/final settlement. | P0 |

### 1.4 Main Gate Portal (`FR-GATE`)
| ID | Requirement | Priority |
|---|---|---|
| FR-GATE-01 | Material & Equipment **Inward** and **Outward** logs with collision-free IDs (`IN-xxxx`, `OUT-xxxx`), category tags, live weighbridge Gross/Tare→Net Wt calculation, **E-Way Bill number (`eway`)**, expected return date (`due`), TPI due date (`tpiDue` on inward equipment), compressed photo attachment (max 640px), and live filters. | P0 |
| FR-GATE-02 | **Locked Returnable Challan v4** (Indian FY-aware numbering `BHLS-CHL-YY-YY-xxxx` starting April): create/edit multi-row challans, 12-row print table, tilted red `.chl-stamp`, 3-box signature footer, partial/full return matching (`recBack` → `OPEN` / `PARTIAL` / `CLOSED`), WhatsApp share & **Overdue `WA Remind`**, and valid RFC-4180 CSV export (real newlines). | P0 |
| FR-GATE-03 | **Smart Universal QR Routing:** Scanning a QR code detects type (`employee`, `challan`, `tool`) and routes to the right workflow — **never** placing an Employee ID into a Challan Ref field or Worker Name into a Material Description field. | P0 |
| FR-GATE-04 | Check-in/Check-out logs for **Visitors** (`VIS-xxx`, phone, company, host, purpose, idProof, printable pass), **Vehicles & Drivers** (`vehNo`, `type`, `driver`, `phone`, `lic`, `purpose`), and **Contractors** (`id`, `name`, `contact`, `phone`, `wo`, `scope`, `limit`, `valid`, `status`). | P1 |
| FR-GATE-05 | Gate Bridge Panel: verify employee pass status (`ACTIVE`/`EXITED`) from sanitized HR bridge and close pending Store Returnable Tool Gate Passes (`PENDING_GATE` → `CLOSED`), notifying Store. | P0 |
| FR-GATE-06 | Overdue Returnable Challan alerts & TPI/Load Test expiry warnings on Dashboard. | P1 |
| FR-GATE-07 | Printable Daily Gate Report and QR asset stickers. | P2 |

### 1.5 Store Manager Portal (`FR-STORE`)
| ID | Requirement | Priority |
|---|---|---|
| FR-STORE-01 | **Full editable Store workspace** pre-seeded with **261-SKU baseline catalog** across 7 categories (`HF`, `LR`, `PT`, `MT`, `CC`, `CS`, `SP`) plus **9 HSE compliance gap items** (1-click promote to catalog). Every field (qty including `HF-010`/`HF-079` `TBD`, specs, UoM, bin, minPar, HSN, vendor quotes, hire rate, TPI/cal dates, notes) is inline/modal editable with audit logging and sync. | P0 |
| FR-STORE-02 | Tool CRUD with collision-free SKU ID generation (`max(existing) + 1`), grid/table view toggle, multi-filter search, QR sticker printing, and CSV export. | P0 |
| FR-STORE-03 | **Custody Issue & Return** linked to sanitized HR `empId` (dropdown/QR scan from HR bridge + manual contractor option), Crew Kits (`rigging`, `welding`, `torque`, `electrical`), digital Canvas Signature Pad, and canonical `status: 'ISSUED' | 'RETURNED'`. | P0 |
| FR-STORE-04 | **Safety Lock on Expired TPI/Calibration:** Warn or block issuing tools whose `tpiExpiry` or `calExpiry` is past due. | P1 |
| FR-STORE-05 | **TPI Compliance, Multi-Site Allocation & Rental Burn-Rate:** 3 sub-views with inline due-date editing (`valid` / `soon ≤30d` / `expired` / `unscheduled`) and buy-vs-rent payback calculation (**flag `BUY NOW` when accrued hire ≥ 70% of buy price**). | P1 |
| FR-STORE-06 | **3-Vendor Quote Comparison (`vendorA`/`B`/`C` → auto `L1`) & GST 18% RFQ Estimator** with HSN, landed-cost computation, and branded printable RFQ PDF. | P1 |
| FR-STORE-07 | **Min/Max Consumables Low-Stock Reorder Indent** + synced Audit Activity Log (`History_Log`), preserving **Storekeeper** & **Procurement** sub-roles (both lock Reset & Sync Settings behind Admin). | P1 |
| FR-STORE-08 | Store Bridge Actions: draft Returnable Tool Gate Pass → Gate, receive Gate-closed returns, and publish accurate `openToolsCount` exit-clearance holds → HR. | P0 |

### 1.6 Cross-Portal Features (`FR-XPORT`)
| ID | Requirement | Priority |
|---|---|---|
| FR-XPORT-01 | Floating Control Dock (online/offline indicator, queued sync badge, `← Admin`, QR, Cam→Vault, Sign Pad, Bridge, Vault link, Lock). | P1 |
| FR-XPORT-02 | Direct Camera / PDF → role-scoped Google Drive Vault upload (auto-compress images to max 1400px JPEG @ 0.80) with offline queue fallback. | P1 |
| FR-XPORT-03 | Digital Sign-Off Pad (touch + mouse) supporting PNG download and Vault upload linked to a reference ID. | P1 |
| FR-XPORT-04 | All-in-One Vault document tagging supports all 11 standard categories (`ID Card`, `Salary / Wage Slip`, `Aadhaar / KYC`, `Police / Medical`, `Challan v4`, `E-Way Bill`, `Gate Photo`, `TPI Certificate`, `Calibration`, `Audit / Backup`, `Other`). | P1 |

### 1.7 HD Illustrated User Manual — English & Hindi (`FR-DOC`) — Mandatory Before Project Close
| ID | Requirement | Priority |
|---|---|---|
| FR-DOC-01 | Deliver a complete, easy-to-follow **HD Illustrated User Manual** in **both English AND Hindi**: offline interactive HTML (`docs/user-manual/index.html` with EN/HI toggle) plus two print-ready **HD PDFs** (`BALSONS_v2027_User_Manual_EN.pdf` and `BALSONS_v2027_User_Manual_HI.pdf`) before project closure. | P0 |
| FR-DOC-02 | Include **HD (2× Retina) real annotated screenshots/photos with crisp numbered step callouts** for every screen: Login & First-Run Setup, Admin Command Center & User Management, 360° Dossier, HR Portal (Monthly / Daily / Contract tabs, onboarding, attendance, payroll, lock, ID card, docs vault), Self-Registration (mobile), QR Verify (mobile), Main Gate (inward/outward, weighbridge, photo capture, Challan v4, QR scanner, visitor pass), Store (editable catalog, crew kits, issue/return with signature, TPI lock, RFQ, HSE), and Floating Dock (Cam→Vault, Sign Pad, Bridge, Offline Queue). | P0 |
| FR-DOC-03 | Provide plain-language **Step-by-Step How-To Guides**, "Do / Don't" tips, and **Troubleshooting FAQs** in English & Hindi (offline sync, camera permission denied, forgotten PIN, expired TPI lock, `HOLD_EXIT` block, printing tips). | P0 |
| FR-DOC-04 | Include **1-page HD printable laminated Pocket Quick-Reference Cards** in **English + Hindi** for Gate Guards, Storekeepers, and HR Assistants. | P1 |
| FR-DOC-05 | Link the User Manual directly inside the Help menu / Footer of every authenticated portal so operators can open it offline in one click. | P1 |

---

## 2. Non-Functional Requirements (NFR)

| Category | ID | Requirement & Measurable Target |
|---|---|---|
| **Security & Privacy** | NFR-SEC-01 | Zero salary, Aadhaar, PAN, or bank data exposed in bridge payloads, public QR verification pages, Gate, or Store portals. |
| **Security & Privacy** | NFR-SEC-02 | Zero `innerHTML` injection of unsanitized user text; enforce `esc()` helper on all dynamic renders. |
| **Security & Privacy** | NFR-SEC-03 | All PINs must be **strictly 6 digits** (`/^\d{6}$/`); first-time setup requires Admin to set production Username + 6-Digit PINs (no 4-digit PINs allowed). Admin console warns loudly while any bootstrap/default credential remains active. |
| **Security & Privacy** | NFR-SEC-04 | All Apps Script endpoints validate `token` / `syncToken` and log actions into a hash-chained audit log. |
| **Offline & PWA** | NFR-OFF-01 | App shell **plus all JS/CSS dependencies (`vendor/`), fonts fallback, and icons** must load fully offline after first visit with zero unstyled flash. |
| **Offline & PWA** | NFR-OFF-02 | Offline write queue persists across browser restarts and flushes cleanly in FIFO order on reconnection. |
| **Performance** | NFR-PERF-01 | Eliminate duplicate Base64 logos (single `assets/logo.png`); total initial HTML+JS+CSS payload for login (`index.html`) ≤ 120 KB uncompressed. |
| **Performance** | NFR-PERF-02 | Global 360° search and dossier filtering respond in ≤ 100 ms for up to 2,000 combined records without losing input focus. |
| **Reliability & Integrity** | NFR-REL-01 | All CSV exports conform to RFC-4180 with real `\n` newlines, proper quote escaping, and formula-injection protection (`=`, `+`, `-`, `@` prefixed with `'`). |
| **Reliability & Integrity** | NFR-REL-02 | All sync `POST` requests parse server JSON responses and surface exact errors; never falsely report success via `no-cors`. |
| **Reliability & Integrity** | NFR-REL-03 | Automated migration tool reads v3.0 `localStorage` keys non-destructively and backs them up before converting to `v27`. |
| **Compatibility** | NFR-CMP-01 | Responsive from 360px mobile screens (Main Gate guard phones) to 1440px+ desktops. Works on Chrome/Edge/Android WebView; QR scanner provides camera + image-upload + manual text fallback when `BarcodeDetector` is unavailable. |
| **Print Fidelity** | NFR-PRT-01 | Dedicated `@media print` stylesheets preserve exact physical dimensions for 62×96mm ID cards, A4 Challan v4, Payslips, and GST RFQs with floating dock hidden. |
| **Maintainability** | NFR-MNT-01 | Pure core modules (`schema`, `qr`, `auth`, `csv`, `idgen`, `payroll`, `expiry`) testable directly under Node.js with zero external build tools required. |
| **Usability / Training** | NFR-DOC-01 | A first-time Gate Guard, Storekeeper, or HR Assistant must be able to complete their core daily task (check-in, issue tool, approve registration) independently using only the Illustrated User Manual screenshots and step-by-step instructions. |
