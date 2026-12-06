# A.M. Aliman Website — Security, Firebase & Feature Handoff Notes

This document summarizes the latest security, database, paperwork, and copy upgrades made to the **A.M. Aliman Siphoning & Plumbing Services** website so anyone pulling this repository knows how everything is configured and how to deploy it safely.

---

## 1. Hidden Admin Login & Two-Layer Security

The admin portal is no longer accessible at `/admin` or `/admin.html`. It is protected by **two independent layers**:

### Layer 1: Hidden Secret URL (Server-Side Route)
- **Express server (`server.js`)** serves `admin.html` **only** at the path configured in the `ADMIN_ROUTE_SLUG` environment variable:
  - Example: setting `ADMIN_ROUTE_SLUG=your-secret-slug` serves the admin gate at `https://yourdomain.com/your-secret-slug`.
  - Allowed characters in `ADMIN_ROUTE_SLUG`: letters, numbers, hyphens (`-`), underscores (`_`), and single dots (`.`). Path traversal (`..`) and slashes are stripped automatically.
  - Fallback when unset (dev only): `/ops-portal-aliman-8x4k`.
- **Direct discovery is blocked**: Requests to `/admin`, `/admin.html`, `/admin/*`, `/preview`, `/preview.html`, `/social-media/*`, `/src/*`, `/node_modules/*`, dotfiles, config files, and `.md` docs return **`404 Not Found`**.
- **No public links or hints**: `assets/admin-overlay.js` and `preview.html` have been **deleted** (and all script references removed from `index.html` and `projects.html`) so no admin hint or dev mockup is exposed publicly.
- **Keep the slug private**: Never commit your production `ADMIN_ROUTE_SLUG` value to Git; set it in your hosting provider's Secrets / Environment Variables panel. Also keep the GitHub repository set to **Private**.

### Layer 2: Firebase Google Sign-In + Firestore Rules (2-Account Allowlist)
- Even if someone discovers the secret URL, **zero client data loads** until the visitor signs in with **Firebase Google Sign-In (`signInWithPopup`)**.
- Both the client gate (`src/firebase.ts`) and **server-enforced Firestore Security Rules (`firestore.rules`)** require:
  1. A verified Google email (`request.auth.token.email_verified == true`).
  2. One of the two authorized business emails:
     - **Owner**: `adrianaliman86@gmail.com`
     - **Social Media Manager**: `nuevahezekiah00@gmail.com`
- Any other Google account is immediately signed out and rejected by Firestore rules.

### Optional Cloudflare Layer (Production Custom Domain)
- When deployed on `amalimansiphoning.com` behind Cloudflare, your short admin URL becomes `https://amalimansiphoning.com/<ADMIN_ROUTE_SLUG>`.
- You can optionally add **Cloudflare Access** in front of that route (or isolate it on a private subdomain like `ops.amalimansiphoning.com`) for a third edge-level gate.
- **Important for Custom Domains**: When moving to `amalimansiphoning.com`, add your custom domain under **Firebase Console → Authentication → Settings → Authorized domains** so Google Sign-In popups work on the live domain.

---

## 2. Database Migration: Google Sheets / `localStorage` → Firebase Firestore

Client records, bookings, paperwork history, past work, and site settings have been migrated from Google Sheets (`APPS_SCRIPT_URL`) and browser `localStorage` to **Firebase Firestore** (configured via `firebase-applet-config.json` and modeled in `firebase-blueprint.json`).

### Collections & Access Model (`firestore.rules`)
- **`bookings/{bookingId}`**
  - **Public visitors (`index.html`)**: **Write-only `create`** with strict field/size validation and forced `status: "Pending"` + server timestamps (`request.time`). Visitors can **never** read, list, update, or delete bookings (protecting customer phone numbers, emails, and addresses under RA 10173).
  - **Authorized Admins (2 emails)**: Full live `read`, `list`, `update` (`Pending → Dispatched → Completed`), manual phone-booking creation, and `delete`.
- **`paperwork/{paperworkId}`**
  - **Admin-only**: Stores saved Quotations, Accomplishment Reports, Acknowledgement Receipts, and Certificates with reference numbers (`QTN-2026-001`, etc.), statuses (`Draft`, `Sent`, `Approved`, `Paid`), line items (bounded `<= 25`), and full field snapshots.
- **`pastWork/{workId}`**
  - **Admin-only write**; published entries readable for portfolio management.
- **`siteSettings/{settingId}`**
  - **Admin-only write** (`siteSettings/public` stores live homepage availability badge, hotline display, and service rate notes).
- **`admins/{adminUid}`**
  - Admin-only registry; self-escalation is blocked.

> **Security Note**: Review `firestore.rules` before sharing or scaling broadly, and always re-lint (`npm run lint`) and redeploy rules after any schema changes.

---

## 3. Billing & Paperwork Upgrades (Zero API Key Required)

All four formal printable/PDF documents (**Quotation**, **Accomplishment Report**, **Acknowledgement Receipt**, and **Certificate of Siphoning**) are preserved and enhanced with:

- **Smart Paste-to-Autofill (`src/paperwork-parser.ts`)**:
  - Paste raw client details (labeled lines like `Company:`, `Attention:`, `Mobile:`, `Location:`, `Service:`, `Volume:`, `Amount:`, tab-separated spreadsheet rows, or Messenger/Viber/SMS messages) into the **Smart Paste & Drag-and-Drop** box.
  - Runs **100% locally in the browser with no AI API key required** and auto-fills all 4 document templates simultaneously, with a **1-click Undo** and **Try Sample** button.
- **Drag-and-Drop from Live Bookings**:
  - Every booking card in the **Bookings** tab and the **Recent Bookings Tray** inside Billing & Paperwork is draggable directly onto the paperwork drop zone (or clickable via **Load into Paperwork**) to populate client and job fields with zero re-typing.
- **Saved Paperwork Archive**:
  - Save drafts/finalized paperwork snapshots to Firestore (`Save to Archive`), search by client or reference number, filter/cycle status (`Draft → Sent → Approved → Paid`), reload into the editor anytime, and export to PDF or Print.

---

## 4. Compliance Wording Updates

All references to **"DENR accredited" / "DENR accreditation"** have been reworded to accurate **compliant waste hauling** and **environmental compliance documentation** language across:
- `index.html` (meta description, JSON-LD schema, hero hand-note, service card, booking dropdown, footer)
- `projects.html` (industrial tanker card, checklist, footer)
- `privacy.html` (compliance note, business header, footer)
- `admin.html` (Certificate of Siphoning body/purpose defaults and commercial rate default)
- `metadata.json`

---

## 5. Production Hardening, Mobile Reliability, Backups & Legal Polish (Latest Update)

The following improvements were applied after a full security, mobile UX, and compliance audit:

### Security & Deployment Hygiene
- **Removed unused/dev files**: Deleted `preview.html` and `assets/admin-overlay.js`; removed the dead legacy `APPS_SCRIPT_URL` constant from `index.html`.
- **Server hardening (`server.js`)**: Disabled `X-Powered-By`, added baseline response headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`), and blocked `/preview`, `/preview.html`, `/bun.lock`, and `/social-media/*` with `404`.
- **Cloudflare `_headers` CSP fix**: Replaced legacy `script.google.com` directives with Firebase Firestore & Google Sign-In domains (`*.googleapis.com`, `*.firebaseio.com`, `*.firebaseapp.com`, `identitytoolkit.googleapis.com`, `securetoken.googleapis.com`, `accounts.google.com`, `apis.google.com`) and removed the `/admin*` route hint.
- **Generic auth errors (`src/admin-app.ts`, `admin.html`)**: Unauthorized admin sign-ins now show a generic *"Access denied. This account is not authorized."* message without echoing account details or allowlist count.

### Booking Funnel & Mobile UX (`index.html`, `src/public-bookings.ts`)
- **Philippine Timezone (`Asia/Manila`, UTC+8)**: Replaced UTC `toISOString().slice(0, 10)` date fallbacks with `Asia/Manila` formatting across the public calendar, `src/public-bookings.ts`, and `src/admin-app.ts` so overnight bookings (12:00 AM – 8:00 AM PH time) never record yesterday's date.
- **Inline validation (zero `window.alert()`)**: Invalid name/mobile/email now displays an inline `#bookingFormError` banner (safe inside Facebook Messenger / Viber in-app webviews and iframes).
- **Auto-saved booking draft (`sessionStorage`)**: Form progress is automatically saved under `amaliman_booking_draft_v1` so accidental Back presses or app switching won't wipe customer inputs, and is cleared automatically on successful submit.
- **Weak-signal retry & email normalization**: Failed Firestore submissions display a **Retry Saving Online** button (`#retryBookingSaveBtn`) alongside the WhatsApp/Call fallbacks; customer emails are normalized to lowercase before saving.
- **Overflow & accessibility polish**: Added `break-words` to confirmation ticket fields, scrollable `max-h` dropdown panels for mobile landscape mode, `aria-haspopup`/`aria-expanded`/`aria-controls` on custom pickers, `:focus-visible` focus rings, `Escape` closing for all dropdowns/drawers/modals, and `loading="lazy"` on portfolio photos in `projects.html`.

### Admin Backups & Safer Photo Uploads (`admin.html`, `src/admin-app.ts`)
- **1-Click Data Backups**: Added **Export CSV** in the Bookings tab (`#exportBookingsCsvBtn`) and **Export CSV** / **Backup JSON** in the Saved Paperwork Archive (`#exportArchiveCsvBtn`, `#exportArchiveJsonBtn`). CSV cells are neutralized against spreadsheet formula injection (`=`, `+`, `-`, `@`).
- **Before/After Photo Validation & Auto-Compression**: Restricted uploads to JPG, PNG, WebP, or GIF (max 15 MB raw, up to 8 photos per section), added automatic client-side `<canvas>` resizing/JPEG compression (max 1400px, quality 0.82) to prevent mobile freezes and heavy PDF exports, and added clear user guidance when an iPhone `.heic` photo is selected. Signature uploads are validated to images under 5 MB.

### Privacy & Copy Accuracy (`privacy.html`, `index.html`, `projects.html`)
- **`privacy.html`**: Updated effective date to December 2026 and added a **Third-Party Services We Use** section explicitly naming **Google Firebase (Cloud Firestore & Authentication)**, **WhatsApp (Meta)**, and **Google Fonts / static asset CDNs**, plus documented temporary `sessionStorage` draft usage.
- **Tightened claims**: Updated `index.html` compliance card to *"Follows local environmental and compliant disposal procedures"* and `projects.html` checklist to *"Service completion & hauling documentation provided"*.

---

## 6. Build, Run & Environment Setup

### Required Environment Variables (`.env.example`)
- `ADMIN_ROUTE_SLUG` — Secret URL path for the hidden admin portal (set in your deployment Secrets/Env panel).
- `PORT` — Server port (defaults to `3000`).

### Scripts (`package.json`)
- `npm install` — Install dependencies (`express`, `firebase`, `esbuild`, `eslint`, `@firebase/eslint-plugin-security-rules`, etc.).
- `npm run build` — Bundles `src/public-bookings.ts` and `src/admin-app.ts` into `assets/dist/` using `esbuild` and verifies `server.js`.
- `npm run lint` — Runs TypeScript checks (`tsc --noEmit`), Firebase Security Rules linting (`eslint firestore.rules`), and `server.js` syntax check.
- `npm run dev` / `npm start` — Starts the Express server (`node server.js`) on `0.0.0.0:3000`.
