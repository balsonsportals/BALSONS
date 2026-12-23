/* BALSONS Enterprise Command Portal v2027 — Core Configuration (Phase 1)
 * Single source of truth for brand metadata, namespaces, roles & fresh Vault slots.
 * Legacy v3.0 Google Drive folder IDs are intentionally NOT reused.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BHLS = root.BHLS || {};
    root.BHLS.config = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var STORAGE_KEYS = {
    session: 'balsons_v27_session',
    config: 'balsons_v27_config',
    admin: 'balsons_v27_admin',
    hr: 'balsons_v27_hr',
    gate: 'balsons_v27_gate',
    store: 'balsons_v27_store',
    bridge: 'balsons_v27_bridge',
    queue: 'balsons_v27_queue'
  };

  var ROLES = ['admin', 'hr', 'gate', 'store'];

  var ROLE_LABELS = {
    admin: 'Admin',
    hr: 'HR Manager',
    gate: 'Main Gate Manager',
    store: 'Store Manager'
  };

  // Safe default operational view mode inside sub-portals (never Admin-by-default)
  var DEFAULT_VIEW_MODE = {
    admin: 'admin',
    hr: 'hr',
    gate: 'guard',
    store: 'storekeeper'
  };

  var PUBLIC_PAGES = ['hr-register.html', 'hr-verify.html'];

  var PORTAL_ROUTES = {
    admin: './admin.html',
    hr: './hr.html',
    gate: './gate.html',
    store: './store.html'
  };

  var BRIDGE_ACL = {
    admin: ['hr_to_gate', 'store_to_gate', 'gate_to_store', 'store_to_hr'],
    hr: ['hr_to_gate', 'store_to_hr'],
    gate: ['hr_to_gate', 'store_to_gate', 'gate_to_store'],
    store: ['store_to_gate', 'gate_to_store', 'store_to_hr']
  };

  // Fresh v2027 Vault structure (IDs populated by Admin's setupFreshEnvironment())
  var VAULT_SCHEMA = {
    hr: {
      label: 'HR Vault',
      folderId: '',
      url: '',
      subfolders: [
        '01_Monthly_Basis_Employees',
        '02_Daily_Wages_Employees',
        '03_Contract_Employees',
        '04_Pending_Registrations',
        '05_Compliance_and_Audits'
      ]
    },
    gate: {
      label: 'Main Gate Vault',
      folderId: '',
      url: '',
      subfolders: [
        '01_Returnable_Challans_v4',
        '02_Material_Inward_Logs',
        '03_Material_Outward_Logs',
        '04_EWay_Bills_and_Photos',
        '05_Daily_Gate_Reports'
      ]
    },
    store: {
      label: 'Store Vault',
      folderId: '',
      url: '',
      subfolders: [
        '01_TPI_Certificates',
        '02_Calibration_Reports',
        '03_Issue_and_Return_Slips',
        '04_Tool_QR_Label_Sheets',
        '05_Store_Stock_Audits'
      ]
    },
    admin: {
      label: 'Admin Master Vault',
      folderId: '',
      url: '',
      subfolders: [
        '01_Security_Audit_Logs',
        '02_Database_Backups',
        '03_Policy_and_Compliance',
        '04_Executive_Summaries'
      ]
    }
  };

  var VAULT_CATEGORIES = [
    'ID Card',
    'Salary / Wage Slip',
    'Aadhaar / KYC',
    'Police / Medical',
    'Challan v4',
    'E-Way Bill',
    'Gate Photo',
    'TPI Certificate',
    'Calibration',
    'Audit / Backup',
    'Other'
  ];

  var HR_CATEGORIES = ['Monthly Basis', 'Daily Wages Basis', 'Contract Employee'];

  var HR_DEPTS = [
    'Mechanical & Erection',
    'Welding & Fabrication',
    'Rigging & Crane',
    'Site Engineering',
    'HSE & Quality',
    'Store & Logistics',
    'HR & Accounts'
  ];

  var HR_DOC_SLOTS = ['aadhaar', 'pan', 'bank', 'cert', 'police', 'medical'];

  var STORE_CAT_PREFIXES = {
    'Hardware & Fasteners': 'HF',
    'Lifting & Rigging Equipment': 'LR',
    'Power Tools & Equipment': 'PT',
    'Measuring & Testing Instruments': 'MT',
    'Cables & Connectivity': 'CC',
    'Consumables & Chemicals': 'CS',
    'Safety & PPE': 'SP'
  };

  var CREW_KITS = {
    rigging: ['shackle', 'sling', 'chain block', 'lever hoist', 'eyebolt'],
    welding: ['welding', 'tig', 'wig', 'electrode', 'grinder'],
    torque: ['torque', 'dial', 'spirit level', 'feeler', 'caliper'],
    electrical: ['vde', 'insulated', 'multimeter', 'clamp meter', 'cable']
  };

  var DEFAULT_FROM = {
    name: 'Balsons Heavy Lift & Shift (BHLS)',
    addr: 'At- Manjarwadi, Post- Narayan gaon, Tal- Junner, Dist- Pune 410504',
    gst: '27AOZPM9947H2ZS'
  };

  var DEFAULT_TO = {
    name: 'Jupiter Tatravagonka Railwheel Factory Private Limited (JTRWFPL)',
    addr: 'Haladiapada (Haldiapada), Khordha Tahasil, District Khurda, Odisha 752056 India',
    gst: '21AAFCB3592A1Z9'
  };

  var DEFAULT_CHALLAN_NOTE =
    'the above material is for job work handling of heavy machines , equipment.\nWill be returned after completing work.';

  var HOSTING = {
    version: '2027.1.0',
    googleAccount: 'balsonsportals@gmail.com',
    githubAccount: 'balsonsportals',
    repoUrl: 'https://github.com/balsonsportals/BALSONS.git',
    pagesUrl: 'https://balsonsportals.github.io/BALSONS/'
  };

  var SECURITY = {
    pinLength: 6,
    maxLoginAttempts: 5,
    lockoutMs: 30000,
    defaultIdleMinutes: 15,
    minIdleMinutes: 2,
    maxIdleMinutes: 120,
    rentalBuyThresholdPct: 70,
    expirySoonDays: 30
  };

  return {
    STORAGE_KEYS: STORAGE_KEYS,
    ROLES: ROLES,
    ROLE_LABELS: ROLE_LABELS,
    DEFAULT_VIEW_MODE: DEFAULT_VIEW_MODE,
    PUBLIC_PAGES: PUBLIC_PAGES,
    PORTAL_ROUTES: PORTAL_ROUTES,
    BRIDGE_ACL: BRIDGE_ACL,
    VAULT_SCHEMA: VAULT_SCHEMA,
    VAULT_CATEGORIES: VAULT_CATEGORIES,
    HR_CATEGORIES: HR_CATEGORIES,
    HR_DEPTS: HR_DEPTS,
    HR_DOC_SLOTS: HR_DOC_SLOTS,
    STORE_CAT_PREFIXES: STORE_CAT_PREFIXES,
    CREW_KITS: CREW_KITS,
    DEFAULT_FROM: DEFAULT_FROM,
    DEFAULT_TO: DEFAULT_TO,
    DEFAULT_CHALLAN_NOTE: DEFAULT_CHALLAN_NOTE,
    HOSTING: HOSTING,
    SECURITY: SECURITY
  };
}));
