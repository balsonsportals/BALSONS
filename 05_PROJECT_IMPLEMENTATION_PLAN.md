# 05 — BALSONS Enterprise Command Portal v2027: Project Implementation Plan

**Document No.:** `BHLS-V27-05`  
**Status:** Draft — Technical Implementation Spec  
**Companion Docs:** `01_PROJECT_BLUEPRINT.md`, `02_PROJECT_REQUIREMENTS.md`, `03_MISSION_AND_VISION.md`, `04_PROJECT_ROADMAP.md`

---

## 1. Canonical Storage Namespaces (`balsons_v27_*`)

| Namespace Key | Owner | Contains | Cloud Synced? |
|---|---|---|---|
| `balsons_v27_session` | `auth.js` | `{ username, displayName, role, subRole, serverToken, loginAt, lastActive, idleMinutes, mode }` | No (device session) |
| `balsons_v27_config` | `config.js` / Admin | `{ endpoints: { admin, hr, gate, store }, roleSyncToken, idleMinutes, vaultRoot }` | Admin DB |
| `balsons_v27_admin` | `admin.html` | `{ users[], vaultDocs[], audit[], lockouts{}, dbStatus{} }` | Admin Master DB |
| `balsons_v27_hr` | `hr.html` | `{ employees[], registrations[], attendance{}, leaves[], lockedMonths{}, payMonth }` | HR DB |
| `balsons_v27_gate` | `gate.html` | `{ inward[], outward[], vehicles[], visitors[], contractors[], challans[] }` | Gate DB |
| `balsons_v27_store` | `store.html` | `{ tools[], loans[], hseGaps[], historyLog[] }` | Store DB |
| `balsons_v27_bridge` | `bridge.js` | `{ hr_to_gate[], store_to_gate[], gate_to_store[], store_to_hr[], updatedAt }` | Admin Master DB |
| `balsons_v27_queue` | `sync.js` | `[{ id, url, body, queuedAt, attempts, lastError }]` | Flushes to Apps Script |

---

## 2. Canonical Entity Schemas (Zero Drift Contract)

### 2.1 `Employee` (`balsons_v27_hr.employees[]`)
```json
{
  "empId": "BHLS-OR-M-001",
  "category": "Monthly Basis | Daily Wages Basis | Contract Employee",
  "name": "Full Legal Name",
  "fatherName": "",
  "dob": "YYYY-MM-DD",
  "gender": "",
  "bloodGroup": "O+",
  "phone": "",
  "emergencyContact": "",
  "address": "",
  "role": "Lead Site Engineer",
  "dept": "Site Engineering",
  "site": "JTRWF Project",
  "contractorName": "",
  "workOrder": "",
  "status": "ACTIVE | EXITED | ON_HOLD",
  "joinDate": "YYYY-MM-DD",
  "exitDate": "",
  "compensation": {
    "basic": 0, "da": 0, "hra": 0, "conveyance": 0, "allowance": 0,
    "dailyRate": 0, "bata": 0, "advance": 0, "tds": 0,
    "dailyAdvances": {}, "openingBalances": {}, "paidAmounts": {}
  },
  "kyc": { "aadhaar": "", "pan": "", "uan": "", "esic": "", "bankName": "", "bankAcc": "", "ifsc": "" },
  "compliance": {
    "certType": "", "certDue": "YYYY-MM-DD",
    "policeStatus": "Pending | Verified | Expired", "policeExpiry": "YYYY-MM-DD",
    "medicalStatus": "Pending | Fit | Expired", "medicalExpiry": "YYYY-MM-DD",
    "idExpiry": "YYYY-MM-DD"
  },
  "docs": { "aadhaar": null, "pan": null, "bank": null, "cert": null, "police": null, "medical": null },
  "driveFileUrls": {},
  "driveFolderUrl": "",
  "photoUrl": "",
  "siteHistory": [],
  "updatedAt": "ISO-8601"
}
```
> **Payroll note:** `calcMonthly` preserves EPF (12% capped at ₹15,000 or ₹25,000), EPS (8.33%), EDLI (0.5%), ESI (0.75% / 3.25% when gross ≤ ₹21,000), and **Professional Tax (₹200 when gross ≥ ₹21,000)**. `balsons_v27_hr` **must persist `lockedMonths`**.  
> **Bridge projection (`hr_to_gate`):** `{ empId, name, dept, status, idExpiry }` **only**. Never `compensation`, `kyc`, or `docs`.

### 2.2 `Tool` (`balsons_v27_store.tools[]`)
```json
{
  "toolCode": "HF-001",
  "category": "Hardware & Fasteners",
  "name": "Socket Wrench",
  "spec": "5.5mm - 13mm",
  "uom": "EA",
  "qty": 1,
  "issuedQty": 0,
  "minPar": null,
  "bin": "",
  "site": "JTRWF Project",
  "specStatus": "Complete | Partial - Verify | ACTION: Spec Needed",
  "buyRent": "Buy | Evaluate Rent",
  "certReq": false,
  "certNo": "",
  "tpiAgency": "",
  "tpiExpiry": "YYYY-MM-DD",
  "calExpiry": "YYYY-MM-DD",
  "certUrl": "",
  "rfq": { "hsn": "", "gstPct": 18, "vendorA": 0, "vendorB": 0, "vendorC": 0, "l1": 0 },
  "rental": { "dailyHireRate": 0, "hireStartDate": "" },
  "imgUrl": "",
  "notes": "",
  "updatedAt": "ISO-8601"
}
```
> **Sub-roles & thresholds:** `Storekeeper` & `Procurement` lock Reset & Sync Settings behind Admin (never default to Admin). Rental burn-rate flags **`BUY NOW`** when accrued hire reaches **≥ 70%** of buy price. `getTpiState()` uses `< 0` (`expired`), `≤ 30d` (`soon`), else `valid` or `unscheduled`.

### 2.3 `CustodyLoan` (`balsons_v27_store.loans[]`)
```json
{
  "loanId": "LN-1734930000000",
  "toolCode": "LR-001",
  "toolName": "Web sling 10T 6m",
  "qty": 2,
  "empId": "BHLS-OR-D-001",
  "holderName": "Worker Name",
  "site": "JTRWF Project",
  "zone": "Bay A",
  "issuedAt": "YYYY-MM-DD",
  "dueDate": "YYYY-MM-DD",
  "status": "ISSUED | RETURNED",
  "returnedAt": "",
  "sigUrl": "",
  "updatedAt": "ISO-8601"
}
```
> **Bridge projection (`store_to_hr`):** Aggregated strictly by `empId` where `status === 'ISSUED'` → `{ empId, openToolsCount, status: 'HOLD_EXIT' }`.

### 2.4 `Challan` (`balsons_v27_gate.challans[]`)
```json
{
  "challanNo": "BHLS-CHL-26-27-0001",
  "type": "Returnable | Non-Returnable",
  "status": "OPEN | PARTIAL | CLOSED",
  "date": "YYYY-MM-DD",
  "dueDate": "YYYY-MM-DD",
  "vehicleNo": "OD02ZT4455",
  "party": "Jupiter Tatravagonka Railwheel Factory Private Limited (JTRWFPL)",
  "toAddr": "", "toGst": "",
  "fromName": "", "fromAddr": "", "fromGst": "",
  "note": "",
  "linkedPassId": "",
  "items": [{ "desc": "", "unit": "NOS", "qty": 1, "recBack": 0 }],
  "updatedAt": "ISO-8601"
}
```
> **Gate Movement Records (`inward[]` / `outward[]` / `visitors[]` / `contractors[]` / `vehicles[]`):**
> - `inward[]`: preserves `tpiDue`, `netWt`, `photo`, `cat`, `chlRef`
> - `outward[]`: preserves `eway` (E-Way Bill), `netWt`, `photo`, `due`, `status` (`Dispatched`)
> - `visitors[]`: `uid`, `passNo`, `name`, `phone`, `company`, `host`, `purpose`, `idProof`, `inTime`, `outTime`
> - `contractors[]`: `id`, `name`, `contact`, `phone`, `wo`, `scope`, `limit`, `valid`, `status`
> - `vehicles[]`: `uid`, `vehNo`, `type`, `driver`, `phone`, `lic`, `purpose`, `inTime`, `outTime`
> - `nextChallanRef()` preserves Indian Financial Year logic (`BHLS-CHL-YY-YY-xxxx`, FY starts April).

### 2.5 `UserAccount` (`balsons_v27_admin.users[]` — Strictly 1 Seat per Dept, Admin Managed)
```json
{
  "username": "gate.manager",
  "displayName": "Main Gate Manager",
  "role": "admin | hr | gate | store",
  "pinHash": "sha256(salt + '|' + 6-digit-pin)",
  "pinSalt": "random-16-byte-hex",
  "active": true,
  "mustChangePin": false,
  "updatedAt": "ISO-8601",
  "updatedBy": "admin.username"
}
```
> **Rules:**
> - **Strictly 1 account per department role** (`admin`, `hr`, `gate`, `store` — 4 seats max).
> - PINs must match `/^\d{6}$/` (**6 digits only** — 4-digit PINs rejected by validator).
> - First-run setup creates the `admin` seat with zero hardcoded defaults; Admin then configures `hr`, `gate`, and `store` usernames & 6-digit PINs.
> - `pinHash` & `pinSalt` are **never** returned to non-Admin clients or written to audit logs.

---

## 3. Unified Apps Script API Contract

All requests send `Content-Type: text/plain;charset=utf-8` (avoiding CORS preflight failures on Google Apps Script) and return `{ ok: true|false, ... }`:

| Target Script | `action` | Auth Required | Purpose |
|---|---|---|---|
| Admin Master | `login` | `username` + 6-digit `pin` | Verify salted SHA-256 6-digit PIN server-side, return expiring `serverToken`, `role`, `subRole`, `idleMinutes` |
| Admin Master | `logout` | `token` | Invalidate `serverToken` & record audit event |
| Admin Master | `upsertUser` / `resetUserPin` / `setUserActive` / `listUsers` | Admin `token` | Create/edit Username, role/sub-role, enable/disable user, or reset **6-digit PIN** |
| Admin Master | `savePolicy` | Admin `token` | Update idle lock timeout & Vault policy |
| Admin Master | `pushBridge` / `pullBridge` | Role-scoped `token` / `syncToken` | Write/read authorized bridge channels only |
| Admin Master | `uploadVaultFile` | Role-scoped `token` | Upload compressed photo/PDF/sig to role subfolder in Drive Vault |
| Admin Master | `verifyAuditChain` | Admin `token` | Validate SHA-256 chained audit ledger |
| Admin Master | `runDigest` / `runBackup` | Admin `token` | Trigger daily email digest / weekly JSON backup to Drive |
| HR DB | `submit_registration` (alias `submitRegistration`) | Public (rate-limited) | Accept `hr-register.html` form + attachments into `Registrations` tab |
| HR DB | `upload_employee_docs` | HR/Admin `token` | Save 6-slot employee docs into HR Drive category subfolder |
| HR DB | `verifyEmployee` | Public (minimal) | Return `{ empId, name, role, site, bloodGroup, status, badges }` only |
| HR DB | `syncAll` / `getAll` | HR/Admin `token` | Full HR state sync (including `lockedMonths`!) |
| Gate DB | `syncAll` / `getAll` | Gate/Admin `token` | Full Gate state sync |
| Store DB | `push` / `syncMerge` / `getAll` | Store/Admin `token` | Timestamp-merged 4-tab sync (`Tools`, `Custody_Loans`, `HSE_Gaps`, `History_Log`) |

---

## 4. Exact Build Sequence (File Creation Order)

| Step | Files Created | Key Verification |
|---:|---|---|
| 1 | `assets/logo.png`, `assets/icon-*.png`, `vendor/*` | Offline loading check; file size audit |
| 2 | `css/tokens.css`, `css/app.css`, `css/print.css` | Light/mobile/print preview check |
| 3 | `js/core/config.js`, `schema.js`, `storage.js`, `idgen.js`, `csv.js` | Unit tests pass (`tests/schema.test.js`, `csv-idgen.test.js`) |
| 4 | `js/core/auth.js`, `sync.js`, `qr.js`, `vault.js` | Unit tests pass (`tests/qr-rbac-expiry.test.js`) |
| 5 | `js/modules/bridge.js`, `dossier.js` | Pure expiry radar & bridge ACL tests pass |
| 6 | `index.html` + `admin.html` + `js/modules/admin.js` | Login, lockout, idle sync, 360° search focus check |
| 7 | `js/modules/hr-i18n.js`, `hr-register.html`, `hr-verify.html`, `hr.html`, `js/modules/hr.js` | Incognito public mode test + `payroll.test.js` |
| 8 | `gate.html` + `js/modules/gate.js` | CSV newline test + QR worker vs material routing test |
| 9 | `js/data/store-seed.js`, `store.html`, `js/modules/store.js` | 261-SKU render, TPI safety lock, loan `empId` hold test |
| 10 | `backend/{admin,hr,gate,store}-db/Code.gs` | Mock & live Apps Script integration tests |
| 11 | `manifest.json`, `sw.js`, `.nojekyll`, `README.md` | Full Airplane-Mode PWA reload test |
| 12 | `js/tools/migrate-v3.js` (optional helper page/modal) | Non-destructive v3.0 → v2027 migration dry-run |
| 13 | `docs/user-manual/` (HTML + PDF + annotated screenshots + pocket cards) | Non-technical operator walkthrough before project close |

---

## 5. Non-Destructive v3.0 → v2027 Field Migration Map

| Legacy v3.0 Key & Field | → | Canonical v2027 Key & Field |
|---|---|---|
| `balsons_hr_portal_v2.employees[].id` | → | `balsons_v27_hr.employees[].empId` |
| `...policeVerif.expiry` / `medicalFit.expiry` / `certDue` | → | `...compliance.policeExpiry` / `medicalExpiry` / `certDue` |
| `balsons_gate_entry_v1.challans[].ref` | → | `balsons_v27_gate.challans[].challanNo` |
| `...challans[].toName` / `expectedBack` | → | `...party` / `dueDate` |
| `...challans[].status` (`Open`/`Partially Returned`/`Returned`) | → | `...status` (`OPEN`/`PARTIAL`/`CLOSED`) |
| `balsons_store_portal_v2.tools[].id` / `cat` / `certDueDate` | → | `balsons_v27_store.tools[].toolCode` / `category` / `tpiExpiry` |
| `balsons_store_portal_v2.tools[].vendorA/B/C` / `dailyHireRate` | → | `...rfq.vendorA/B/C` / `rental.dailyHireRate` |
| `balsons_store_portal_v2.loans[].toolId` / `person` / `returned` | → | `balsons_v27_store.loans[].toolCode` / `holderName` / `status` (`ISSUED`/`RETURNED`) |
| `balsons_gate_entry_v1.isAdmin` / `balsons_store_role_v2` | → | Ignored on fresh login (must authenticate via unified `auth.js`) |
| `balsons_admin_db_v3.idleMinutes` | → | `balsons_v27_config.idleMinutes` |

> Legacy `localStorage` keys are **never deleted automatically**; migration writes only to `balsons_v27_*` after downloading a timestamped JSON backup.

---

## 6. Automated Test & Verification Suite (`tests/`)

Run with zero extra installs via Node.js (`node tests/run-tests.js`):
1. **`schema.test.js`:** Rejects invalid dates/negative qty; verifies `hr_to_gate` strips salary/Aadhaar/bank/PAN.
2. **`qr-rbac-expiry.test.js`:** Tests `parseUniversalQR` on employee/tool/challan JSON & text, `isRoleAllowed`, `canAccessBridgeChannel`, and `computeExpiryRadar` buckets (`expired`, `≤7d`, `≤15d`, `≤30d`) using canonical fields.
3. **`payroll.test.js`:** Verifies `calcMonthly` (EPF cap ₹15,000 vs ₹25,000, ESI ₹21,000 cutoff, **PT ₹200 when gross ≥ ₹21,000**) and `calcDaily` (days×rate + bata − D1–D31 advances + opening/paid balance) plus `lockedMonths` persistence across reload.
4. **`csv-idgen.test.js`:** Verifies CSV contains real `\n` (zero literal `\\n`), escapes quotes/commas, neutralizes formula prefixes (`=`, `+`, `-`, `@`), preserves FY-aware `nextChallanRef()`, and confirms ID generator returns `max+1` even after deletions.

---

## 7. HD Illustrated User Manual Specification — English & Hindi (Mandatory Before Project Close)

Before closing Version 2027, deliver a complete, plain-language **HD Illustrated User Manual in both English & Hindi** with **2× Retina annotated screenshots/photos** stored in `VERSION_2027/docs/user-manual/`:

### Deliverables
- **`docs/user-manual/index.html`** — Offline-readable, searchable visual manual with **EN / हिन्दी toggle**, linked from every portal's Help button/footer (pre-cached in `sw.js`).
- **`docs/user-manual/BALSONS_v2027_User_Manual_EN.pdf`** — Print-ready **HD A4 PDF (English)** for site office binders.
- **`docs/user-manual/BALSONS_v2027_User_Manual_HI.pdf`** — Print-ready **HD A4 PDF (Hindi / हिन्दी)** for site teams.
- **`docs/user-manual/quick-cards/`** — 3 single-page **HD bilingual (EN + HI)** laminated pocket guides (**Main Gate Guard Card**, **Storekeeper Card**, **HR Assistant Card**).

### Required Screenshot / Photo Shot-List (with Numbered Callout Arrows)
| Chapter | Audience | Annotated Screenshots / Photos Needed |
|---|---|---|
| Ch. 1: Getting Started | All Users | PWA "Install App" on Android, **Username + 6-Digit PIN** login keypad, Offline vs Online indicator dot, Auto-Lock screen |
| Ch. 2: Admin Command Center | Admin | Live KPIs, Portal Launchers, 360° Dossier search & slide-over drawer, Expiry Radar, **Creating Usernames & 6-Digit PINs**, Policy setup, Audit Chain verify |
| Ch. 3: HR Manager Portal | HR | Registrations Inbox approval, Adding employee (Monthly/Daily/Contract), 6-slot Doc Vault & Drive sync, Attendance/OT grid, Monthly/Daily Payroll + D1–D31 Advance modal + Lock month, 62×96mm ID Card print |
| Ch. 4: Public Worker Pages | Workers / Security | `hr-register.html` language picker (10 languages) + photo capture + signature on phone, `hr-verify.html` QR scan result badge |
| Ch. 5: Main Gate Portal | Gate Manager / Guard | Smart QR Scanner (Worker vs Tool vs Challan), Inward/Outward weighbridge + photo capture, Creating & printing Challan v4, Partial return matching, Overdue `WA Remind`, Visitor Pass print |
| Ch. 6: Store Portal v2027 | Storekeeper / Procurement | Catalog grid/table + QR stickers, Crew Kits 1-click issue, Issuing tool to HR `empId` + Signature Pad, TPI expired safety lock banner, Rental Burn-Rate (`BUY NOW`), 3-Vendor GST 18% RFQ PDF, HSE Gap promote & Reorder Indent |
| Ch. 7: Floating Dock & Bridge | All Managers | Universal QR lookup, Cam → Drive Vault upload, Digital Sign-Off Pad, Bridge sync (`HR→Gate`, `Store↔Gate`, `Store→HR HOLD_EXIT`), Offline Queue flush |
| Ch. 8: Troubleshooting & FAQs | All Users | Camera blocked fix, No-internet queue behavior, Forgotten PIN escalation, Printer scaling (100% / no headers) for ID Cards & Challan v4 |

---

## 8. Production Go-Live & Project Closure Checklist
- [ ] All Node tests pass (`0` failures)
- [ ] `hr-register.html` & `hr-verify.html` accessible without PIN; private data absent
- [ ] `gate.html` opens in `Guard` mode by default; CSV opens cleanly across rows in Excel/Sheets
- [ ] `store.html` opens in non-Admin sub-role by default; `HOLD_EXIT` syncs to HR accurately
- [ ] `hr.html` `lockedMonths` persists across page reload; PT ₹200 verified
- [ ] HR, Gate, and Store expiries all populate Admin Expiry Radar & 360° Dossier
- [ ] Tool loan issued to HR `empId` displays `HOLD_EXIT` in HR & Admin
- [ ] Fresh NEW Google Drive Vault folders (`setupFreshEnvironment()`), 4 NEW Sheets DBs, and 4 NEW Apps Script Web Apps deployed under **`balsonsportals@gmail.com`** (`Execute as: Me`, `Who has access: Anyone`)
- [ ] Script Properties set: `ADMIN_ALERT_EMAIL=balsonsportals@gmail.com`, `ADMIN_SECRET`
- [ ] First-run Admin setup completed; all **4 single-seat department accounts (Username + 6-Digit PIN)** active; 4-digit PINs rejected (zero default hints in UI)
- [ ] `Contract Employee` dedicated 3rd HR tab verified; HR & Store full inline/modal editing verified
- [ ] Deployed to **GitHub Pages** from `https://github.com/balsonsportals/BALSONS.git` (`balsonsportals.github.io/BALSONS/`) with relative `./` PWA paths
- [ ] `setupAdminDatabase()` + `setupEnterpriseTriggers()` executed
- [ ] Full offline reload + queued sync flush verified on mobile device
- [ ] Print PDFs verified: 62×96mm ID Card, Challan v4, Payslips (Monthly/Daily/Contract), GST 18% RFQ
- [ ] **HD Illustrated User Manual — English & Hindi (offline HTML + EN HD PDF + HI HD PDF + 3 bilingual HD pocket quick-cards with 2× annotated photos/screenshots & easy step-by-step instructions) delivered, linked inside every portal, and signed off by operators before closing project**
