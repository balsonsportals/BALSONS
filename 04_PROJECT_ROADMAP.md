# 04 — BALSONS Enterprise Command Portal v2027: Step-by-Step Project Plan (Roadmap)

**Document No.:** `BHLS-V27-04`  
**Status:** Draft — Phased Execution Roadmap  
**Strategy:** Clean-slate modular build inside `VERSION_2027/` with non-destructive v3.0 migration at the end.

---

## 1. Phase Dependency Roadmap

```mermaid
flowchart LR
  P0["Phase 0\nSetup & Governance"] --> P1["Phase 1\nCore Engine & Schemas"]
  P1 --> P2["Phase 2\nBackend Apps Script"]
  P1 --> P3["Phase 3\nAdmin & 360° Dossier"]
  P1 --> P4["Phase 4\nHR + Public Pages"]
  P1 --> P5["Phase 5\nMain Gate + Challan v4"]
  P1 --> P6["Phase 6\nStore v2027 (261 SKUs)"]
  P2 --> P7["Phase 7\nBridge, QR & Vault Sync"]
  P3 --> P7
  P4 --> P7
  P5 --> P7
  P6 --> P7
  P7 --> P8["Phase 8\nOffline PWA & Security"]
  P8 --> P9["Phase 9\nQA, Migration & Go-Live"]
```

---

## 2. Step-by-Step Phases & Exit Gates

### Phase 0 — Foundation, Assets & Governance
- **Goal:** Establish clean repo layout inside `VERSION_2027/` and lock design tokens & shared media.
- **Tasks:**
  1. Create folder structure (`assets/`, `css/`, `js/core/`, `js/modules/`, `js/data/`, `vendor/`, `backend/`, `tests/`).
  2. Extract the single BALSONS logo from v3.0 to `assets/logo.png` and copy `icon-192.png` / `icon-512.png`.
  3. Vendor and pin required JS libraries (`chart.umd.min.js`, `lucide.min.js`, `qrcode.min.js`, `html5-qrcode.min.js`) into `vendor/`.
  4. Author `css/tokens.css`, `css/app.css`, and `css/print.css` (unified brand theme without runtime Tailwind CDN).
- **Exit Gate:** Shared assets & CSS load cleanly offline in a blank test page; zero Base64 logo duplication.

### Phase 1 — Shared Core Engine & Canonical Schemas
- **Goal:** Build the reusable foundation that prevents every v3.0 drift bug.
- **Tasks:**
  1. `js/core/config.js` (company/client headers, Vault URLs, role map, module keys).
  2. `js/core/schema.js` (canonical shapes + validators for Employee, Tool, Loan, Challan, Inward/Outward, Visitor, Contractor, Vehicle, VaultDoc, BridgeEvent).
  3. `js/core/storage.js` (namespaced `balsons_v27_*` safe JSON store, quota warning, JSON backup/restore).
  4. `js/core/idgen.js` (collision-free `max(numericSuffix)+1` generators for `BHLS-OR-*`, `IN-*`, `OUT-*`, `VIS-*`, `BHLS-CHL-*`, SKU prefixes).
  5. `js/core/csv.js` (RFC-4180 CSV exporter with real `\n` and formula-injection guard).
  6. `js/core/auth.js` (unified session guard with public-route allowlist, single `idleMinutes` propagation, RBAC `requireRole()`, lockout).
  7. `js/core/sync.js` (CORS-safe `text/plain` Apps Script client + persistent FIFO offline queue).
  8. `js/core/qr.js` (universal QR parser for `employee`, `tool`, `challan` + camera/file/manual adapter).
  9. Write & pass initial unit tests in `tests/`.
- **Exit Gate:** All Phase 1 unit tests pass via Node.js with 0 failures.

### Phase 2 — Server-Side Backend (`backend/*/Code.gs`)
- **Goal:** Align all 4 isolated Google Apps Script backends with the v2027 contract.
- **Tasks:**
  1. `backend/admin-db/Code.gs`: **Fresh environment bootstrapper `setupFreshEnvironment()`** (creates all 4 NEW isolated Google Drive Vault folders & subfolders under `balsonsportals@gmail.com` + initializes Sheets tabs), `login` (server-side **Username + 6-Digit PIN** verification + `serverToken`), `logout`, `upsertUser` / `resetUserPin` / `setUserActive` / `listUsers` (1 user seat per department, Admin-only), `getPolicy`/`savePolicy`, `pushBridge`/`pullBridge`, `uploadVaultFile`, `verifyAuditChain`, `runDigest`, `runBackup`.
  2. `backend/hr-db/Code.gs`: HR dual-sync, public `submit_registration` (alias `submitRegistration`, Sheet tab `Registrations`), `upload_employee_docs`, public minimal `verifyEmployee` (no PII leak!), Vault subfolder routing (`01_Monthly_Basis_Employees`, `02_Daily_Wages_Employees`, `03_Contract_Employees`).
  3. `backend/gate-db/Code.gs`: Gate sync, Vault subfolders (`01_Returnable_Challans_v4` → `05_Daily_Gate_Reports`).
  4. `backend/store-db/Code.gs`: Timestamp-merged 4-tab sync (`Tools`, `Custody_Loans`, `HSE_Gaps`, `History_Log`), daily alert emails, Vault subfolders (`01_TPI_Certificates` → `05_Store_Stock_Audits`).
- **Exit Gate:** Each backend validates `token`/`syncToken`, returns structured JSON `{ ok, ... }`, and handles malformed payloads gracefully.

### Phase 3 — Unified Login (`index.html`) & Admin Command Center (`admin.html`)
- **Goal:** Fast login entry + clean Admin executive interface reading strictly from live stores.
- **Tasks:**
  1. Build lightweight `index.html` (**First-run Admin Setup Wizard** + **Username + 6-Digit PIN** login form, 6-dot keypad, per-username lockout UI, keyboard support, server login with explicit offline fallback badge).
  2. Build `admin.html` + `js/modules/admin.js` + `js/modules/dossier.js`: live KPIs (honest `0`), portal launchers, DB health matrix, **4-Seat User Accounts (`admin`, `hr`, `gate`, `store` — Username + 6-Digit PIN) & Security Policy console**, full Audit viewer (tagged by `username`), compressed dropdown nav, debounced global 360° search, slide-over Dossier drawer, and CSV export.
- **Exit Gate:** Changing `idleMinutes` propagates immediately to all portals; `0` quantities display as `0`; Dossier search keeps focus smoothly.

### Phase 4 — HR Manager Portal (`hr.html`) & Public Pages (`hr-register.html`, `hr-verify.html`)
- **Goal:** Full HR lifecycle with cleanly isolated public routes.
- **Tasks:**
  1. Extract `hr-i18n.js` (10 languages) and build `hr-register.html` (no auth guard, photo compression, attachments, signature, offline/remote submit).
  2. Build `hr-verify.html` (no auth guard, minimal read-only verification card).
  3. Build **fully editable** `hr.html` + `js/modules/hr.js`: Dashboard, Registrations Inbox, 3-category Directory (`Monthly`, `Daily`, `Contract`), Attendance/OT, **3 Dedicated Payroll/Billing Tabs** (`Monthly` incl. EPF cap/ESI/**PT ₹200**, `Daily` incl. D1–D31 advances & NEFT CSV, and **`Contract Employee` tab** with Contractor, Work Order, muster/man-days, billing & advances), Leaves/Certs, 6-slot Employee Doc Vault (`aadhaar`, `pan`, `bank`, `cert`, `police`, `medical` + `policeVerif`/`medicalFit`), Site Transfer, Store `HOLD_EXIT` indicator, **persisted** Maker-Checker lock (fixing v3.0 `lockedMonths` drop bug), 62×96mm ID cards, Payslips, WhatsApp share.
- **Exit Gate:** Opening `hr-register.html` and `hr-verify.html` in an incognito window works without login redirect; locked payroll month persists across page reload; HR expiries flow to unified Expiry Radar.

### Phase 5 — Main Gate Portal (`gate.html`)
- **Goal:** Fast, mobile-first gate control with accurate QR routing and Locked Challan v4.
- **Tasks:**
  1. Build `gate.html` + `js/modules/gate.js`: Dashboard with overdue challan (`WA Remind`) & TPI alerts, Visitors (`VIS-xxx` + pass), Contractors, Vehicles, Inward & Outward (weighbridge Net Wt, E-Way Bill `eway`, `tpiDue`, photo capture, return matching), Challan v4 (preserve Indian FY-aware `nextChallanRef()`, 12-row print, `.chl-stamp`, 3-box signature, WhatsApp + fixed CSV export).
  2. Connect smart QR scanner routing (Employee → Pass Check, Tool → Gate Pass Check, Challan → Return Matching).
  3. Default to `Guard` mode (never Admin-by-default) and replace hardcoded `1357` Admin lock with unified `auth.js` policy.
- **Exit Gate:** CSV export opens cleanly across rows in Excel; scanning worker QR never fills Challan Ref or Material Description.

### Phase 6 — Store Manager Portal (`store.html`)
- **Goal:** Complete 261-SKU Store operations linked to HR & Gate.
- **Tasks:**
  1. Move clean seed data (261 SKUs + 9 HSE gaps) to `js/data/store-seed.js`.
  2. Build **fully editable** `store.html` + `js/modules/store.js`: Dashboard, inline/modal-editable Catalog (including `HF-010`/`HF-079` `TBD` quantities) + QR stickers (with offline SVG fallback for images), Custody Issue/Return linked to HR `empId` + Crew Kits + Signature Pad + `status: 'ISSUED' | 'RETURNED'`, TPI/Cal compliance + Safety Lock, Multi-Site, Rental Burn-Rate (**70% `BUY NOW` threshold**), 3-Vendor (`vendorA/B/C` → L1) GST 18% RFQ PDF, 9 HSE Gaps + Low-Stock Reorder + Audit Log (`History_Log`).
  3. Preserve `Storekeeper` & `Procurement` sub-roles, default away from `Admin`, and replace hardcoded `1234` PIN with unified `auth.js` policy.
- **Exit Gate:** Issuing a tool to an HR `empId` immediately counts as an active loan in 360° Dossier and generates an exit-clearance hold for HR; expired TPI tools trigger safety lock & Admin Expiry Radar.

### Phase 7 — Cross-Portal Bridge, Vault Upload & Digital Sign-Off Pad
- **Goal:** End-to-end closed-loop workflow across all 4 departments.
- **Tasks:**
  1. Build `js/modules/bridge.js` & `js/core/vault.js` (Floating Control Dock, Cam→Drive upload with offline queue, Sign-Off Pad, Bridge UI).
  2. Verify closed loops:
     - **HR → Gate:** Active/Exited sanitized pass list.
     - **Store → Gate → Store:** Returnable Tool Gate Pass drafted in Store → closed at Gate → stock return notified in Store.
     - **Store → HR:** Unreturned custody loans → `HOLD_EXIT` warning in HR & Admin Dossier.
     - **All → Admin:** Unified 30/15/7-day Expiry Radar & 360° Dossier.
- **Exit Gate:** All 4 closed loops verified end-to-end with live local state and mock Apps Script responses.

### Phase 8 — Offline PWA, Performance & Security Hardening
- **Goal:** Field-ready resilience and security sign-off.
- **Tasks:**
  1. Configure `manifest.json` & `sw.js` pre-caching all HTML, CSS, JS, `vendor/`, and `assets/`.
  2. Run XSS audit (confirm `esc()` usage on all dynamic templates), remove all default PIN hints, enforce CSV formula-injection escaping, verify `localStorage` quota handling.
  3. Verify print layouts (`@media print`) on ID Cards, Challan v4, Payslips, Daily Gate Report, and RFQ PDF.
- **Exit Gate:** Full offline reload test passes in DevTools/mobile Airplane Mode with intact styling, icons, charts, and QR generation.

### Phase 9 — QA, UAT, v3.0 Migration, Illustrated User Manual & Go-Live
- **Goal:** Safe cutover with zero data loss from v3.0 and complete photo-illustrated operator training docs **before closing the project**.
- **Tasks:**
  1. Build one-time non-destructive **v3.0 → v2027 Migration Utility** (reads legacy `balsons_hr_portal_v2`, `balsons_gate_entry_v1`, `balsons_store_portal_v2`, `balsons_admin_db_v3`, downloads JSON backup, maps legacy field names to canonical `v27` schemas).
  2. Run full automated Node test suite + manual UAT checklist with Admin, HR, Gate, and Store managers.
  3. **Capture & Build HD Illustrated User Manual — English & Hindi (Mandatory Pre-Closure Deliverable):**
     - Capture **HD (2× Retina)** desktop & mobile screenshots/photos of every finalized v2027 screen and workflow.
     - Add crisp numbered callout annotations, plain-language step-by-step instructions, Do/Don't boxes, and troubleshooting FAQs in **English AND Hindi**.
     - Publish offline HTML manual (`docs/user-manual/index.html` with EN/HI toggle), **HD print-ready PDFs** (`BALSONS_v2027_User_Manual_EN.pdf` & `BALSONS_v2027_User_Manual_HI.pdf`), and 1-page HD laminated pocket cards (EN + HI) for Gate, Store, and HR.
     - Link the manual from the Help button/footer of every portal and verify a non-technical operator can follow it end-to-end.
  4. Create **fresh NEW Google Drive Vaults, Sheets DBs & Apps Script Web Apps** under `balsonsportals@gmail.com` (`setupFreshEnvironment()`), set `ADMIN_ALERT_EMAIL=balsonsportals@gmail.com` & weekly backup trigger, initialize the **4 department seats (Username + 6-Digit PIN)** via First-Run Setup + Admin Portal, and deploy to **GitHub Pages** (`https://github.com/balsonsportals/BALSONS.git` → `balsonsportals.github.io/BALSONS/`).
- **Exit Gate:** All **6** Release Gates from `03_MISSION_AND_VISION.md` (including Illustrated User Manual sign-off) passed.

---

## 3. Key Risk Register & Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Browser `localStorage` 5 MB quota filled by photos/signatures | High | Compress photos heavily on capture (avatars 240px, docs 900–1400px JPEG); push binaries to Drive Vault and store only Drive URLs locally after sync. |
| Site internet drops during shift | High | Self-hosted `vendor/` cached by `sw.js` + persistent FIFO offline sync queue + visible queue badge. |
| Data drift between portals during future edits | Medium | All portals consume `js/core/schema.js` canonical builders; automated Node tests fail on mismatched field names. |
| Apps Script cold-start latency or CORS issues | Medium | Standardize on `Content-Type: text/plain;charset=utf-8` + timeout handling + honest retry UX (never `no-cors`). |
| Accidental loss of v3.0 data during cutover | Critical | Keep parent folder v3.0 untouched; mandatory backup download before migrating into `balsons_v27_*` keys. |
