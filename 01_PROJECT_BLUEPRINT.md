# 01 — BALSONS Enterprise Command Portal v2027: Fresh Project Blueprint

**Document No.:** `BHLS-V27-01`  
**Status:** Draft — Fresh Start Baseline  
**Project:** BALSONS Heavy Lift & Shift (BHLS) — JTRWF Project (Jupiter Tatravagonka Railwheel Factory Pvt. Ltd., Haladiapada, Khordha, Odisha 752056)  
**Target Folder:** `VERSION_2027/` (legacy v3.0 files in parent folder remain untouched)

---

## 1. Purpose of Version 2027
Version 2027 is a **clean-slate rebuild** of the BALSONS Enterprise Command Portal unifying four department portals (**Admin**, **HR**, **Main Gate**, **Store**) plus two public field endpoints (**Employee Self-Registration** and **Employee ID QR Verification**) around:
- **One canonical data schema** (eliminating v3.0's `*_db_v3` vs `*_portal_v2` split and mismatched field names).
- **One authentication, session, and RBAC engine** (Admin-managed **Username + 6-Digit PIN** accounts, eliminating v3.0's 4-digit role-only PINs, conflicting hardcoded PINs `1111`/`1234`/`1357`, and unguarded public routes).
- **One offline-first PWA runtime** (vendored dependencies + single shared logo asset, cutting ~600 KB of duplicate Base64 bloat).
- **One role-scoped Google Apps Script + Drive Vault sync contract** (no blind `no-cors` pushes).

---

## 2. High-Level System Architecture

```mermaid
flowchart TB
  subgraph Public["Public Field Routes (No PIN Required)"]
    REG["hr-register.html\n(10-Language Self-Registration)"]
    VER["hr-verify.html\n(Employee ID QR Verification)"]
  end

  subgraph AuthLayer["Unified Auth & Session Layer"]
    LOGIN["index.html\n(Unified Login + Role Router)"]
    CORE["core/\nconfig · schema · auth · storage · sync · qr · ui"]
  end

  subgraph Portals["4 Authenticated Department Portals"]
    ADM["admin.html\n(Executive Command + 360° Dossier)"]
    HR["hr.html\n(HR Manager Portal)"]
    GATE["gate.html\n(Main Gate + Locked Challan v4)"]
    STORE["store.html\n(Store Manager v2027)"]
  end

  subgraph Backend["Cloud Backend & Storage (Isolated by Dept)"]
    GAS_ADM["Apps Script: Admin Master DB\n(Auth, Audit Chain, Bridge, Digest, Backup)"]
    GAS_HR["Apps Script: HR DB & Vault"]
    GAS_GATE["Apps Script: Gate DB & Vault"]
    GAS_STORE["Apps Script: Store DB & Vault"]
    VAULTS[("4 Isolated Google Drive Vaults\nHR · Gate · Store · Admin")]
  end

  LOGIN --> CORE
  ADM --> CORE
  HR --> CORE
  GATE --> CORE
  STORE --> CORE
  REG -.->|"submitRegistration only"| GAS_HR
  VER -.->|"read-only verify"| GAS_HR

  CORE --> GAS_ADM
  HR --> GAS_HR
  GATE --> GAS_GATE
  STORE --> GAS_STORE
  GAS_ADM --> VAULTS
  GAS_HR --> VAULTS
  GAS_GATE --> VAULTS
  GAS_STORE --> VAULTS
```

---

## 3. Target Folder Structure (`VERSION_2027/`)

```text
VERSION_2027/
├── 01_PROJECT_BLUEPRINT.md
├── 02_PROJECT_REQUIREMENTS.md
├── 03_MISSION_AND_VISION.md
├── 04_PROJECT_ROADMAP.md
├── 05_PROJECT_IMPLEMENTATION_PLAN.md
├── README.md                         # Quickstart & deployment guide
├── index.html                        # Clean Login + Role Router (lightweight)
├── admin.html                        # Admin Executive Command Center + 360° Dossier
├── hr.html                           # HR Manager Portal (auth required)
├── hr-register.html                  # Public 10-language worker self-registration
├── hr-verify.html                    # Public read-only QR ID card verification
├── gate.html                         # Main Gate Portal + Locked Challan v4
├── store.html                        # Store Manager Portal v2027
├── docs/
│   └── user-manual/
│       ├── index.html                        # Offline HD Illustrated User Manual (EN + HI toggle)
│       ├── BALSONS_v2027_User_Manual_EN.pdf  # Print-ready HD PDF — English (before project close)
│       ├── BALSONS_v2027_User_Manual_HI.pdf  # Print-ready HD PDF — Hindi (before project close)
│       ├── quick-cards/                      # 1-page HD laminated pocket guides (EN + HI)
│       └── screenshots/                      # HD (2× Retina) annotated photos/screenshots per step
├── manifest.json                     # PWA manifest (v2027)
├── sw.js                             # Service Worker (caches shell + vendor/ + icons/)
├── .nojekyll                         # Static hosting cleanliness
├── assets/
│   ├── logo.png                      # Single shared BALSONS logo (replaces 13× Base64 copies)
│   ├── icon-192.png
│   └── icon-512.png
├── css/
│   ├── tokens.css                    # Brand palette (#003B47, #0396AF), typography, spacing
│   ├── app.css                       # Shared components, tables, badges, modals, dock
│   └── print.css                     # Print rules: 62×96mm ID cards, Challan v4, Payslips, RFQ
├── js/
│   ├── core/
│   │   ├── config.js                 # Drive Vault IDs, module metadata, constants
│   │   ├── schema.js                 # Canonical entity builders, validators & normalizers
│   │   ├── storage.js                # Namespaced storage adapter (safe JSON, backup, quota)
│   │   ├── auth.js                   # Session guard, unified idle-lock, RBAC, server token flow
│   │   ├── sync.js                   # CORS-safe Apps Script client + offline FIFO queue
│   │   ├── idgen.js                  # Collision-free ID generators (max existing + 1)
│   │   ├── csv.js                    # RFC-4180 CSV exporter (proper \n, formula escaping)
│   │   ├── qr.js                     # Universal QR parser + camera/file scanner adapter
│   │   └── vault.js                  # Camera->Drive upload & Digital Sign-Off Pad
│   ├── modules/
│   │   ├── bridge.js                 # Role-scoped cross-portal bridge & Expiry Radar
│   │   ├── dossier.js                # Admin 360° unified search, index, drawer & print
│   │   ├── admin.js                  # Admin dashboard, DB health, PIN/policy & audit viewer
│   │   ├── hr.js                     # HR directory, attendance, 3-basis payroll, docs, slips
│   │   ├── hr-i18n.js                # 10-language dictionary for registration portal
│   │   ├── gate.js                   # Gate inward/outward, weighbridge, logs, Challan v4
│   │   └── store.js                  # Store catalog, custody loans, kits, TPI, RFQ, HSE
│   └── data/
│       └── store-seed.js             # Seeded 261-SKU baseline & 9 HSE gaps (clean JSON)
├── vendor/                           # Self-hosted offline-safe libraries (pinned versions)
│   ├── chart.umd.min.js
│   ├── lucide.min.js
│   ├── qrcode.min.js
│   └── html5-qrcode.min.js
├── backend/
│   ├── admin-db/Code.gs              # Master DB: auth, tamper-evident audit, bridge, digest
│   ├── hr-db/Code.gs                 # HR DB: roster, attendance, payroll, Vault subfolders
│   ├── gate-db/Code.gs               # Gate DB: inward/outward, challans, Vault subfolders
│   └── store-db/Code.gs              # Store DB: 4-tab merge sync, daily alerts, Vault
└── tests/
    ├── run-tests.js                  # Zero-dependency Node verification suite
    ├── schema.test.js
    ├── qr-rbac-expiry.test.js
    ├── payroll.test.js
    └── csv-idgen.test.js
```

> **Key Improvement Over v3.0:** Splitting `hr-register.html` and `hr-verify.html` out from `hr.html` eliminates the v3.0 bug where the auth guard blocked public QR scans and self-registration forms. Splitting `admin.html` out from `index.html` makes `index.html` load instantly on low-end mobile phones at the Main Gate.

---

## 4. Core Architectural Principles

1. **Single Source of Truth (Zero Duplicate Demo DBs):**
   - Admin KPIs, 360° Dossier, Expiry Radar, and Cross-Portal Bridge all read from the **exact same canonical `balsons_v27_*` namespaces** — never separate stale preview databases.
2. **Canonical Data Model:**
   - Every entity (`Employee`, `Tool`, `Loan`, `Challan`, `Movement`, `VaultDoc`, `BridgeEvent`, `AuditEvent`) has one documented schema validated on write and normalized on import.
3. **Strict Data Isolation & Least Privilege:**
   - HR salary, Aadhaar, PAN, and bank details **never** enter the bridge, Gate, or Store portals.
   - Store receives only `{ empId, name, dept, status }`.
   - Gate receives only `{ empId, name, dept, status }` and `{ toolCode, toolName, qty, passId, status }`.
   - HR receives only `{ empId, openToolsCount, status }` for exit clearance holds.
4. **Unified Authentication (Username + 6-Digit PIN, 1 Seat per Dept) & Zero Hardcoded Defaults:**
   - **Strictly 1 user account per department** (4 seats total: `admin`, `hr`, `gate`, `store`).
   - **First-run setup wizard:** When no Admin account exists yet, `index.html` prompts setup of the initial **Admin Username + 6-Digit PIN** (zero hardcoded default PINs).
   - Every operator signs in with their own **Username + 6-Digit PIN** (1,000,000 combinations vs. 10,000 for 4-digit).
   - **Admin creates, edits, enables/disables, and resets the Username and 6-Digit PIN** for all 4 department seats inside the Admin Portal (stored as salted SHA-256 hashes, never plaintext).
   - Server-verified via Admin Apps Script returning a signed expiring session token (offline fallback only when explicitly enabled with hashed verifier & lockout).
   - No sub-portal hardcodes separate PINs like `1357` or `1234`, and **no sub-portal opens in Admin mode by default** (fixing v3.0 `gate.html` `isAdmin: true` and `store.html` `role: 'Admin'` default bypasses).
   - Gate (`Guard` / `Admin` lock) and Store (`Storekeeper` / `Procurement` / `Admin` lock) operational views remain available as **view/lock modes** under the single department user account without adding extra login seats.
5. **True Offline-First Reliability:**
   - All JS/CSS dependencies pinned and cached in `vendor/` (or build-step CSS without runtime Tailwind CDN).
   - Offline writes land immediately in local storage and enqueue into `balsons_v27_queue` for automatic retry when online.
6. **Honest Network Sync (No Blind `no-cors`):**
   - All Apps Script `POST` requests use `Content-Type: text/plain;charset=utf-8` so JSON responses, auth errors, and validation failures are actually parsed and surfaced to the operator.

---

## 5. Preserved Brand, Fresh Cloud Infrastructure & Hosting
- **Company (From):** Balsons Heavy Lift & Shift (BHLS), At- Manjarwadi, Post- Narayan gaon, Tal- Junner, Dist- Pune 410504 · GST `27AOZPM9947H2ZS`
- **Client (To):** Jupiter Tatravagonka Railwheel Factory Private Limited (JTRWFPL), Haladiapada, Khordha, Odisha 752056 · GST `21AAFCB3592A1Z9`
- **Color System:** Deep Teal `#003B47`, Brand Cyan `#0396AF`, Light Aqua `#ECFAFC`, Alert Crimson `#E74445`
- **Google Account (Fresh v2027 Environment):** `balsonsportals@gmail.com`
- **Fresh Google Drive Vaults & Sheets Databases:** **100% NEW** v2027 Drive folders, Google Sheets DBs, and Apps Script Web Apps (legacy v3.0 folder IDs are **not** reused). `backend/admin-db/Code.gs` includes a one-click `setupFreshEnvironment()` function that creates all 4 fresh isolated Drive Vault folders + subfolders (`HR`, `Gate`, `Store`, `Admin`) and writes their new IDs into config.
- **GitHub Repository & Hosting:**
  - Account: `balsonsportals`
  - Repo: `https://github.com/balsonsportals/BALSONS.git`
  - Hosting Target: **GitHub Pages** (`.nojekyll`, strictly relative `./` paths compatible with `https://balsonsportals.github.io/BALSONS/`)
- **Locked Documents Preserved:** Returnable Material Challan v4 layout (12 ruled rows, tilted red `.chl-stamp`, 3-box signature footer, Indian FY-aware numbering `BHLS-CHL-YY-YY-xxxx` starting April), 62×96mm front/back Employee ID card with crop marks & QR, 10-language HR self-registration form, **3-tab HR engine (Monthly / Daily / Contract)**, 261-SKU Store baseline + 9 HSE compliance gaps (**full editable workspaces** for Store & HR), and **11 Vault Document Categories** (`ID Card`, `Salary / Wage Slip`, `Aadhaar / KYC`, `Police / Medical`, `Challan v4`, `E-Way Bill`, `Gate Photo`, `TPI Certificate`, `Calibration`, `Audit / Backup`, `Other`).
- **Pre-Closure Deliverable:** **HD Illustrated User Manual in English & Hindi** (`docs/user-manual/` — offline HTML with EN/HI toggle + two HD print-ready PDFs with 2× annotated screenshots/photos and bilingual pocket quick-cards).
