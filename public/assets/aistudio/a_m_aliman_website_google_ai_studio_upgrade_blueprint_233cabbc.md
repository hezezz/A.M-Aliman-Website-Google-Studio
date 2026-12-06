# A.M. Aliman Siphoning Services — Google AI Studio Architecture & Upgrade Blueprint

**Target Repository:** `https://github.com/hezezz/A.M-Aliman-Website-Google-Studio.git`

**Live Domain:** `amalimansiphoning.com`

**Environment:** Google AI Studio (Vite + TypeScript + Tailwind CSS + Firebase + Cloudflare Static Assets)

## 1. Execution Instructions for Google AI Studio

When executing tasks from this blueprint:

1. **Preserve Existing Core Infrastructure:** Do **not** alter `firebase-applet-config.json`, existing Firestore collection names (`bookings`, `paperwork`, `pastWork`), or the `ADMIN_ROUTE_SLUG` environment variable behavior unless explicitly instructed.

2. **Respect Client Scope Boundaries:** Do **not** add public-facing price calculators, fixed pricing tables, or unrequested SEO landing page rewrites. Focus strictly on the approved client-facing homepage flow, system reliability, admin/paperwork efficiency, media handling, security, and deployment hygiene.

3. **Incremental Execution:** Implement one phase at a time, ensuring TypeScript (`ES2022`) compiles cleanly and Vite builds (`./dist`) without errors before moving to the next phase.

## 2. Current System Snapshot & Guardrails

### Tech Stack

* **Frontend:** TypeScript, Vite, Tailwind CSS (`tsconfig.json` configured with `ES2022` and `react-jsx`).

* **Database & Auth:** Firebase Firestore (`onSnapshot` real-time listeners, capped at 50 documents per query), Firebase Auth, and Firestore Security Rules.

* **Document Export:** Client-side PDF generation via `html2pdf.js` (`html2canvas` + `jsPDF`).

* **Hosting:** Cloudflare Workers/Pages static assets (`wrangler.jsonc` pointing to `./dist`).

### Active Firestore Collections

* `bookings`: Live customer service requests (Ticket ID, property type, service type, urgency, schedule, status).

* `paperwork`: Saved administrative documents (Quotations, Accomplishment Reports, Acknowledgement Receipts, Certificates of Siphoning).

* `pastWork`: Field documentation and completed project gallery records.

## 3. Approved Upgrade Plan

### Phase 1: Media & Storage Optimization (High Priority)

* **Problem:** Before/After photos and custom client/authorized signatures are currently stored as raw `data:image/` Base64 strings in memory, `localStorage`, and Firestore documents. This risks hitting Firestore's **1 MB document size limit**, causes UI lag, and slows down PDF rendering.

* **Required Changes:**

  * Integrate **Firebase Storage** for all uploaded field photos (`Before` / `After` grids) and signature captures.

  * Add an automatic **client-side image compression utility** (resizing to max `1200px` width at `0.75` JPEG quality) before uploading to Firebase Storage.

  * Store only lightweight HTTPS download URLs inside Firestore (`paperwork` and `pastWork` collections) instead of Base64 payloads, while maintaining backward compatibility for legacy Base64 records.

### Phase 2: Admin & 4-in-1 Paperwork Engine Refactor

* **Problem:** The 4-in-1 Document Builder (Quotation, Accomplishment Report, Acknowledgement Receipt, Certificate of Siphoning) currently relies on imperative `document.querySelectorAll` and raw `innerHTML` string concatenation, making state synchronization fragile and causing `html2pdf.js` to clip tables or photo grids across A4 page boundaries.

* **Required Changes:**

  * Refactor the document builder into clean, typed TypeScript/React modules with centralized form state so switching document types or editing line items never drops user input.

  * Preserve and harden all existing business logic:

    * **Quotation:** Dynamic line items, unit pricing, and accurate 12% VAT / Non-VAT toggle calculations.

    * **Accomplishment Report:** Siphoning, Manual Cleaning, and Declogging scope checklists, completion percentage tracker, and structured 2-column Before/After photo grids.

    * **Acknowledgement Receipt:** Automatic Philippine Peso (`PHP`) numeric-to-words conversion and payment method indicators.

    * **Certificate of Siphoning:** Official service certification layout with signatory blocks.

  * Enforce strict **A4 Print & PDF CSS rules** (`@media print`, `break-inside: avoid`, fixed header/footer margins) so generated PDFs never split signature blocks, totals, or Before/After photos mid-page.

  * Add **Auto-Draft Recovery** (`localStorage` autosave with a "Restore Unsaved Draft" prompt) so admins never lose in-progress paperwork on accidental refresh.

### Phase 3: Booking-to-Paperwork Workflow & Security Hardening

* **Problem:** Admins currently re-type customer details from incoming `bookings` tickets when creating Quotations or Certificates, and route security depends heavily on keeping `ADMIN_ROUTE_SLUG` private.

* **Required Changes:**

  * **One-Click "Generate Paperwork from Booking":** Add an action button on each live booking ticket in the Admin Queue that pre-fills customer name, address, contact details, property type, and requested service directly into a new Quotation, Accomplishment Report, Receipt, or Certificate.

  * **Status Workflow & Audit Trail:** Add clear status transitions on bookings (`Pending` $\rightarrow$ `Dispatched` $\rightarrow$ `Completed` $\rightarrow$ `Cancelled`) with timestamps and optional internal admin notes.

  * **Auth & Firestore Rule Enforcement:** Ensure all admin views require verified Firebase Authentication (not just the secret URL slug) and tighten Firestore security rules so unauthenticated users can only `create` new bookings, while `read`/`update`/`delete` on `bookings`, `paperwork`, and `pastWork` require authenticated admin privileges.

### Phase 4: Client-Facing Frontend Redesign (High-Conversion Layout)

* **Goal:** Optimize the public client view following the approved high-conversion local service landing page flow, with **no pricing section**.

* **Compliance & Visual Wording Rule:** Use **"Proper & Compliant Disposal"** instead of "DENR-Accredited" across public marketing copy and badges.

* **Required Page Flow (Top to Bottom):**

  1. **Hero Section:**

     * **Left:** Bold Hero Title, short sub-headline, and primary CTA button (*Book Now* / *Call 24/7*).

     * **Right (Hero Visual):** Use the finalized high-resolution A.M. Aliman Hero Banner collage (featuring satisfied homeowners, uniform white hard-hat field crew, 24/7 night dispatch, and "Proper & Compliant Disposal" badge — no phone number, URL, or duplicate logo).

       * **Target Asset Path:** `public/assets/hero-banner.jpg` (served at `/assets/hero-banner.jpg`)

       * **Implementation Note:** Render with responsive `w-full h-auto object-cover rounded-2xl shadow-lg` styling and descriptive `alt="A.M. Aliman Siphoning Septic Tank - 24/7 Emergency Dispatch and Proper & Compliant Disposal"` text.

       ![A.M. Aliman Hero Banner](./public/assets/hero-banner.jpg)

  2. **3 Key Benefits:**

     * Three scannable highlights directly beneath the hero (e.g., *24/7 Fast Dispatch*, *Proper & Compliant Disposal*, *Clean & Odorless Job*).

  3. **Problems** $\rightarrow$ **Solutions:**

     * Side-by-side or connected breakdown pairing urgent customer pain points (overflowing septic tank, clogged lines, foul odor, disposal compliance issues) with A.M. Aliman's direct solutions.

  4. **Easy 3 Steps:**

     * Clean horizontal 3-step visual (`1. Call / Book` $\rightarrow$ `2. Check` $\rightarrow$ `3. Service`) with a CTA button directly underneath.

  5. **Past Work Showcase (Replaces Testimonials):**

     * Displays **3 random photos** pulled from the `pastWork` gallery (live Firestore `pastWork` collection with fallback to bundled field photos).

     * **Auto-rotates every 3 minutes** (`180,000 ms`) to a new random set of 3 photos with a smooth fade transition.

     * Includes a **subtle arrow control** so visitors can manually cycle to the next 3 random photos at any time without cluttering the layout.

     * Includes a **"View All Past Work"** button directly below that relocates clients to the full Past Work gallery section/page.

  6. **Comparison (A.M. Aliman vs. Brand X):**

     * Side-by-side checklist comparing A.M. Aliman (green checkmarks for 24/7 response, proper & compliant disposal, transparent quotes, clean finish) against generic competitors (**Brand X**), followed by a CTA button.

  7. **Book Now Section (No Pricing Section):**

     * Remove any pricing tables or estimators.

     * Display quick trust bullets beside an **ultra-simple 4-field booking form** (*Name*, *Phone #*, *Service*, *Location* + *Submit*), paired with a prominent **24/7 Call hotline** option and a small 3-step reminder (*1. Call/Book*, *2. Check*, *3. Service*).

### Phase 5: Repository Hygiene & Deployment Standardization

* **Problem:** Non-application marketing files (`social-media/`), AI Studio reference screenshots (`public/assets/aistudio/`), and duplicate assets bloat the repository (`~10.4 MB`), and deployment configs mix Cloudflare and Vercel references.

* **Required Changes:**

  * Standardize production deployment around Cloudflare static asset hosting (`wrangler.jsonc` serving `./dist`) with proper SPA fallback routing so direct visits to `/${ADMIN_ROUTE_SLUG}` resolve cleanly without `404` errors.

  * Move non-runtime marketing templates and reference screenshots out of `public/` so Vite only bundles production web assets.

  * Add error boundaries and offline/reconnection banners for Firestore `onSnapshot` listeners so dispatchers know immediately if internet connectivity drops in the field.

## 4. Changelog & Future Additions Log

*(Keep this section updated whenever new features, bug fixes, or improvements are approved.)*

* **\[Initial Plan\]:** Removed public price estimator/SEO phase per client preference; focused blueprint on Firebase Storage media migration, 4-in-1 paperwork engine refactor, A4 PDF layout fixes, Booking-to-Paperwork auto-fill, Auth hardening, and Cloudflare deployment cleanup.

* **\[Frontend Redesign Update\]:** Added Phase 4 based on the approved marketing wireframe—removed pricing section, replaced testimonials with a 3-photo auto-rotating `pastWork` showcase (every 3 minutes) with a subtle manual arrow and "View All Past Work" button, and set up the 4-field Book Now + 24/7 Call section.

* **\[Hero Banner & Compliance Update\]:** Added the finalized Hero Banner asset reference (`public/assets/hero-banner.jpg`) to Phase 4 and standardized public compliance wording to **"Proper & Compliant Disposal"**.