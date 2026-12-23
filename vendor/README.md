# Vendored Offline Libraries (`VERSION_2027/vendor/`)

To guarantee 100% offline PWA reliability (zero runtime CDN failures), Version 2027 hosts pinned third-party libraries locally in this folder:

| File | Exact Pinned Version (from v3.0 portals) | Used By |
|---|---|---|
| `chart.umd.min.js` | `chart.js@4.4.3` | Admin, HR, Gate, Store dashboards |
| `lucide.min.js` | `lucide@0.460.0` | Crisp UI icons |
| `qrcode.min.js` | `qrcodejs@1.0.0` | Employee ID cards, QR stickers, Challan/Store labels |
| `html5-qrcode.min.js` | `html5-qrcode@2.3.8` | Camera + photo file QR scanner fallback |

> Note: Tailwind CSS CDN is **not** needed in v2027 because `css/tokens.css`, `css/app.css`, and `css/print.css` provide the complete offline design system.
