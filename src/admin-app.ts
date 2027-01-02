import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  getAdminRole,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  cleanSingleFieldPaste,
  normalizeIsoDate,
  parseClientText,
  parsePesoAmount,
  type ParsedClientDetails,
  type ParsedLineItem,
} from './paperwork-parser';

interface BookingRecord {
  id: string;
  ticketId: string;
  name: string;
  phone: string;
  email: string;
  propertyType: string;
  service: string;
  address: string;
  urgency: string;
  date: string;
  time: string;
  status: 'Pending' | 'Dispatched' | 'Completed' | 'Cancelled';
  notes: string;
  dispatchedAt?: string;
  completedAt?: string;
  cancelledAt?: string;
  statusUpdatedBy?: string;
}

interface PastWorkRecord {
  id: string;
  title: string;
  location: string;
  category: string;
  date: string;
  summary: string;
  published: boolean;
}

interface PaperworkRecord {
  id: string;
  docType: 'quotation' | 'accomplishment' | 'billing' | 'receipt' | 'certificate';
  refNumber: string;
  status: 'Draft' | 'Sent' | 'Approved' | 'Paid';
  company: string;
  attention: string;
  phone: string;
  email: string;
  location: string;
  service: string;
  docDate: string;
  totalAmount: number;
  bookingId: string;
  fields: Record<string, string | boolean | number>;
  lineItems: ParsedLineItem[];
  createdByUid: string;
  createdByEmail: string;
}

interface SiteSettings {
  badge: string;
  hotline: string;
  resRate: string;
  comRate: string;
  quoteSeq: number;
  billingSeq: number;
}

interface PaperworkSnapshot {
  values: Record<string, string>;
  checks: Record<string, boolean>;
  quoteRows: ParsedLineItem[];
  paperOverrides?: Record<string, string>;
}

declare global {
  interface Window {
    lucide?: { createIcons: () => void };
    gsap?: {
      from: (target: unknown, vars: Record<string, unknown>) => void;
      fromTo: (target: unknown, fromVars: Record<string, unknown>, toVars: Record<string, unknown>) => void;
    };
    html2pdf?: () => {
      set: (opts: Record<string, unknown>) => {
        from: (el: HTMLElement) => {
          outputPdf: (type: string) => Promise<Blob>;
        };
      };
    };
  }
}

const DEFAULT_SETTINGS: SiteSettings = {
  badge: 'Open 24/7 in NCR & CALABARZON',
  hotline: '0949-977-7000',
  resRate: 'Starts at ₱3,500 (free inspection)',
  comRate: 'Starts at ₱2,500 • With compliance documentation',
  quoteSeq: 1,
  billingSeq: 1,
};

const SIG_STORAGE_KEY = 'amaliman_admin_owner_sig_v1';
const PAPERWORK_DRAFT_KEY = 'amaliman_paperwork_draft_v1';
const BLANK_IMG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const DEFAULT_OWNER_SIG = 'assets/owner-signature.png';

const SAMPLE_PASTE_TEXT = `Company: Metro Pacific Cold Storage Corp.
Attention: Engr. Marco Villanueva
Mobile: 0917-554-8821
Email: m.villanueva@mpcoldstorage.ph
Location: Lot 8 Block 3 Phase 2 Laguna Technopark, Biñan, Laguna
Service: Septic Tank Siphoning & Grease Trap Cleaning
Volume: 6 cubic meters
Amount: ₱18,500
Date: 2026-12-06
Payment Method: Bank Transfer`;

const SHARED_AND_DOC_INPUT_IDS = [
  'bwDate',
  'bwRefNumber',
  'bwAttention',
  'bwCompany',
  'bwLocation',
  'bwProject',
  'bwVatMode',
  'bwQuoteDiscount',
  'bwQuoteValidDays',
  'bwQuoteWarranty',
  'bwQuotePayTerms',
  'bwAccAStatus',
  'bwAccATitle',
  'bwAccALines',
  'bwAccBStatus',
  'bwAccBTitle',
  'bwAccBLines',
  'bwAccCStatus',
  'bwAccCArea',
  'bwAccCLines',
  'bwAccMaterials',
  'bwAccSafety',
  'bwAccPhotoLabel',
  'bwRecRep',
  'bwRecAmount',
  'bwRecQuoted',
  'bwRecWords',
  'bwRecMethod',
  'bwRecRef',
  'bwRecOther',
  'bwRecFor',
  'bwRecQtnRef',
  'bwCertTitle',
  'bwCertDate',
  'bwCertQty',
  'bwCertService',
  'bwCertBody',
  'bwCertPurpose',
] as const;

const DOC_CHECKBOX_IDS = [
  'bwAccAOn',
  'bwAccBOn',
  'bwAccCOn',
  'bwShowSig',
  'bwShowClientSig',
  'bwQuoteWarrantyOn',
  'bwQuoteTermsOn',
  'bwIncludeHazWaste',
] as const;

function esc(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clamp(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function el<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function inputVal(id: string): string {
  const node = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
  return node ? node.value : '';
}

function setInputVal(id: string, value: string): void {
  const node = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
  if (node) node.value = value;
}

function checkVal(id: string): boolean {
  const node = document.getElementById(id) as HTMLInputElement | null;
  return Boolean(node && node.checked);
}

function setCheckVal(id: string, checked: boolean): void {
  const node = document.getElementById(id) as HTMLInputElement | null;
  if (node) node.checked = checked;
}

function phpFmt(n: number | string): string {
  return '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDateDisplay(iso: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
  const p = iso.split('-');
  return `${p[1]}/${p[2]}/${p[0]}`;
}

function numberToPesosWords(num: number | string): string {
  const n = Number(num);
  if (!Number.isFinite(n) || n < 0) return '';
  const ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  function under1000(v: number): string {
    let s = '';
    if (v >= 100) {
      s += ones[Math.floor(v / 100)] + ' Hundred';
      v %= 100;
      if (v) s += ' ';
    }
    if (v >= 20) {
      s += tens[Math.floor(v / 10)];
      v %= 10;
      if (v) s += '-' + ones[v];
    } else if (v > 0) {
      s += ones[v];
    }
    return s;
  }
  let whole = Math.floor(n);
  let cents = Math.round((n - whole) * 100);
  if (cents === 100) {
    whole += 1;
    cents = 0;
  }
  if (whole === 0 && cents === 0) return 'Zero Pesos Only';
  const scales = ['', 'Thousand', 'Million', 'Billion'];
  const parts: string[] = [];
  let idx = 0;
  let w = whole;
  while (w > 0 && idx < scales.length) {
    const chunk = w % 1000;
    if (chunk) parts.unshift(under1000(chunk) + (scales[idx] ? ' ' + scales[idx] : ''));
    w = Math.floor(w / 1000);
    idx++;
  }
  let out = parts.length ? parts.join(' ') + (whole === 1 ? ' Peso' : ' Pesos') : '';
  if (cents > 0) out += (out ? ' and ' : '') + under1000(cents) + (cents === 1 ? ' Centavo' : ' Centavos');
  return out + ' Only';
}

function linesToBullets(text: string): string[] {
  return String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

function getManilaTodayIso(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `${prefix}-${Date.now().toString().slice(-6)}-${rand}`;
}

function csvCell(value: unknown): string {
  let str = String(value ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const MAX_PHOTOS_PER_SECTION = 8;

function isHeicFile(file: File): boolean {
  const name = file.name.toLowerCase();
  const type = (file.type || '').toLowerCase();
  return type.includes('heic') || type.includes('heif') || name.endsWith('.heic') || name.endsWith('.heif');
}

function compressImageFile(file: File, maxDim = 1200, quality = 0.75): Promise<string> {
  return new Promise((resolve, reject) => {
    if (isHeicFile(file)) {
      reject(new Error('HEIC_UNSUPPORTED'));
      return;
    }
    if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
      reject(new Error('INVALID_TYPE'));
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      reject(new Error('TOO_LARGE'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('READ_FAILED'));
    reader.onload = (ev) => {
      const dataUrl = typeof ev.target?.result === 'string' ? ev.target.result : '';
      if (!dataUrl) {
        reject(new Error('READ_FAILED'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('DECODE_FAILED'));
      img.onload = () => {
        try {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxDim || h > maxDim) {
            if (w >= h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, w);
          canvas.height = Math.max(1, h);
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(dataUrl);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch {
          resolve(dataUrl);
        }
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

// --- Application State ---
let currentUser: User | null = null;
let currentRole: 'Owner' | 'Social Media Manager' | null = null;
let bookingsList: BookingRecord[] = [];
let pastWorkList: PastWorkRecord[] = [];
let paperworkList: PaperworkRecord[] = [];
let siteSettings: SiteSettings = { ...DEFAULT_SETTINGS };

let activeFilter = 'all';
let bookingSearch = '';
let archiveFilter = 'all';
let archiveSearch = '';
let activeDoc: 'quotation' | 'accomplishment' | 'receipt' | 'certificate' = 'quotation';
let activeBookingId = '';
let activeClientPhone = '';
let activeClientEmail = '';
let editingPaperworkId = '';
let recWordsManual = false;
let lastUndoSnapshot: PaperworkSnapshot | null = null;
let pendingDeleteBookingId = '';
let pendingDeletePaperworkId = '';
let editingNoteBookingId = '';
let draftSaveTimer: number | undefined;
let draftHydratedThisSession = false;
let draggingQuoteIdx = -1;
let mobilePaperMode: 'edit' | 'preview' = 'edit';
let fitZoomEnabled = true;
const defaultPaperTexts: Record<string, string> = {};
let paperTextOverrides: Record<string, string> = {};

const beforePhotos: string[] = [];
const afterPhotos: string[] = [];
let quoteRows: ParsedLineItem[] = [
  { desc: '', loc: '', qty: '', unit: 'lot', unitDesc: '', amount: '' },
];

function applyFreshTodayDates(force = false): void {
  const today = getManilaTodayIso();
  const bwDateEl = el<HTMLInputElement>('bwDate');
  const bwCertDateEl = el<HTMLInputElement>('bwCertDate');
  const mbDateEl = el<HTMLInputElement>('mbDate');
  if (bwDateEl && (force || !bwDateEl.value)) bwDateEl.value = today;
  if (bwCertDateEl && (force || !bwCertDateEl.value)) bwCertDateEl.value = today;
  if (mbDateEl && (force || !mbDateEl.value)) mbDateEl.value = today;
}

function updateMobilePaperMode(mode: 'edit' | 'preview'): void {
  mobilePaperMode = mode;
  const formCol = el('paperworkFormColumn');
  const prevCol = el('paperworkPreviewColumn');
  const pasteCard = el('smartPasteDropZone');
  const editBtn = el('mobileModeEditBtn');
  const prevBtn = el('mobileModePreviewBtn');
  const barBtn = el('mobileBarToggleBtn');
  const isDesktop = window.innerWidth >= 1024;

  if (isDesktop) {
    formCol?.classList.remove('hidden');
    prevCol?.classList.remove('hidden');
    pasteCard?.classList.remove('hidden');
  } else {
    formCol?.classList.toggle('hidden', mode !== 'edit');
    prevCol?.classList.toggle('hidden', mode !== 'preview');
    pasteCard?.classList.toggle('hidden', mode === 'preview');
  }

  if (editBtn) {
    editBtn.setAttribute('aria-selected', mode === 'edit' ? 'true' : 'false');
    editBtn.className =
      mode === 'edit'
        ? 'py-2 rounded-full text-xs font-bold bg-white text-brand-800 shadow-sm cursor-pointer'
        : 'py-2 rounded-full text-xs font-bold text-slate-600 cursor-pointer';
  }
  if (prevBtn) {
    prevBtn.setAttribute('aria-selected', mode === 'preview' ? 'true' : 'false');
    prevBtn.className =
      mode === 'preview'
        ? 'py-2 rounded-full text-xs font-bold bg-white text-brand-800 shadow-sm cursor-pointer'
        : 'py-2 rounded-full text-xs font-bold text-slate-600 cursor-pointer';
  }
  if (barBtn) {
    barBtn.textContent = mode === 'edit' ? 'Preview' : 'Edit Form';
  }

  if (mode === 'preview') {
    window.requestAnimationFrame(updatePaperworkScale);
  }
}

function updatePaperworkScale(): void {
  const wrap = el('paperworkScaleWrap');
  const box = el('paperworkScaleBox');
  const sheet = el('paperworkSheet');
  const zoomBtn = el('toggleFitZoomBtn');
  if (!wrap || !box || !sheet) return;

  const isNarrow = window.innerWidth < 720;
  const shouldFit = isNarrow && fitZoomEnabled && !sheet.classList.contains('pdf-export-mode');

  if (zoomBtn) {
    zoomBtn.setAttribute('aria-pressed', fitZoomEnabled ? 'true' : 'false');
    zoomBtn.textContent = fitZoomEnabled ? 'Fit: ON' : '100%';
    zoomBtn.className = fitZoomEnabled
      ? 'sm:hidden px-2.5 py-1.5 rounded-full border border-brand-800 bg-brand-800 text-white text-[11px] font-semibold cursor-pointer'
      : 'sm:hidden px-2.5 py-1.5 rounded-full border border-sky-300 bg-white text-brand-800 text-[11px] font-semibold cursor-pointer';
  }

  if (!shouldFit) {
    sheet.style.transform = '';
    sheet.style.width = '';
    box.style.height = '';
    box.style.width = '';
    wrap.style.overflowX = 'auto';
    return;
  }

  const availW = wrap.clientWidth;
  if (availW <= 0) return;
  const targetW = 680;
  const scale = Math.min(1, availW / targetW);
  sheet.style.width = `${targetW}px`;
  sheet.style.transform = `scale(${scale})`;
  wrap.style.overflowX = 'hidden';
  // Measure unscaled scrollHeight and reserve scaled visual space cleanly
  const unscaledH = sheet.offsetHeight || sheet.scrollHeight;
  box.style.width = `${Math.round(targetW * scale)}px`;
  box.style.height = `${Math.round(unscaledH * scale)}px`;
}

const activeUnsubscribers: Unsubscribe[] = [];

function clearListeners(): void {
  while (activeUnsubscribers.length) {
    const unsub = activeUnsubscribers.pop();
    if (unsub) unsub();
  }
}

function animateSection(root: HTMLElement | null): void {
  if (!root || !window.gsap) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const targets = root.querySelectorAll('[data-anim]');
  if (targets.length) {
    window.gsap.from(targets, {
      y: 12,
      opacity: 0,
      duration: 0.3,
      ease: 'power2.out',
      stagger: 0.04,
      clearProps: 'transform,opacity',
    });
  }
}

function showGateError(message: string): void {
  const errEl = el('gateError');
  if (!errEl) return;
  if (!message) {
    errEl.textContent = '';
    errEl.classList.add('hidden');
  } else {
    errEl.textContent = message;
    errEl.classList.remove('hidden');
  }
}

function showAdminBanner(message: string, isError = false): void {
  const banner = el('adminFeedbackBanner');
  if (!banner) return;
  banner.textContent = message;
  banner.className = isError
    ? 'no-print px-4 py-2.5 rounded-2xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700'
    : 'no-print px-4 py-2.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800';
  banner.classList.remove('hidden');
  window.setTimeout(() => {
    banner.classList.add('hidden');
  }, 4200);
}

// --- Tab Navigation ---
function switchAdminTab(name: string): void {
  document.querySelectorAll<HTMLElement>('.admin-tab').forEach((t) => {
    const active = t.getAttribute('data-tab') === name;
    t.setAttribute('aria-selected', active ? 'true' : 'false');
    t.className = active
      ? 'admin-tab whitespace-nowrap px-1.5 sm:px-4 py-2 rounded-full text-[11px] sm:text-xs font-semibold bg-brand-800 text-white transition-colors cursor-pointer'
      : 'admin-tab whitespace-nowrap px-1.5 sm:px-4 py-2 rounded-full text-[11px] sm:text-xs font-semibold bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer';
  });
  document.querySelectorAll<HTMLElement>('.admin-panel').forEach((panel) => {
    panel.classList.add('hidden');
  });
  const targetPanel = el('panel-' + name);
  if (!targetPanel) return;
  targetPanel.classList.remove('hidden');
  el('mobilePaperBar')?.classList.toggle('hidden', name !== 'billing');
  if (name === 'billing') {
    updateMobilePaperMode(mobilePaperMode);
    syncPaperwork();
    renderPaperworkBookingsTray();
    renderPaperworkArchive();
    checkPaperworkDraftPrompt();
    window.requestAnimationFrame(updatePaperworkScale);
  }
  if (window.gsap && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    window.gsap.fromTo(targetPanel, { y: 8, opacity: 0 }, { y: 0, opacity: 1, duration: 0.22, ease: 'power2.out', clearProps: 'transform,opacity' });
  }
  if (window.lucide) window.lucide.createIcons();
}

// --- Paperwork Snapshot / Undo / Auto-Fill ---
function captureSnapshot(): PaperworkSnapshot {
  const values: Record<string, string> = {};
  for (const id of SHARED_AND_DOC_INPUT_IDS) {
    values[id] = inputVal(id);
  }
  const checks: Record<string, boolean> = {};
  for (const id of DOC_CHECKBOX_IDS) {
    checks[id] = checkVal(id);
  }
  return {
    values,
    checks,
    quoteRows: quoteRows.map((r) => ({ ...r })),
    paperOverrides: { ...paperTextOverrides },
  };
}

function restoreSnapshot(snap: PaperworkSnapshot): void {
  for (const id of SHARED_AND_DOC_INPUT_IDS) {
    if (id in snap.values) setInputVal(id, snap.values[id]);
  }
  for (const id of DOC_CHECKBOX_IDS) {
    if (id in snap.checks) setCheckVal(id, snap.checks[id]);
  }
  quoteRows = snap.quoteRows.length ? snap.quoteRows.map((r) => ({ ...r })) : [{ desc: '', loc: '', qty: '1', unit: 'lot', unitDesc: '-', amount: '0' }];
  paperTextOverrides = snap.paperOverrides && typeof snap.paperOverrides === 'object' ? { ...snap.paperOverrides } : {};
  applyPaperTextOverrides();
  recWordsManual = false;
  renderQuoteRowsEditor();
  syncPaperwork();
}

function flashAutofilledInputs(ids: string[]): void {
  ids.forEach((id) => {
    const node = el(id);
    if (!node) return;
    node.classList.add('ring-2', 'ring-emerald-500', 'bg-emerald-50/40');
    window.setTimeout(() => {
      node.classList.remove('ring-2', 'ring-emerald-500', 'bg-emerald-50/40');
    }, 1500);
  });
}

function applyParsedDetailsToPaperwork(parsed: ParsedClientDetails, sourceLabel?: string): void {
  lastUndoSnapshot = captureSnapshot();
  const touched: string[] = [];

  if (parsed.company) {
    setInputVal('bwCompany', parsed.company);
    touched.push('bwCompany');
  }
  if (parsed.attention) {
    setInputVal('bwAttention', parsed.attention);
    setInputVal('bwRecRep', parsed.attention);
    touched.push('bwAttention', 'bwRecRep');
  }
  if (parsed.location) {
    setInputVal('bwLocation', parsed.location);
    touched.push('bwLocation');
  }
  if (parsed.project || parsed.service) {
    const proj = parsed.project || parsed.service;
    setInputVal('bwProject', proj);
    setInputVal('bwRecFor', parsed.service || proj);
    setInputVal('bwCertService', (parsed.service || proj).toLowerCase());
    touched.push('bwProject', 'bwRecFor', 'bwCertService');
  }
  if (parsed.date) {
    setInputVal('bwDate', parsed.date);
    setInputVal('bwCertDate', parsed.date);
    touched.push('bwDate', 'bwCertDate');
  }
  if (parsed.certQty) {
    setInputVal('bwCertQty', parsed.certQty);
    touched.push('bwCertQty');
  }
  if (parsed.phone) {
    activeClientPhone = parsed.phone;
  }
  if (parsed.email) {
    activeClientEmail = parsed.email;
  }
  if (parsed.amount) {
    setInputVal('bwRecAmount', parsed.amount);
    setInputVal('bwRecQuoted', parsed.amount);
    recWordsManual = false;
    touched.push('bwRecAmount', 'bwRecQuoted');
  }
  if (parsed.paymentMethod) {
    setInputVal('bwRecMethod', parsed.paymentMethod);
    touched.push('bwRecMethod');
  }
  if (parsed.paymentRef) {
    setInputVal('bwRecRef', parsed.paymentRef);
    setInputVal('bwRecQtnRef', parsed.paymentRef);
    touched.push('bwRecRef');
  }

  if (parsed.lineItems.length > 0) {
    quoteRows = parsed.lineItems.map((item) => ({ ...item }));
    renderQuoteRowsEditor();
  } else if (parsed.service || parsed.location || parsed.amount) {
    if (!quoteRows.length) {
      quoteRows = [{ desc: '', loc: '', qty: '1', unit: 'lot', unitDesc: '-', amount: '0' }];
    }
    if (parsed.service) quoteRows[0].desc = parsed.service;
    if (parsed.location) quoteRows[0].loc = parsed.location.slice(0, 80);
    if (parsed.qty) quoteRows[0].qty = parsed.qty;
    if (parsed.unit) quoteRows[0].unit = parsed.unit;
    if (parsed.amount) quoteRows[0].amount = parsed.amount;
    renderQuoteRowsEditor();
  }

  syncPaperwork();
  flashAutofilledInputs(touched);

  const statusEl = el('smartPasteStatus');
  const undoBtn = el('undoAutofillBtn');
  if (undoBtn) undoBtn.classList.remove('hidden');
  if (statusEl) {
    if (parsed.filledFields.length > 0) {
      const prefix = sourceLabel ? `${sourceLabel} — ` : '';
      statusEl.textContent = `${prefix}Auto-filled ${parsed.filledFields.length} fields: ${parsed.filledFields.join(', ')}`;
      statusEl.className = 'text-xs font-semibold text-emerald-700';
      statusEl.classList.remove('hidden');
    } else {
      statusEl.textContent = 'No recognizable client details found. Try pasting labeled lines (e.g. Company:, Location:, Service:, Amount:).';
      statusEl.className = 'text-xs font-semibold text-amber-700';
      statusEl.classList.remove('hidden');
    }
  }
}

function hydratePaperworkFromBooking(booking: BookingRecord, shouldSwitchTab = true): void {
  activeBookingId = booking.id;
  activeClientPhone = booking.phone || '';
  activeClientEmail = booking.email || '';
  editingPaperworkId = '';

  const parsed: ParsedClientDetails = {
    company: booking.name,
    attention: booking.name,
    phone: booking.phone,
    email: booking.email,
    location: booking.address,
    project: booking.service,
    service: booking.service,
    date: /^\d{4}-\d{2}-\d{2}$/.test(booking.date) ? booking.date : getManilaTodayIso(),
    qty: '1',
    unit: 'lot',
    dimensions: '',
    amount: '',
    paymentMethod: '',
    paymentRef: `Ticket #${booking.ticketId}`,
    certQty: '',
    lineItems: [
      {
        desc: booking.service,
        loc: booking.address.slice(0, 80),
        qty: '1',
        unit: 'lot',
        unitDesc: booking.propertyType || '-',
        amount: quoteRows[0]?.amount || '5500',
      },
    ],
    filledFields: ['Company / Client', 'Attention', 'Location', 'Project / Service', 'Date', 'Ticket Ref'],
  };

  applyParsedDetailsToPaperwork(parsed, `Loaded Ticket #${booking.ticketId}`);
  if (shouldSwitchTab) {
    switchAdminTab('billing');
  }
}

// --- Bookings Tab ---
function renderBookings(): void {
  const pending = bookingsList.filter((b) => b.status === 'Pending').length;
  const dispatched = bookingsList.filter((b) => b.status === 'Dispatched').length;
  const completed = bookingsList.filter((b) => b.status === 'Completed').length;

  const statPending = el('statPending');
  const statDispatched = el('statDispatched');
  const statCompleted = el('statCompleted');
  const countLabel = el('bookingsCountLabel');

  if (statPending) statPending.textContent = String(pending);
  if (statDispatched) statDispatched.textContent = String(dispatched);
  if (statCompleted) statCompleted.textContent = String(completed);
  if (countLabel) countLabel.textContent = String(bookingsList.length);

  const bq = bookingSearch.trim().toLowerCase();
  const filtered = bookingsList.filter((b) => {
    if (activeFilter !== 'all' && b.status !== activeFilter) return false;
    if (!bq) return true;
    return (
      b.name.toLowerCase().includes(bq) ||
      b.phone.toLowerCase().includes(bq) ||
      b.ticketId.toLowerCase().includes(bq) ||
      b.address.toLowerCase().includes(bq) ||
      b.service.toLowerCase().includes(bq) ||
      b.notes.toLowerCase().includes(bq)
    );
  });
  const container = el('bookingsList');
  if (!container) return;

  if (!filtered.length) {
    container.innerHTML = '<p class="p-6 text-center text-xs text-slate-500">No bookings in this view yet. New customer bookings from the website appear here live.</p>';
    renderPaperworkBookingsTray();
    return;
  }

  container.innerHTML = filtered
    .map((b) => {
      const dotColor =
        b.status === 'Pending'
          ? 'bg-amber-500'
          : b.status === 'Dispatched'
            ? 'bg-emerald-600'
            : b.status === 'Completed'
              ? 'bg-slate-400'
              : 'bg-red-500';
      const nextBtn =
        b.status === 'Pending'
          ? `<button type="button" data-advance="${esc(b.id)}" class="px-3.5 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer">Dispatch Truck</button>`
          : b.status === 'Dispatched'
            ? `<button type="button" data-advance="${esc(b.id)}" class="px-3.5 py-1.5 rounded-full border border-slate-300 bg-white hover:bg-slate-50 text-brand-800 text-xs font-semibold cursor-pointer">Mark Done</button>`
            : '<span class="text-xs text-slate-400 font-medium px-2">Done</span>';

      const cancelBtn =
        b.status === 'Pending' || b.status === 'Dispatched'
          ? `<button type="button" data-cancel-booking="${esc(b.id)}" class="px-2.5 py-1.5 rounded-full border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold cursor-pointer">Cancel</button>`
          : '';

      const deleteBtn =
        pendingDeleteBookingId === b.id
          ? `<button type="button" data-confirm-del-booking="${esc(b.id)}" class="px-2.5 py-1.5 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer">Confirm Delete</button>`
          : `<button type="button" data-del-booking="${esc(b.id)}" class="px-2.5 py-1.5 rounded-full border border-slate-200 bg-white hover:bg-red-50 hover:text-red-600 text-slate-500 text-xs font-semibold cursor-pointer" title="Delete booking">Delete</button>`;

      const cleanDigits = b.phone.replace(/\D/g, '');
      const scheduleLabel = [b.date, b.time].filter(Boolean).join(' • ');
      const auditParts: string[] = [];
      if (b.dispatchedAt) auditParts.push(`Dispatched ${b.dispatchedAt}`);
      if (b.completedAt) auditParts.push(`Completed ${b.completedAt}`);
      if (b.cancelledAt) auditParts.push(`Cancelled ${b.cancelledAt}`);
      if (b.statusUpdatedBy) auditParts.push(`by ${b.statusUpdatedBy}`);
      const auditLine = auditParts.length
        ? `<p class="text-[11px] text-slate-400">${esc(auditParts.join(' • '))}</p>`
        : '';

      const noteSection =
        editingNoteBookingId === b.id
          ? `<div class="mt-2 flex flex-wrap items-center gap-1.5">` +
              `<input type="text" data-note-input="${esc(b.id)}" value="${esc(b.notes)}" maxlength="500" placeholder="Add internal crew or dispatch note..." class="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800">` +
              `<button type="button" data-save-note="${esc(b.id)}" class="px-3 py-1.5 rounded-full bg-brand-800 text-white text-[11px] font-semibold cursor-pointer">Save Note</button>` +
              `<button type="button" data-cancel-note="${esc(b.id)}" class="px-2.5 py-1.5 rounded-full border border-slate-200 bg-white text-slate-500 text-[11px] font-semibold cursor-pointer">Close</button>` +
            `</div>`
          : b.notes
            ? `<p class="text-[11px] text-brand-700 bg-sky-50/80 border border-sky-200/70 rounded-lg px-2.5 py-1 mt-1">Note: ${esc(b.notes)}</p>`
            : '';

      return (
        `<div draggable="true" data-drag-booking="${esc(b.id)}" class="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors cursor-grab active:cursor-grabbing">` +
          '<div class="space-y-1 min-w-0 flex-1">' +
            '<div class="flex flex-wrap items-center gap-2">' +
              `<span class="font-bold text-sm text-brand-800">${esc(b.name)}</span>` +
              `<span class="px-2 py-0.5 rounded-full bg-slate-100 text-[11px] font-semibold text-slate-600 tabular-nums">#${esc(b.ticketId)}</span>` +
              `<span class="inline-flex items-center gap-1.5 text-xs text-slate-600"><span class="w-2 h-2 rounded-full ${dotColor}"></span>${esc(b.status)}</span>` +
              (b.urgency ? `<span class="text-[11px] font-medium text-amber-700">${esc(b.urgency)}</span>` : '') +
            '</div>' +
            `<p class="text-xs text-slate-700">${esc(b.service)} • ${esc(b.address)}</p>` +
            `<p class="text-xs text-slate-500 tabular-nums">${esc(scheduleLabel)} • <a href="tel:${esc(cleanDigits)}" class="font-semibold text-brand-700 hover:underline">${esc(b.phone)}</a>` +
            (b.email ? ` • ${esc(b.email)}` : '') +
            '</p>' +
            auditLine +
            noteSection +
          '</div>' +
          '<div class="flex flex-wrap items-center gap-1.5 shrink-0">' +
            `<button type="button" data-paperwork="${esc(b.id)}" class="px-3 py-1.5 rounded-full border border-brand-600/30 bg-brand-50 hover:bg-brand-100 text-brand-800 text-xs font-semibold cursor-pointer">Load into Paperwork</button>` +
            `<button type="button" data-edit-note="${esc(b.id)}" class="px-2.5 py-1.5 rounded-full border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-xs font-semibold cursor-pointer">${b.notes ? 'Edit Note' : '+ Note'}</button>` +
            nextBtn +
            cancelBtn +
            deleteBtn +
          '</div>' +
        '</div>'
      );
    })
    .join('');

  container.querySelectorAll<HTMLElement>('[data-drag-booking]').forEach((row) => {
    row.addEventListener('dragstart', (ev) => {
      const id = row.getAttribute('data-drag-booking');
      const match = bookingsList.find((item) => item.id === id);
      if (match && ev.dataTransfer) {
        ev.dataTransfer.setData('application/x-amaliman-booking', JSON.stringify(match));
        ev.dataTransfer.effectAllowed = 'copy';
      }
    });
  });

  container.querySelectorAll<HTMLElement>('[data-paperwork]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-paperwork');
      const match = bookingsList.find((item) => item.id === id);
      if (match) hydratePaperworkFromBooking(match, true);
    });
  });

  const formatManilaTimestamp = (): string => {
    try {
      return new Intl.DateTimeFormat('en-PH', {
        timeZone: 'Asia/Manila',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date());
    } catch {
      return new Date().toISOString().slice(0, 16).replace('T', ' ');
    }
  };

  container.querySelectorAll<HTMLElement>('[data-advance]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-advance');
      const match = bookingsList.find((item) => item.id === id);
      if (!match) return;
      const nextStatus = match.status === 'Pending' ? 'Dispatched' : 'Completed';
      const path = `bookings/${match.id}`;
      const stamp = formatManilaTimestamp();
      const actor = clamp(currentUser?.email || '', 120);
      const updatePayload: Record<string, unknown> = {
        status: nextStatus,
        statusUpdatedBy: actor,
        updatedAt: serverTimestamp(),
      };
      if (nextStatus === 'Dispatched') updatePayload.dispatchedAt = stamp;
      if (nextStatus === 'Completed') updatePayload.completedAt = stamp;
      try {
        await updateDoc(doc(db, 'bookings', match.id), updatePayload);
        showAdminBanner(`Ticket #${match.ticketId} marked as ${nextStatus}.`);
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    });
  });

  container.querySelectorAll<HTMLElement>('[data-cancel-booking]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-cancel-booking');
      const match = bookingsList.find((item) => item.id === id);
      if (!match) return;
      const path = `bookings/${match.id}`;
      try {
        await updateDoc(doc(db, 'bookings', match.id), {
          status: 'Cancelled',
          cancelledAt: formatManilaTimestamp(),
          statusUpdatedBy: clamp(currentUser?.email || '', 120),
          updatedAt: serverTimestamp(),
        });
        showAdminBanner(`Ticket #${match.ticketId} marked as Cancelled.`);
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    });
  });

  container.querySelectorAll<HTMLElement>('[data-edit-note]').forEach((btn) => {
    btn.addEventListener('click', () => {
      editingNoteBookingId = btn.getAttribute('data-edit-note') || '';
      renderBookings();
      const inp = container.querySelector<HTMLInputElement>(`[data-note-input="${editingNoteBookingId}"]`);
      inp?.focus();
    });
  });

  container.querySelectorAll<HTMLElement>('[data-cancel-note]').forEach((btn) => {
    btn.addEventListener('click', () => {
      editingNoteBookingId = '';
      renderBookings();
    });
  });

  container.querySelectorAll<HTMLElement>('[data-save-note]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-save-note');
      if (!id) return;
      const inp = container.querySelector<HTMLInputElement>(`[data-note-input="${id}"]`);
      const nextNote = clamp(inp?.value || '', 500);
      const path = `bookings/${id}`;
      try {
        await updateDoc(doc(db, 'bookings', id), {
          notes: nextNote,
          statusUpdatedBy: clamp(currentUser?.email || '', 120),
          updatedAt: serverTimestamp(),
        });
        editingNoteBookingId = '';
        showAdminBanner('Internal booking note saved.');
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    });
  });

  container.querySelectorAll<HTMLElement>('[data-del-booking]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pendingDeleteBookingId = btn.getAttribute('data-del-booking') || '';
      renderBookings();
    });
  });

  container.querySelectorAll<HTMLElement>('[data-confirm-del-booking]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-confirm-del-booking');
      if (!id) return;
      pendingDeleteBookingId = '';
      const path = `bookings/${id}`;
      try {
        await deleteDoc(doc(db, 'bookings', id));
        showAdminBanner('Booking deleted from Firestore.');
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    });
  });

  renderPaperworkBookingsTray();
}

function renderPaperworkBookingsTray(): void {
  const tray = el('paperworkBookingsTray');
  if (!tray) return;
  if (!bookingsList.length) {
    tray.innerHTML = '<p class="text-[11px] text-slate-400">No Firestore bookings yet. Submit a booking on the website or add one in the Bookings tab.</p>';
    return;
  }
  tray.innerHTML = bookingsList
    .slice(0, 8)
    .map((b) => {
      return (
        `<button type="button" draggable="true" data-tray-booking="${esc(b.id)}" class="group inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:border-brand-600 hover:bg-brand-50/50 text-left text-xs transition-colors cursor-grab active:cursor-grabbing">` +
          `<span class="w-1.5 h-1.5 rounded-full ${b.status === 'Pending' ? 'bg-amber-500' : 'bg-emerald-600'} shrink-0"></span>` +
          `<span class="font-semibold text-brand-800 truncate max-w-[140px]">${esc(b.name)}</span>` +
          `<span class="text-[11px] text-slate-500 truncate max-w-[120px]">${esc(b.service)}</span>` +
        '</button>'
      );
    })
    .join('');

  tray.querySelectorAll<HTMLElement>('[data-tray-booking]').forEach((chip) => {
    chip.addEventListener('dragstart', (ev) => {
      const id = chip.getAttribute('data-tray-booking');
      const match = bookingsList.find((item) => item.id === id);
      if (match && ev.dataTransfer) {
        ev.dataTransfer.setData('application/x-amaliman-booking', JSON.stringify(match));
        ev.dataTransfer.effectAllowed = 'copy';
      }
    });
    chip.addEventListener('click', () => {
      const id = chip.getAttribute('data-tray-booking');
      const match = bookingsList.find((item) => item.id === id);
      if (match) hydratePaperworkFromBooking(match, false);
    });
  });
}

// --- Past Work Tab ---
function renderPastWork(): void {
  const countLabel = el('pastworkCountLabel');
  if (countLabel) countLabel.textContent = String(pastWorkList.length);
  const container = el('pastWorkList');
  if (!container) return;

  if (!pastWorkList.length) {
    container.innerHTML = '<p class="p-6 text-center text-xs text-slate-500">No field work entries saved in Firestore yet.</p>';
    return;
  }

  container.innerHTML = pastWorkList
    .map((item) => {
      const dot = item.published ? 'bg-emerald-600' : 'bg-slate-400';
      const statusText = item.published ? 'Visible' : 'Hidden';
      return (
        '<div class="p-4 flex items-center justify-between gap-3">' +
          '<div class="flex items-center gap-3 min-w-0">' +
            '<div class="w-11 h-11 rounded-xl bg-slate-100 flex items-center justify-center text-xs font-bold text-brand-800 shrink-0">AM</div>' +
            '<div class="min-w-0">' +
              `<p class="font-bold text-sm text-brand-800 truncate">${esc(item.title)}</p>` +
              `<p class="text-xs text-slate-500 truncate">${esc(item.category)} • ${esc(item.location)}</p>` +
            '</div>' +
          '</div>' +
          '<div class="flex items-center gap-2 shrink-0">' +
            `<span class="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-600"><span class="w-2 h-2 rounded-full ${dot}"></span>${statusText}</span>` +
            `<button type="button" data-toggle-pw="${esc(item.id)}" class="px-3 py-1.5 rounded-full border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-brand-800 cursor-pointer">${item.published ? 'Hide' : 'Show'}</button>` +
            `<button type="button" data-del-pw="${esc(item.id)}" class="px-3 py-1.5 rounded-full border border-slate-200 bg-white hover:bg-red-50 hover:text-red-600 text-xs font-semibold text-slate-500 cursor-pointer">Delete</button>` +
          '</div>' +
        '</div>'
      );
    })
    .join('');

  container.querySelectorAll<HTMLElement>('[data-toggle-pw]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-toggle-pw');
      const match = pastWorkList.find((it) => it.id === id);
      if (!match) return;
      const path = `pastWork/${match.id}`;
      try {
        await updateDoc(doc(db, 'pastWork', match.id), {
          published: !match.published,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    });
  });

  container.querySelectorAll<HTMLElement>('[data-del-pw]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-del-pw');
      if (!id) return;
      const path = `pastWork/${id}`;
      try {
        await deleteDoc(doc(db, 'pastWork', id));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    });
  });
}

// --- Site Text & Rates Tab ---
function loadCopyForm(): void {
  setInputVal('copyBadge', siteSettings.badge || DEFAULT_SETTINGS.badge);
  setInputVal('copyHotline', siteSettings.hotline || DEFAULT_SETTINGS.hotline);
  setInputVal('copyResRate', siteSettings.resRate || DEFAULT_SETTINGS.resRate);
  setInputVal('copyComRate', siteSettings.comRate || DEFAULT_SETTINGS.comRate);
}

// --- Paperwork Archive ---
function computeQuotationGrandTotal(): number {
  let sub = 0;
  for (const row of quoteRows) {
    const qNum = parseFloat(row.qty);
    const mult = Number.isFinite(qNum) && qNum > 0 ? qNum : 1;
    const amt = parseFloat(row.amount) || 0;
    sub += amt * mult;
  }
  const disc = Math.max(0, parseFloat(inputVal('bwQuoteDiscount')) || 0);
  const net = Math.max(0, sub - disc);
  const vatMode = inputVal('bwVatMode');
  const vatRate = vatMode === '0.12' ? 0.12 : 0;
  return Math.round((net + net * vatRate) * 100) / 100;
}

function nextRefNumber(docType: string): string {
  const year = new Date().getFullYear();
  const prefixMap: Record<string, string> = {
    quotation: 'QTN',
    accomplishment: 'AR',
    receipt: 'REC',
    certificate: 'CERT',
  };
  const prefix = prefixMap[docType] || 'DOC';
  const seq = (paperworkList.length + 1).toString().padStart(3, '0');
  return `${prefix}-${year}-${seq}`;
}

function renderPaperworkArchive(): void {
  const container = el('paperworkArchiveList');
  const countEl = el('archiveCountLabel');
  if (countEl) countEl.textContent = String(paperworkList.length);
  if (!container) return;

  const q = archiveSearch.trim().toLowerCase();
  const filtered = paperworkList.filter((item) => {
    if (archiveFilter !== 'all' && item.status !== archiveFilter) return false;
    if (!q) return true;
    return (
      item.company.toLowerCase().includes(q) ||
      item.refNumber.toLowerCase().includes(q) ||
      item.service.toLowerCase().includes(q) ||
      item.location.toLowerCase().includes(q)
    );
  });

  if (!filtered.length) {
    container.innerHTML = '<p class="p-4 text-center text-xs text-slate-500">No saved paperwork records yet. Click "Save to Archive" above the preview to store a quotation or billing record in Firestore.</p>';
    return;
  }

  const docLabels: Record<string, string> = {
    quotation: 'Quotation',
    accomplishment: 'Accomplishment',
    billing: 'Billing',
    receipt: 'Receipt',
    certificate: 'Certificate',
  };

  const statusOrder: Array<PaperworkRecord['status']> = ['Draft', 'Sent', 'Approved', 'Paid'];

  container.innerHTML = filtered
    .map((item) => {
      const badgeClass =
        item.status === 'Paid'
          ? 'bg-emerald-100 text-emerald-800'
          : item.status === 'Approved'
            ? 'bg-sky-100 text-sky-800'
            : item.status === 'Sent'
              ? 'bg-amber-100 text-amber-800'
              : 'bg-slate-100 text-slate-700';

      const nextStatus = statusOrder[(statusOrder.indexOf(item.status) + 1) % statusOrder.length];
      const delBtn =
        pendingDeletePaperworkId === item.id
          ? `<button type="button" data-confirm-del-pwrec="${esc(item.id)}" class="px-2.5 py-1 rounded-full bg-red-600 text-white text-[11px] font-semibold cursor-pointer">Confirm</button>`
          : `<button type="button" data-del-pwrec="${esc(item.id)}" class="px-2.5 py-1 rounded-full border border-slate-200 bg-white hover:bg-red-50 hover:text-red-600 text-slate-500 text-[11px] font-semibold cursor-pointer">Delete</button>`;

      return (
        '<div class="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-slate-50/80">' +
          '<div class="min-w-0 space-y-0.5">' +
            '<div class="flex flex-wrap items-center gap-1.5">' +
              `<span class="font-bold text-xs text-brand-800 truncate">${esc(item.company)}</span>` +
              `<span class="text-[11px] font-semibold text-slate-500 tabular-nums">${esc(item.refNumber)}</span>` +
              `<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-brand-50 text-brand-800">${esc(docLabels[item.docType] || item.docType)}</span>` +
              `<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold ${badgeClass}">${esc(item.status)}</span>` +
            '</div>' +
            `<p class="text-[11px] text-slate-500 truncate">${esc(item.service || 'General Service')} • <span class="font-semibold text-slate-700 tabular-nums">${esc(phpFmt(item.totalAmount))}</span> • ${esc(fmtDateDisplay(item.docDate))}</p>` +
          '</div>' +
          '<div class="flex flex-wrap items-center gap-1.5 shrink-0">' +
            `<button type="button" data-load-pwrec="${esc(item.id)}" class="px-2.5 py-1 rounded-full border border-brand-600/30 bg-brand-50 hover:bg-brand-100 text-brand-800 text-[11px] font-semibold cursor-pointer">Load</button>` +
            `<button type="button" data-status-pwrec="${esc(item.id)}" data-next-status="${esc(nextStatus)}" class="px-2.5 py-1 rounded-full border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold cursor-pointer">Mark ${esc(nextStatus)}</button>` +
            delBtn +
          '</div>' +
        '</div>'
      );
    })
    .join('');

  container.querySelectorAll<HTMLElement>('[data-load-pwrec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-load-pwrec');
      const rec = paperworkList.find((r) => r.id === id);
      if (!rec) return;
      editingPaperworkId = rec.id;
      activeBookingId = rec.bookingId || '';
      activeClientPhone = rec.phone || '';
      activeClientEmail = rec.email || '';

      setInputVal('bwCompany', rec.company);
      setInputVal('bwAttention', rec.attention);
      setInputVal('bwLocation', rec.location);
      setInputVal('bwProject', rec.service);
      if (rec.docDate) setInputVal('bwDate', rec.docDate);

      paperTextOverrides = {};
      if (rec.fields && typeof rec.fields === 'object') {
        for (const [k, v] of Object.entries(rec.fields)) {
          if (k === 'bwPaperOverrides' && typeof v === 'string') {
            try {
              const parsedOv = JSON.parse(v) as Record<string, unknown>;
              if (parsedOv && typeof parsedOv === 'object') {
                for (const [ok, ov] of Object.entries(parsedOv)) {
                  if (typeof ov === 'string') paperTextOverrides[ok] = ov;
                }
              }
            } catch {
              // ignore malformed override json
            }
          } else if (typeof v === 'boolean') {
            setCheckVal(k, v);
          } else {
            setInputVal(k, String(v));
          }
        }
      }
      applyPaperTextOverrides();
      if (Array.isArray(rec.lineItems) && rec.lineItems.length > 0) {
        quoteRows = rec.lineItems.map((row) => ({
          desc: String(row.desc || ''),
          loc: String(row.loc || ''),
          qty: String(row.qty || '1'),
          unit: String(row.unit || 'lot'),
          unitDesc: String(row.unitDesc || '-'),
          amount: String(row.amount || '0'),
        }));
        renderQuoteRowsEditor();
      }
      const targetDoc = rec.docType === 'billing' ? 'quotation' : rec.docType;
      selectDocTab(targetDoc);
      showAdminBanner(`Loaded saved record ${rec.refNumber} (${rec.company}).`);
    });
  });

  container.querySelectorAll<HTMLElement>('[data-status-pwrec]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-status-pwrec');
      const nextStatus = btn.getAttribute('data-next-status');
      if (!id || !nextStatus) return;
      const path = `paperwork/${id}`;
      try {
        await updateDoc(doc(db, 'paperwork', id), {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    });
  });

  container.querySelectorAll<HTMLElement>('[data-del-pwrec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pendingDeletePaperworkId = btn.getAttribute('data-del-pwrec') || '';
      renderPaperworkArchive();
    });
  });

  container.querySelectorAll<HTMLElement>('[data-confirm-del-pwrec]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-confirm-del-pwrec');
      if (!id) return;
      pendingDeletePaperworkId = '';
      const path = `paperwork/${id}`;
      try {
        await deleteDoc(doc(db, 'paperwork', id));
        showAdminBanner('Saved paperwork record deleted.');
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    });
  });
}

async function saveCurrentPaperworkToFirestore(): Promise<void> {
  if (!currentUser || !currentUser.email) return;
  const company = clamp(inputVal('bwCompany'), 160);
  if (!company) {
    showAdminBanner('Please enter a Company / Client Name before saving.', true);
    return;
  }

  const fields: Record<string, string | boolean> = {};
  for (const id of SHARED_AND_DOC_INPUT_IDS) {
    fields[id] = clamp(inputVal(id), 500);
  }
  for (const id of DOC_CHECKBOX_IDS) {
    fields[id] = checkVal(id);
  }
  if (Object.keys(paperTextOverrides).length > 0) {
    const serialized = JSON.stringify(paperTextOverrides);
    if (serialized.length <= 4000) {
      fields.bwPaperOverrides = serialized;
    }
  }

  const boundedLineItems = quoteRows.slice(0, 25).map((r) => ({
    desc: clamp(r.desc, 160),
    loc: clamp(r.loc, 160),
    qty: clamp(r.qty, 24),
    unit: clamp(r.unit, 24),
    unitDesc: clamp(r.unitDesc, 80),
    amount: clamp(r.amount, 24),
  }));

  const totalAmount =
    activeDoc === 'receipt'
      ? Math.max(0, Number(parseFloat(inputVal('bwRecAmount')) || 0))
      : Math.max(0, computeQuotationGrandTotal());

  const existing = editingPaperworkId ? paperworkList.find((p) => p.id === editingPaperworkId) : null;
  const docId = existing ? existing.id : makeDocId('PW');
  const refNumber = existing ? existing.refNumber : nextRefNumber(activeDoc);
  const path = `paperwork/${docId}`;

  try {
    if (existing) {
      await updateDoc(doc(db, 'paperwork', docId), {
        docType: activeDoc,
        refNumber,
        company,
        attention: clamp(inputVal('bwAttention'), 120),
        phone: clamp(activeClientPhone, 32),
        email: clamp(activeClientEmail, 120),
        location: clamp(inputVal('bwLocation'), 300),
        service: clamp(inputVal('bwProject'), 180),
        docDate: clamp(inputVal('bwDate'), 32),
        totalAmount,
        bookingId: clamp(activeBookingId, 128),
        fields,
        lineItems: boundedLineItems,
        updatedAt: serverTimestamp(),
      });
      showAdminBanner(`Updated saved record ${refNumber} in Firestore.`);
    } else {
      await setDoc(doc(db, 'paperwork', docId), {
        docType: activeDoc,
        refNumber,
        status: 'Draft',
        company,
        attention: clamp(inputVal('bwAttention'), 120),
        phone: clamp(activeClientPhone, 32),
        email: clamp(activeClientEmail, 120),
        location: clamp(inputVal('bwLocation'), 300),
        service: clamp(inputVal('bwProject'), 180),
        docDate: clamp(inputVal('bwDate'), 32),
        totalAmount,
        bookingId: clamp(activeBookingId, 128),
        fields,
        lineItems: boundedLineItems,
        createdByUid: currentUser.uid,
        createdByEmail: currentUser.email.toLowerCase(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      editingPaperworkId = docId;
      clearPaperworkDraft();
      showAdminBanner(`Saved ${refNumber} (${company}) to Firestore archive.`);
    }
    clearPaperworkDraft();
  } catch (error) {
    handleFirestoreError(error, existing ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

function schedulePaperworkDraftSave(): void {
  if (!currentUser) return;
  if (draftSaveTimer) window.clearTimeout(draftSaveTimer);
  draftSaveTimer = window.setTimeout(() => {
    try {
      const snap = captureSnapshot();
      localStorage.setItem(
        PAPERWORK_DRAFT_KEY,
        JSON.stringify({ savedAt: Date.now(), docType: activeDoc, snap })
      );
    } catch {
      // Ignore quota errors
    }
  }, 600);
}

function clearPaperworkDraft(): void {
  try {
    localStorage.removeItem(PAPERWORK_DRAFT_KEY);
  } catch {
    // ignore
  }
  el('draftRecoveryBanner')?.classList.add('hidden');
}

function checkPaperworkDraftPrompt(): void {
  if (draftHydratedThisSession) return;
  try {
    const raw = localStorage.getItem(PAPERWORK_DRAFT_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { savedAt?: number; docType?: string; snap?: PaperworkSnapshot };
    if (parsed && parsed.snap && parsed.snap.values) {
      el('draftRecoveryBanner')?.classList.remove('hidden');
    }
  } catch {
    // ignore
  }
}

function setOfflineBanner(show: boolean, message?: string): void {
  const banner = el('adminOfflineBanner');
  const txt = el('adminOfflineText');
  if (!banner) return;
  if (message && txt) txt.textContent = message;
  banner.classList.toggle('hidden', !show);
}

// --- Direct Inline Paper Editing Helpers ---
function captureDefaultPaperTexts(): void {
  document.querySelectorAll<HTMLElement>('#paperworkSheet [data-edit-key]').forEach((node) => {
    const key = node.getAttribute('data-edit-key');
    if (key && !(key in defaultPaperTexts)) {
      defaultPaperTexts[key] = node.textContent || '';
    }
  });
}

function updateResetPaperButton(): void {
  const btn = el('resetPaperTextBtn');
  if (!btn) return;
  const count = Object.keys(paperTextOverrides).length;
  btn.textContent = count > 0 ? `Reset (${count})` : 'Reset Text';
    btn.className =
      count > 0
        ? 'px-2.5 py-1.5 sm:py-1 rounded-full border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-semibold cursor-pointer'
        : 'px-2.5 py-1.5 sm:py-1 rounded-full border border-slate-300 bg-white hover:bg-slate-100 text-slate-600 text-[11px] font-semibold cursor-pointer';
}

function applyPaperTextOverrides(): void {
  document.querySelectorAll<HTMLElement>('#paperworkSheet [data-edit-key]').forEach((node) => {
    const key = node.getAttribute('data-edit-key');
    if (!key) return;
    if (node === document.activeElement) return;
    if (key in paperTextOverrides) {
      node.textContent = paperTextOverrides[key];
    } else if (key in defaultPaperTexts) {
      node.textContent = defaultPaperTexts[key];
    }
  });
  updateResetPaperButton();
}

function insertPlainTextAtCursor(text: string): void {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  sel.deleteFromDocument();
  const range = sel.getRangeAt(0);
  const textNode = document.createTextNode(text);
  range.insertNode(textNode);
  range.setStartAfter(textNode);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

// --- Paperwork Preview & Sync ---
function renderQuoteRowsEditor(): void {
  const wrap = el('quoteRowsEditor');
  if (!wrap) return;
  wrap.innerHTML = quoteRows
    .map((row, idx) => {
      return (
        `<div draggable="true" class="p-2.5 rounded-xl bg-slate-50 border border-slate-200 hover:border-brand-500/60 transition-colors space-y-2" data-qrow="${idx}">` +
          '<div class="flex items-center justify-between gap-2">' +
            `<span class="inline-flex items-center gap-1.5 text-[11px] font-bold text-brand-800 cursor-grab active:cursor-grabbing" title="Drag to reorder item"><span class="text-slate-400 select-none">⋮⋮</span>Item #${idx + 1}</span>` +
            '<div class="flex items-center gap-2">' +
              `<button type="button" data-qdup="${idx}" class="text-[11px] text-brand-700 hover:underline font-semibold cursor-pointer">Duplicate</button>` +
              (quoteRows.length > 1
                ? `<button type="button" data-qdel="${idx}" class="text-[11px] text-red-600 hover:underline font-semibold cursor-pointer">Remove</button>`
                : '') +
            '</div>' +
          '</div>' +
          `<input type="text" data-qfield="desc" value="${esc(row.desc)}" placeholder="Service Description" class="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs">` +
          `<input type="text" data-qfield="loc" value="${esc(row.loc)}" placeholder="Location / Tank" class="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs">` +
          '<div class="grid grid-cols-3 gap-1.5">' +
            `<input type="text" data-qfield="qty" value="${esc(row.qty)}" placeholder="Qty" class="px-2 py-2 rounded-lg border border-slate-300 bg-white text-xs tabular-nums">` +
            `<input type="text" data-qfield="unit" value="${esc(row.unit)}" placeholder="Unit" class="px-2 py-2 rounded-lg border border-slate-300 bg-white text-xs">` +
            `<input type="number" step="0.01" data-qfield="amount" value="${esc(row.amount)}" placeholder="Amount ₱" class="px-2 py-2 rounded-lg border border-slate-300 bg-white text-xs tabular-nums">` +
          '</div>' +
          `<input type="text" data-qfield="unitDesc" value="${esc(row.unitDesc)}" placeholder="Unit Desc. (e.g. W-4m x L-5m x H-1.8m Deep)" class="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs">` +
        '</div>'
      );
    })
    .join('');

  wrap.querySelectorAll<HTMLElement>('[data-qrow]').forEach((box) => {
    const idx = Number(box.getAttribute('data-qrow'));
    box.addEventListener('dragstart', (ev) => {
      if ((ev.target as HTMLElement)?.tagName === 'INPUT') {
        ev.preventDefault();
        return;
      }
      draggingQuoteIdx = idx;
      box.classList.add('opacity-60');
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = 'move';
        ev.dataTransfer.setData('text/plain', String(idx));
      }
    });
    box.addEventListener('dragend', () => {
      draggingQuoteIdx = -1;
      box.classList.remove('opacity-60');
      wrap.querySelectorAll<HTMLElement>('[data-qrow]').forEach((elRow) => elRow.classList.remove('ring-2', 'ring-brand-500'));
    });
    box.addEventListener('dragover', (ev) => {
      if (draggingQuoteIdx < 0 || draggingQuoteIdx === idx) return;
      ev.preventDefault();
      box.classList.add('ring-2', 'ring-brand-500');
    });
    box.addEventListener('dragleave', () => {
      box.classList.remove('ring-2', 'ring-brand-500');
    });
    box.addEventListener('drop', (ev) => {
      if (draggingQuoteIdx < 0 || draggingQuoteIdx === idx) return;
      ev.preventDefault();
      const [moved] = quoteRows.splice(draggingQuoteIdx, 1);
      if (moved) {
        quoteRows.splice(idx, 0, moved);
        draggingQuoteIdx = -1;
        renderQuoteRowsEditor();
        syncPaperwork();
        schedulePaperworkDraftSave();
      }
    });

    box.querySelectorAll<HTMLInputElement>('[data-qfield]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const key = inp.getAttribute('data-qfield') as keyof ParsedLineItem;
        if (quoteRows[idx] && key) {
          quoteRows[idx][key] = inp.value;
          syncPaperwork();
          schedulePaperworkDraftSave();
        }
      });
    });
  });

  wrap.querySelectorAll<HTMLElement>('[data-qdup]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-qdup'));
      if (quoteRows.length >= 25) {
        showAdminBanner('Maximum of 25 quotation line items reached.', true);
        return;
      }
      if (quoteRows[idx]) {
        quoteRows.splice(idx + 1, 0, { ...quoteRows[idx] });
        renderQuoteRowsEditor();
        syncPaperwork();
        schedulePaperworkDraftSave();
      }
    });
  });

  wrap.querySelectorAll<HTMLElement>('[data-qdel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-qdel'));
      if (quoteRows.length > 1) {
        quoteRows.splice(idx, 1);
        renderQuoteRowsEditor();
        syncPaperwork();
        schedulePaperworkDraftSave();
      }
    });
  });
}

function renderPhotoThumbs(list: string[], containerId: string, type: 'before' | 'after'): void {
  const container = el(containerId);
  if (!container) return;
  if (!list.length) {
    container.innerHTML = '<span class="text-[11px] text-slate-400">No photos added yet</span>';
    return;
  }
  container.innerHTML = list
    .map((src, i) => {
      const safeSrc = src.startsWith('data:image/') ? src : BLANK_IMG;
      return (
        '<div class="relative w-12 h-12 rounded-lg overflow-hidden border border-slate-300 bg-white">' +
          `<img src="${esc(safeSrc)}" alt="" class="w-full h-full object-cover">` +
          `<button type="button" data-rm-photo="${type}:${i}" class="absolute top-0 right-0 w-4 h-4 bg-slate-900/80 text-white text-[10px] leading-none flex items-center justify-center cursor-pointer" title="Remove">×</button>` +
        '</div>'
      );
    })
    .join('');

  container.querySelectorAll<HTMLElement>('[data-rm-photo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const parts = (btn.getAttribute('data-rm-photo') || '').split(':');
      const idx = Number(parts[1]);
      if (parts[0] === 'before') beforePhotos.splice(idx, 1);
      else afterPhotos.splice(idx, 1);
      renderPhotoThumbs(beforePhotos, 'beforeThumbs', 'before');
      renderPhotoThumbs(afterPhotos, 'afterThumbs', 'after');
      syncPaperwork();
    });
  });
}

function renderAutoPhotoGrid(list: string[], gridId: string, sectionId: string, emptyLabel: string): void {
  const grid = el(gridId);
  const section = el(sectionId);
  if (!grid) return;
  if (!list.length) {
    section?.classList.add('print-hide-empty');
    grid.className = 'grid grid-cols-1';
    grid.innerHTML = `<div class="p-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/60 text-center text-[11px] text-slate-400 print-hide-empty">${esc(emptyLabel)}</div>`;
    return;
  }
  section?.classList.remove('print-hide-empty');
  const cols = list.length === 1 ? 'grid-cols-1 max-w-sm' : list.length === 2 ? 'grid-cols-2' : list.length === 3 ? 'grid-cols-3' : 'grid-cols-4';
  grid.className = `grid ${cols} gap-2.5`;
  grid.innerHTML = list
    .map((src, i) => {
      const safeSrc = src.startsWith('data:image/') ? src : BLANK_IMG;
      return (
        '<div class="pdf-avoid-break rounded-xl overflow-hidden border border-slate-200 bg-slate-100 aspect-[4/3]">' +
          `<img src="${esc(safeSrc)}" alt="Photo ${i + 1}" class="w-full h-full object-cover">` +
        '</div>'
      );
    })
    .join('');
}

function applySignaturePreview(): void {
  let customUrl = '';
  try {
    customUrl = localStorage.getItem(SIG_STORAGE_KEY) || '';
  } catch {
    customUrl = '';
  }
  const show = checkVal('bwShowSig');
  const activeSig = customUrl && customUrl.startsWith('data:image/') ? customUrl : DEFAULT_OWNER_SIG;
  document.querySelectorAll<HTMLImageElement>('#paperworkSheet .v-sigImg').forEach((img) => {
    if (show) {
      img.src = activeSig;
      img.removeAttribute('data-html2canvas-ignore');
      img.classList.remove('hidden');
    } else {
      img.src = BLANK_IMG;
      img.setAttribute('data-html2canvas-ignore', 'true');
      img.classList.add('hidden');
    }
  });
}

function selectDocTab(docType: 'quotation' | 'accomplishment' | 'receipt' | 'certificate'): void {
  activeDoc = docType;
  document.querySelectorAll<HTMLElement>('.doc-tab').forEach((b) => {
    const active = b.getAttribute('data-doc') === docType;
    b.className = active
      ? 'doc-tab whitespace-nowrap px-1.5 sm:px-3.5 py-2 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-semibold bg-brand-800 text-white cursor-pointer'
      : 'doc-tab whitespace-nowrap px-1.5 sm:px-3.5 py-2 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-semibold bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 cursor-pointer';
  });
  syncPaperwork();
  window.requestAnimationFrame(updatePaperworkScale);
}

function syncPaperwork(): void {
  const setText = (cls: string, txt: string): void => {
    document.querySelectorAll<HTMLElement>('#paperworkSheet .' + cls).forEach((node) => {
      if (node === document.activeElement) return;
      node.textContent = txt;
    });
  };

  document.querySelectorAll<HTMLElement>('.doc-view').forEach((v) => v.classList.add('hidden'));
  const activeView = el('doc-' + activeDoc);
  if (activeView) activeView.classList.remove('hidden');

  document.querySelectorAll<HTMLElement>('.doc-fields').forEach((f) => f.classList.add('hidden'));
  const activeFields = el('fields-' + activeDoc);
  if (activeFields) activeFields.classList.remove('hidden');

  const dateDisp = fmtDateDisplay(inputVal('bwDate'));
  const refNum = inputVal('bwRefNumber').trim();
  const companyVal = inputVal('bwCompany').trim();
  const locVal = inputVal('bwLocation').trim();
  const attnVal = inputVal('bwAttention').trim();
  const projVal = inputVal('bwProject').trim();

  setText('v-date', dateDisp);
  setText('v-refNumber', refNum);
  setText('v-company', companyVal);
  setText('v-location', locVal);
  setText('v-attention', attnVal);
  setText('v-project', projVal);

  // Hide empty optional header rows cleanly so blank fields never leave dangling labels
  const toggleRow = (cls: string, hasValue: boolean): void => {
    document.querySelectorAll<HTMLElement>('#paperworkSheet .' + cls).forEach((node) => {
      node.classList.toggle('hidden', !hasValue);
    });
  };
  toggleRow('v-ref-row', Boolean(refNum));
  toggleRow('v-attn-row', Boolean(attnVal));
  toggleRow('v-loc-row', Boolean(locVal));
  toggleRow('v-proj-row', Boolean(projVal));
  toggleRow('v-co-row', Boolean(companyVal));

  // Toggle optional Hazardous Waste tagline on letterhead (off by default unless turned on or manually edited)
  const includeHaz = checkVal('bwIncludeHazWaste');
  const taglineWrap = el('lhTaglineWrap');
  if (taglineWrap) {
    const hasCustomTag = 'lh_tagline' in paperTextOverrides && paperTextOverrides.lh_tagline.trim().length > 0;
    taglineWrap.classList.toggle('hidden', !includeHaz && !hasCustomTag);
  }

  // Toggle customer signature block (useful for email-only quotes / certificates)
  const showClientSig = checkVal('bwShowClientSig');
  document.querySelectorAll<HTMLElement>('#paperworkSheet .v-client-sig-wrap').forEach((node) => {
    node.classList.toggle('hidden', !showClientSig);
  });

  // 1. Quotation sync (every cell directly editable on the A4 sheet)
  let qSub = 0;
  const qBody = el('quotePreviewBody');
  const activeQCell = document.activeElement?.getAttribute('data-qcell') || '';
  if (qBody && !activeQCell) {
    qBody.innerHTML = quoteRows
      .map((row, i) => {
        const qNum = parseFloat(row.qty);
        const mult = Number.isFinite(qNum) && qNum > 0 ? qNum : 1;
        const amt = parseFloat(row.amount) || 0;
        const lineTotal = amt * mult;
        qSub += lineTotal;
        return (
          '<tr>' +
            `<td class="py-2 px-2 text-center font-semibold text-slate-600 tabular-nums border-r border-slate-200">${i + 1}</td>` +
            `<td contenteditable="true" data-qcell="${i}:desc" class="py-2 px-2 font-medium text-slate-900 border-r border-slate-200 paper-edit">${esc(row.desc || '')}</td>` +
            `<td contenteditable="true" data-qcell="${i}:loc" class="py-2 px-2 text-slate-700 border-r border-slate-200 paper-edit">${esc(row.loc || '')}</td>` +
            `<td contenteditable="true" data-qcell="${i}:qty" class="py-2 px-2 text-center tabular-nums border-r border-slate-200 paper-edit">${esc(row.qty || '')}</td>` +
            `<td contenteditable="true" data-qcell="${i}:unit" class="py-2 px-2 text-center border-r border-slate-200 paper-edit">${esc(row.unit || '')}</td>` +
            `<td contenteditable="true" data-qcell="${i}:unitDesc" class="py-2 px-2 text-slate-600 border-r border-slate-200 paper-edit">${esc(row.unitDesc || '')}</td>` +
            `<td contenteditable="true" data-qcell="${i}:amount" class="py-2 px-2 text-right tabular-nums border-r border-slate-200 paper-edit">${amt > 0 ? esc(phpFmt(amt)) : ''}</td>` +
            `<td data-qtotal="${i}" class="py-2 px-2 text-right font-semibold tabular-nums">${amt > 0 ? esc(phpFmt(lineTotal)) : ''}</td>` +
          '</tr>'
        );
      })
      .join('');
  } else {
    quoteRows.forEach((row, i) => {
      const qNum = parseFloat(row.qty);
      const mult = Number.isFinite(qNum) && qNum > 0 ? qNum : 1;
      const amt = parseFloat(row.amount) || 0;
      const lineTotal = amt * mult;
      qSub += lineTotal;
      const totCell = qBody?.querySelector<HTMLElement>(`[data-qtotal="${i}"]`);
      if (totCell) totCell.textContent = amt > 0 ? phpFmt(lineTotal) : '';
    });
  }
  const discVal = Math.max(0, parseFloat(inputVal('bwQuoteDiscount')) || 0);
  const netSub = Math.max(0, qSub - discVal);
  const qDiscRow = el('qDiscountRow');
  if (qDiscRow) qDiscRow.classList.toggle('hidden', discVal <= 0);
  setText('v-qDiscount', discVal > 0 ? `-${phpFmt(discVal)}` : '');

  const vatMode = inputVal('bwVatMode');
  const vatRate = vatMode === '0.12' ? 0.12 : 0;
  const qVat = netSub * vatRate;
  const qGrand = netSub + qVat;
  const qVatRow = el('qVatRow');
  if (qVatRow) qVatRow.classList.toggle('hidden', vatMode === 'none');
  const vatLabel = el('qVatLabel');
  if (vatLabel && !('q_tf_vat' in paperTextOverrides) && vatLabel !== document.activeElement) {
    vatLabel.textContent =
      vatMode === '0.12' ? '12% VAT' : vatMode === 'inclusive' ? 'VAT-Inclusive' : 'VAT (Non-VAT)';
  }
  setText('v-qSubtotal', phpFmt(qSub));
  setText('v-qVat', vatMode === 'inclusive' ? 'Included' : phpFmt(qVat));
  setText('v-qGrand', phpFmt(qGrand));

  const wOn = checkVal('bwQuoteWarrantyOn');
  const wText = inputVal('bwQuoteWarranty').trim();
  const wBox = el('qWarrantyBox');
  if (wBox) {
    wBox.classList.toggle('hidden', !wOn || (!wText && document.activeElement?.getAttribute('data-sync-input') !== 'bwQuoteWarranty'));
  }
  setText('v-qWarranty', wText);

  const termsWrap = el('qTermsWrap');
  if (termsWrap) termsWrap.classList.toggle('hidden', !checkVal('bwQuoteTermsOn'));
  setText('v-qValidDays', inputVal('bwQuoteValidDays') || '30');
  setText('v-qPayTerms', inputVal('bwQuotePayTerms'));

  // 2. Accomplishment Report sync (headers & text directly editable)
  const accHdrA = paperTextOverrides.acc_hdr_a || 'A. Siphoning of Wastewater';
  const accHdrB = paperTextOverrides.acc_hdr_b || 'B. Manual Cleaning';
  const accHdrC = paperTextOverrides.acc_hdr_c || 'C. Declogging Works';
  let scopeHtml = '';
  const summaryRows: Array<{ label: string; pct: number }> = [];
  if (checkVal('bwAccAOn')) {
    const aBullets = linesToBullets(inputVal('bwAccALines'))
      .map((l) => `<li>&rarr; ${esc(l)}</li>`)
      .join('');
    scopeHtml +=
      `<div class="space-y-0.5"><p class="font-bold text-brand-800 paper-edit" contenteditable="true" data-edit-key="acc_hdr_a">${esc(accHdrA)}</p>` +
      (inputVal('bwAccATitle').trim() ? `<p class="pl-3 font-semibold text-slate-700">1. <span class="paper-edit" contenteditable="true" data-sync-input="bwAccATitle">${esc(inputVal('bwAccATitle'))}</span></p>` : '') +
      `<ul class="pl-6 space-y-0.5 text-[11px] text-slate-700 paper-edit" contenteditable="true" data-sync-lines="bwAccALines">${aBullets}</ul></div>`;
    summaryRows.push({ label: 'Siphoning', pct: Math.max(0, Math.min(100, Number(inputVal('bwAccAStatus')) || 0)) });
  }
  if (checkVal('bwAccBOn')) {
    const bBullets = linesToBullets(inputVal('bwAccBLines'))
      .map((l) => `<li>&rarr; ${esc(l)}</li>`)
      .join('');
    scopeHtml +=
      `<div class="space-y-0.5"><p class="font-bold text-brand-800 paper-edit" contenteditable="true" data-edit-key="acc_hdr_b">${esc(accHdrB)}</p>` +
      (inputVal('bwAccBTitle').trim() ? `<p class="pl-3 font-semibold text-slate-700 paper-edit" contenteditable="true" data-sync-input="bwAccBTitle">${esc(inputVal('bwAccBTitle'))}</p>` : '') +
      `<ul class="pl-6 space-y-0.5 text-[11px] text-slate-700 paper-edit" contenteditable="true" data-sync-lines="bwAccBLines">${bBullets}</ul></div>`;
    summaryRows.push({ label: 'Manual Cleaning', pct: Math.max(0, Math.min(100, Number(inputVal('bwAccBStatus')) || 0)) });
  }
  if (checkVal('bwAccCOn')) {
    const cBullets = linesToBullets(inputVal('bwAccCLines'))
      .map((l, idx) => `<li>${idx + 2}. ${esc(l)}</li>`)
      .join('');
    scopeHtml +=
      `<div class="space-y-0.5"><p class="font-bold text-brand-800 paper-edit" contenteditable="true" data-edit-key="acc_hdr_c">${esc(accHdrC)}</p>` +
      `<p class="pl-3 font-semibold text-slate-700">1. Declogging of: <span class="font-normal paper-edit" contenteditable="true" data-sync-input="bwAccCArea">${esc(inputVal('bwAccCArea'))}</span></p>` +
      `<ul class="pl-3 space-y-0.5 text-[11px] text-slate-700 paper-edit" contenteditable="true" data-sync-lines="bwAccCLines">${cBullets}</ul></div>`;
    summaryRows.push({ label: 'Declogging Works', pct: Math.max(0, Math.min(100, Number(inputVal('bwAccCStatus')) || 0)) });
  }

  const accScope = el('accScopePreview');
  const activeInAcc = Boolean(document.activeElement && accScope?.contains(document.activeElement));
  if (accScope && !activeInAcc) {
    accScope.innerHTML = scopeHtml || '<p class="text-slate-400 italic">Enable at least one scope item on the left.</p>';
  }

  const matBullets = linesToBullets(inputVal('bwAccMaterials'));
  const accMatWrap = el('accMatWrap');
  if (accMatWrap) accMatWrap.classList.toggle('hidden', matBullets.length === 0);
  const accMat = el('accMaterialsPreview');
  if (accMat && accMat !== document.activeElement && !accMat.contains(document.activeElement)) {
    accMat.setAttribute('contenteditable', 'true');
    accMat.setAttribute('data-sync-lines', 'bwAccMaterials');
    accMat.classList.add('paper-edit');
    accMat.innerHTML = matBullets.map((l) => `<li>&rarr; ${esc(l)}</li>`).join('');
  }

  const safBullets = linesToBullets(inputVal('bwAccSafety'));
  const accSafetyWrap = el('accSafetyWrap');
  if (accSafetyWrap) accSafetyWrap.classList.toggle('hidden', safBullets.length === 0);
  const accSaf = el('accSafetyPreview');
  if (accSaf && accSaf !== document.activeElement && !accSaf.contains(document.activeElement)) {
    accSaf.setAttribute('contenteditable', 'true');
    accSaf.setAttribute('data-sync-lines', 'bwAccSafety');
    accSaf.classList.add('paper-edit');
    accSaf.innerHTML = safBullets.map((l) => `<li>&rarr; ${esc(l)}</li>`).join('');
  }
  el('accMatSafetyWrap')?.classList.toggle('hidden', matBullets.length === 0 && safBullets.length === 0);

  const accSum = el('accSummaryBody');
  if (accSum) {
    accSum.innerHTML = summaryRows
      .map((r) => `<tr><td class="py-1.5 px-3 text-slate-800">&rarr; ${esc(r.label)}</td><td class="py-1.5 px-3 text-right font-semibold text-emerald-700">${r.pct}%</td></tr>`)
      .join('');
  }
  const overall = summaryRows.length ? Math.round(summaryRows.reduce((acc, r) => acc + r.pct, 0) / summaryRows.length) : 0;
  const overallEl = el('accOverallPct');
  if (overallEl) overallEl.textContent = `${overall}%`;

  const photoLbl = el('accPhotoLabelPreview');
  if (photoLbl && photoLbl !== document.activeElement) {
    photoLbl.textContent = inputVal('bwAccPhotoLabel').trim() || inputVal('bwCompany');
  }
  const accPhotoWrap = el('accPhotoWrap');
  if (accPhotoWrap) accPhotoWrap.classList.toggle('print-hide-empty', beforePhotos.length === 0 && afterPhotos.length === 0);
  renderAutoPhotoGrid(beforePhotos, 'accBeforeGrid', 'accBeforeSection', 'Upload or drop Before photos in the form (hidden automatically in Print/PDF if empty).');
  renderAutoPhotoGrid(afterPhotos, 'accAfterGrid', 'accAfterSection', 'Upload or drop After photos in the form (hidden automatically in Print/PDF if empty).');

  // 3. Acknowledgement Receipt sync
  const recAmtRaw = inputVal('bwRecAmount').trim();
  const recAmt = recAmtRaw ? parseFloat(recAmtRaw) || 0 : 0;
  const recQuoted = parseFloat(inputVal('bwRecQuoted')) || 0;
  const recBal = recQuoted > 0 ? Math.max(0, recQuoted - recAmt) : 0;
  const wordsInp = el<HTMLInputElement>('bwRecWords');
  if (!recWordsManual && wordsInp && document.activeElement?.getAttribute('data-sync-input') !== 'bwRecWords') {
    wordsInp.value = recAmt > 0 ? numberToPesosWords(recAmt) : '';
  }
  setText('v-recRep', inputVal('bwRecRep').trim() || inputVal('bwAttention'));
  setText('v-recAmount', recAmt > 0 ? phpFmt(recAmt) : '');
  setText('v-recWords', wordsInp ? wordsInp.value : '');
  setText('v-recRef', inputVal('bwRecRef').trim() || '—');
  setText('v-recFor', inputVal('bwRecFor'));
  setText('v-recQtnRef', inputVal('bwRecQtnRef').trim() || `Quotation Date: ${dateDisp}`);
  setText('v-recQuoted', recQuoted > 0 ? phpFmt(recQuoted) : '—');
  setText('v-recBalance', recQuoted > 0 ? (recBal > 0 ? phpFmt(recBal) : '₱0.00 (Paid in Full)') : '—');

  const method = inputVal('bwRecMethod');
  const otherWrap = el('bwRecOtherWrap');
  if (otherWrap) otherWrap.classList.toggle('hidden', method !== 'Other');
  const otherLabel = inputVal('bwRecOther').trim();
  const methodList = ['Cash', 'Bank Transfer', 'Check', 'Other'];
  const recBoxes = el('recMethodBoxes');
  if (recBoxes) {
    recBoxes.innerHTML = methodList
      .map((m) => {
        const active = m === method;
        const suffix = m === 'Other' && active && otherLabel ? `: ${esc(otherLabel)}` : m === 'Other' ? ':' : '';
        return (
          `<button type="button" data-pick-method="${esc(m)}" class="inline-flex items-center gap-1 mr-3 cursor-pointer hover:text-brand-800">` +
            `<span class="inline-flex items-center justify-center w-3.5 h-3.5 rounded border ${active ? 'bg-brand-800 border-brand-800 text-white' : 'border-slate-400 bg-white'} text-[9px] font-bold">${active ? '✓' : ''}</span>` +
            `<span>${esc(m)}${suffix}</span>` +
          '</button>'
        );
      })
      .join('');
    recBoxes.querySelectorAll<HTMLElement>('[data-pick-method]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = btn.getAttribute('data-pick-method') || 'Cash';
        setInputVal('bwRecMethod', picked);
        syncPaperwork();
        schedulePaperworkDraftSave();
      });
    });
  }

  // 4. Certificate sync (editable statement + truly optional quantity + clean spacing + hazardous toggle)
  setText('v-certTitle', inputVal('bwCertTitle').trim() || 'CERTIFICATE OF');
  const purposeText = inputVal('bwCertPurpose').trim();
  setText('v-certPurpose', purposeText);
  document.querySelectorAll<HTMLElement>('#paperworkSheet .v-certPurpose').forEach((n) => {
    n.classList.toggle('hidden', !purposeText && n !== document.activeElement);
  });
  renderCertificateBody();

  applySignaturePreview();
  if (mobilePaperMode === 'preview' || window.innerWidth >= 720) {
    window.requestAnimationFrame(updatePaperworkScale);
  }
}

function getCertBodyParts() {
  const company = inputVal('bwCompany').trim();
  const location = inputVal('bwLocation').trim();
  const service = inputVal('bwCertService').trim() || 'siphoning services';
  const dateStr = fmtDateDisplay(inputVal('bwCertDate') || inputVal('bwDate'));
  const qty = inputVal('bwCertQty').trim();
  return { company, location, service, dateStr, qty };
}

function buildDefaultCertBodyText(): string {
  const { company, location, service, dateStr, qty } = getCertBodyParts();
  const includeHaz = checkVal('bwIncludeHazWaste');
  const qualPhrase = includeHaz ? ', a Compliant Hazardous and Non-Hazardous Waste Transporter,' : '';
  const serviceText = service || 'siphoning services';
  const base =
    `This is to certify that A.M. ALIMAN PLUMBING SERVICES${qualPhrase} ` +
    `conducted and completed ${serviceText} at ${company || '[Client Name]'}` +
    (location ? ` located at ${location}` : '') +
    ` dated ${dateStr}`;
  return qty ? `${base}, with a total quantity of ${qty}.` : `${base}.`;
}

function renderCertificateBody(): void {
  const targets = document.querySelectorAll<HTMLElement>('.v-certBody');
  if (!targets.length) return;
  const custom = inputVal('bwCertBody').trim();
  const includeHaz = checkVal('bwIncludeHazWaste');
  const { company, location, service, dateStr, qty } = getCertBodyParts();

  targets.forEach((node) => {
    if (node === document.activeElement) return;
    if (custom) {
      node.textContent = custom;
      return;
    }
    const makeStrong = (text: string, cls: string): HTMLElement => {
      const s = document.createElement('strong');
      s.className = cls;
      s.textContent = text;
      return s;
    };
    const frag = document.createDocumentFragment();
    frag.appendChild(document.createTextNode('This is to certify that '));
    frag.appendChild(makeStrong('A.M. ALIMAN PLUMBING SERVICES', 'text-slate-900'));
    frag.appendChild(
      document.createTextNode(
        (includeHaz ? ', a Compliant Hazardous and Non-Hazardous Waste Transporter,' : '') +
          ' conducted and completed ' +
          (service || 'siphoning services') +
          ' at '
      )
    );
    frag.appendChild(makeStrong(company || '________________________', 'text-slate-900'));
    if (location) {
      frag.appendChild(document.createTextNode(' located at '));
      frag.appendChild(makeStrong(location, 'text-slate-900'));
    }
    frag.appendChild(document.createTextNode(' dated '));
    frag.appendChild(makeStrong(dateStr, 'text-slate-900 tabular-nums'));
    if (qty) {
      frag.appendChild(document.createTextNode(', with a total quantity of '));
      frag.appendChild(makeStrong(qty, 'text-emerald-800'));
    }
    frag.appendChild(document.createTextNode('.'));
    node.replaceChildren(frag);
  });
}

let pdfToastTimer: number | undefined;
function showPdfToast(msg: string): void {
  const toastEl = el('pdfSaveStatus');
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.style.opacity = '1';
  if (pdfToastTimer) window.clearTimeout(pdfToastTimer);
  pdfToastTimer = window.setTimeout(() => {
    toastEl.style.opacity = '0';
  }, 4500);
}

function triggerPdfDownload(btn: HTMLButtonElement | null): void {
  const sheet = el('paperworkSheet');
  if (!window.html2pdf || !sheet) {
    window.print();
    return;
  }
  const certTitleClean =
    String(inputVal('bwCertTitle') || 'Certificate')
      .replace(/[\\/:*?"<>|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || 'Certificate';
  const docSuffixes: Record<string, string> = {
    quotation: 'Quotation',
    accomplishment: 'Accomplishment Report',
    receipt: 'Acknowledgment Receipt',
    certificate: certTitleClean,
  };
  const clientClean = String(inputVal('bwCompany') || 'Client')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  const filename = `${clientClean} ${docSuffixes[activeDoc] || 'Document'}.pdf`;
  const labelSpan = btn ? btn.querySelector('span') : null;
  const prevLabel = labelSpan ? labelSpan.textContent : 'Save as PDF';
  const prevScrollX = window.scrollX || 0;
  const prevScrollY = window.scrollY || 0;

  if (btn) btn.disabled = true;
  if (labelSpan) labelSpan.textContent = 'Saving…';

  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  const prevColHidden = el('paperworkPreviewColumn')?.classList.contains('hidden') ?? false;
  if (prevColHidden) el('paperworkPreviewColumn')?.classList.remove('hidden');
  window.scrollTo(0, 0);
  sheet.classList.add('pdf-export-mode');
  sheet.style.transform = '';
  sheet.style.width = '';
  const scaleBox = el('paperworkScaleBox');
  if (scaleBox) {
    scaleBox.style.height = '';
    scaleBox.style.width = '';
  }

  const cleanup = (): void => {
    sheet.classList.remove('pdf-export-mode');
    if (prevColHidden && window.innerWidth < 1024 && mobilePaperMode === 'edit') {
      el('paperworkPreviewColumn')?.classList.add('hidden');
    }
    updatePaperworkScale();
    window.scrollTo(prevScrollX, prevScrollY);
    if (btn) btn.disabled = false;
    if (labelSpan && prevLabel) labelSpan.textContent = prevLabel;
  };

  requestAnimationFrame(() => {
    if (!window.html2pdf) {
      cleanup();
      window.print();
      return;
    }
    window
      .html2pdf()
      .set({
        margin: [6, 6, 6, 6],
        filename,
        image: { type: 'jpeg', quality: 0.96 },
        html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', scrollX: 0, scrollY: 0 },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak: { mode: ['css', 'legacy'] },
      })
      .from(sheet)
      .outputPdf('blob')
      .then((blob) => {
        const downloadBlob = (): void => {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 1500);
          showPdfToast(`Downloaded ${filename}`);
        };
        const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
        if (!isLocalHost) {
          downloadBlob();
          return;
        }
        return fetch('/api/local/save-pdf', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/pdf',
            'X-Doc-Type': activeDoc,
            'X-File-Name': encodeURIComponent(filename),
          },
          body: blob,
        })
          .then((r) => r.json())
          .then((res: { ok?: boolean; folder?: string; filename?: string }) => {
            if (res && res.ok) {
              showPdfToast(`Saved to A.M Aliman Docs\\${res.folder}\\${res.filename}`);
            } else {
              downloadBlob();
            }
          })
          .catch(() => {
            downloadBlob();
          });
      })
      .then(cleanup)
      .catch(() => {
        cleanup();
        window.print();
      });
  });
}

// --- Live Firestore Subscriptions (Mounted ONLY After Verified Admin Auth) ---
function mountAdminListeners(): void {
  clearListeners();

  // 1. Live Bookings
  const bookingsQuery = query(collection(db, 'bookings'), orderBy('createdAt', 'desc'), limit(50));
  activeUnsubscribers.push(
    onSnapshot(
      bookingsQuery,
      (snap) => {
        setOfflineBanner(false);
        bookingsList = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ticketId: String(data.ticketId || d.id),
            name: String(data.name || ''),
            phone: String(data.phone || ''),
            email: String(data.email || ''),
            propertyType: String(data.propertyType || 'Residential'),
            service: String(data.service || ''),
            address: String(data.address || ''),
            urgency: String(data.urgency || ''),
            date: String(data.date || ''),
            time: String(data.time || ''),
            status: (data.status as BookingRecord['status']) || 'Pending',
            notes: String(data.notes || ''),
            dispatchedAt: String(data.dispatchedAt || ''),
            completedAt: String(data.completedAt || ''),
            cancelledAt: String(data.cancelledAt || ''),
            statusUpdatedBy: String(data.statusUpdatedBy || ''),
          };
        });
        renderBookings();
      },
      (error) => {
        setOfflineBanner(true, 'Live bookings sync interrupted — check your internet connection and tap Retry Sync.');
        console.error('Bookings listener error:', error);
      }
    )
  );

  // 2. Live Saved Paperwork Archive
  const paperworkQuery = query(collection(db, 'paperwork'), orderBy('updatedAt', 'desc'), limit(50));
  activeUnsubscribers.push(
    onSnapshot(
      paperworkQuery,
      (snap) => {
        setOfflineBanner(false);
        paperworkList = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            docType: (data.docType as PaperworkRecord['docType']) || 'quotation',
            refNumber: String(data.refNumber || d.id),
            status: (data.status as PaperworkRecord['status']) || 'Draft',
            company: String(data.company || ''),
            attention: String(data.attention || ''),
            phone: String(data.phone || ''),
            email: String(data.email || ''),
            location: String(data.location || ''),
            service: String(data.service || ''),
            docDate: String(data.docDate || ''),
            totalAmount: Number(data.totalAmount || 0),
            bookingId: String(data.bookingId || ''),
            fields: (data.fields && typeof data.fields === 'object' ? data.fields : {}) as Record<string, string | boolean | number>,
            lineItems: Array.isArray(data.lineItems) ? (data.lineItems as ParsedLineItem[]) : [],
            createdByUid: String(data.createdByUid || ''),
            createdByEmail: String(data.createdByEmail || ''),
          };
        });
        renderPaperworkArchive();
      },
      (error) => {
        setOfflineBanner(true, 'Live paperwork archive sync interrupted — check your internet connection.');
        console.error('Paperwork listener error:', error);
      }
    )
  );

  // 3. Live Past Work Gallery
  const pastWorkQuery = query(collection(db, 'pastWork'), orderBy('createdAt', 'desc'), limit(50));
  activeUnsubscribers.push(
    onSnapshot(
      pastWorkQuery,
      (snap) => {
        setOfflineBanner(false);
        pastWorkList = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            title: String(data.title || ''),
            location: String(data.location || ''),
            category: String(data.category || 'Septic Siphoning'),
            date: String(data.date || ''),
            summary: String(data.summary || ''),
            published: Boolean(data.published),
          };
        });
        renderPastWork();
      },
      (error) => {
        setOfflineBanner(true, 'Live past work sync interrupted — check your internet connection.');
        console.error('PastWork listener error:', error);
      }
    )
  );

  // 4. One-time read of Site Settings (public copy + admin-only internal rates/counters)
  Promise.all([
    getDoc(doc(db, 'siteSettings', 'public')),
    getDoc(doc(db, 'siteSettings', 'internal')).catch(() => null),
  ])
    .then(([pubSnap, intSnap]) => {
      const pub = pubSnap.exists() ? pubSnap.data() : {};
      const intr = intSnap && intSnap.exists() ? intSnap.data() : {};
      siteSettings = {
        badge: String(pub.badge || DEFAULT_SETTINGS.badge),
        hotline: String(pub.hotline || DEFAULT_SETTINGS.hotline),
        resRate: String(intr.resRate || pub.resRate || DEFAULT_SETTINGS.resRate),
        comRate: String(intr.comRate || pub.comRate || DEFAULT_SETTINGS.comRate),
        quoteSeq: Number(intr.quoteSeq ?? pub.quoteSeq ?? 1),
        billingSeq: Number(intr.billingSeq ?? pub.billingSeq ?? 1),
      };
      loadCopyForm();
    })
    .catch((error) => handleFirestoreError(error, OperationType.GET, 'siteSettings/public'));
}

// --- Workspace Display & Auth ---
function showAdminWorkspace(user: User, role: 'Owner' | 'Social Media Manager'): void {
  currentUser = user;
  currentRole = role;
  const gateEl = el('adminGate');
  const appEl = el('adminApp');
  if (gateEl) gateEl.classList.add('hidden');
  if (appEl) appEl.classList.remove('hidden');
  const identityEl = el('sessionIdentity');
  if (identityEl) identityEl.textContent = `${role} • ${user.email || ''}`;
  mountAdminListeners();
  if (window.lucide) window.lucide.createIcons();
  animateSection(appEl);
}

function showAdminGate(errorMsg = ''): void {
  clearListeners();
  currentUser = null;
  currentRole = null;
  const gateEl = el('adminGate');
  const appEl = el('adminApp');
  if (appEl) appEl.classList.add('hidden');
  if (gateEl) gateEl.classList.remove('hidden');
  showGateError(errorMsg);
  if (window.lucide) window.lucide.createIcons();
  animateSection(gateEl);
}

// --- Event Wiring ---
function bindEvents(): void {
  // Google Sign-In Gate
  const googleBtn = el<HTMLButtonElement>('googleSignInBtn');
  if (googleBtn) {
    googleBtn.addEventListener('click', async () => {
      showGateError('');
      googleBtn.disabled = true;
      try {
        const cred = await signInWithPopup(auth, googleProvider);
        const email = cred.user.email?.trim().toLowerCase() || '';
        const role = getAdminRole(email);
        if (!cred.user.emailVerified || !role) {
          await signOut(auth);
          showGateError('Access denied. This account is not authorized.');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('popup-closed-by-user')) {
          showGateError('Google Sign-In failed. Please allow popups and try again.');
        }
      } finally {
        googleBtn.disabled = false;
      }
    });
  }

  // Sign out
  el('signOutBtn')?.addEventListener('click', async () => {
    clearListeners();
    await signOut(auth);
    showAdminGate('');
  });

  // Main admin tabs
  document.querySelectorAll<HTMLElement>('.admin-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const name = tab.getAttribute('data-tab');
      if (name) switchAdminTab(name);
    });
  });

  // Quick Guide Help Modal
  const helpModal = el<HTMLDialogElement>('adminHelpModal');
  el('openHelpModalBtn')?.addEventListener('click', () => {
    helpModal?.showModal();
  });
  el('closeHelpModalBtn')?.addEventListener('click', () => {
    helpModal?.close();
  });
  helpModal?.addEventListener('click', (ev) => {
    if (ev.target === helpModal) helpModal.close();
  });

  // Bookings live search
  el<HTMLInputElement>('bookingSearchInput')?.addEventListener('input', (e) => {
    bookingSearch = (e.target as HTMLInputElement).value;
    renderBookings();
  });

  // Booking filter pills
  document.querySelectorAll<HTMLElement>('.booking-filter').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeFilter = btn.getAttribute('data-booking-filter') || 'all';
      document.querySelectorAll<HTMLElement>('.booking-filter').forEach((b) => {
        const active = b === btn;
        b.className = active
          ? 'booking-filter px-3 py-1.5 rounded-full text-xs font-semibold bg-brand-800 text-white cursor-pointer'
          : 'booking-filter px-3 py-1.5 rounded-full text-xs font-semibold bg-white text-slate-600 border border-slate-200 hover:border-brand-500 cursor-pointer';
      });
      renderBookings();
    });
  });

  // Export Bookings CSV Backup
  el('exportBookingsCsvBtn')?.addEventListener('click', () => {
    if (!bookingsList.length) {
      showAdminBanner('No bookings to export yet.', true);
      return;
    }
    const headers = ['Ticket ID', 'Status', 'Date', 'Time', 'Name', 'Phone', 'Email', 'Property Type', 'Service', 'Address', 'Urgency', 'Notes'];
    const rows = bookingsList.map((b) =>
      [b.ticketId, b.status, b.date, b.time, b.name, b.phone, b.email, b.propertyType, b.service, b.address, b.urgency, b.notes]
        .map(csvCell)
        .join(',')
    );
    const csv = '\uFEFF' + [headers.map(csvCell).join(','), ...rows].join('\r\n');
    downloadTextFile(`AMAliman-Bookings-${getManilaTodayIso()}.csv`, csv, 'text/csv;charset=utf-8');
    showAdminBanner(`Exported ${bookingsList.length} bookings to CSV.`);
  });

  // Manual Booking Toggle & Form
  el('toggleManualBookingBtn')?.addEventListener('click', () => {
    el('manualBookingForm')?.classList.toggle('hidden');
  });

  el<HTMLFormElement>('manualBookingForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = clamp(inputVal('mbName'), 120);
    const phone = clamp(inputVal('mbPhone').replace(/[^0-9+\-\s()]/g, ''), 32);
    const service = clamp(inputVal('mbService'), 120);
    const address = clamp(inputVal('mbAddress'), 300);
    const date = clamp(inputVal('mbDate') || getManilaTodayIso(), 32);
    const time = clamp(inputVal('mbTime') || 'Anytime', 64);
    if (!name || phone.length < 7 || !service || !address) {
      showAdminBanner('Fill in Client Name, valid Phone, Service, and Address to add a booking.', true);
      return;
    }
    const ticketId = `AMA-${Math.floor(100000 + Math.random() * 900000)}`;
    const docId = makeDocId(ticketId);
    const path = `bookings/${docId}`;
    try {
      await setDoc(doc(db, 'bookings', docId), {
        ticketId,
        name,
        phone,
        email: clamp(inputVal('mbEmail'), 120).toLowerCase(),
        propertyType: clamp(inputVal('mbProp') || 'Commercial', 60),
        service,
        address,
        urgency: 'Manual Entry',
        date,
        time,
        status: 'Pending',
        notes: '',
        rescheduleFrom: '',
        privacyAcceptedAt: new Date().toISOString(),
        dispatchedAt: '',
        completedAt: '',
        cancelledAt: '',
        statusUpdatedBy: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      el<HTMLFormElement>('manualBookingForm')?.reset();
      el('manualBookingForm')?.classList.add('hidden');
      showAdminBanner(`Added manual booking #${ticketId} to Firestore.`);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  });

  // Past Work Photo drag-and-drop & preview
  const pwPhotoInp = el<HTMLInputElement>('pwPhoto');
  const pwPhotoPreview = el<HTMLImageElement>('pwPhotoPreview');
  const pwDropZone = el('pwPhotoDropZone');
  const previewPastWorkFile = (file: File | undefined): void => {
    if (!file || !pwPhotoPreview) return;
    if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
      showAdminBanner('Please choose a JPG, PNG, WebP, or GIF image.', true);
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      if (typeof ev.target?.result === 'string') {
        pwPhotoPreview.src = ev.target.result;
        pwPhotoPreview.classList.remove('hidden');
      }
    };
    reader.readAsDataURL(file);
  };
  pwPhotoInp?.addEventListener('change', () => {
    previewPastWorkFile(pwPhotoInp.files?.[0]);
  });
  if (pwDropZone) {
    pwDropZone.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      pwDropZone.classList.add('border-emerald-500', 'bg-emerald-50/70');
    });
    pwDropZone.addEventListener('dragleave', () => {
      pwDropZone.classList.remove('border-emerald-500', 'bg-emerald-50/70');
    });
    pwDropZone.addEventListener('drop', (ev) => {
      ev.preventDefault();
      pwDropZone.classList.remove('border-emerald-500', 'bg-emerald-50/70');
      const file = ev.dataTransfer?.files?.[0];
      if (file) {
        if (pwPhotoInp && typeof DataTransfer !== 'undefined') {
          const dt = new DataTransfer();
          dt.items.add(file);
          pwPhotoInp.files = dt.files;
        }
        previewPastWorkFile(file);
      }
    });
  }

  // Past Work Form
  el<HTMLFormElement>('pastWorkForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = clamp(inputVal('pwTitle'), 120);
    const location = clamp(inputVal('pwLocation'), 120);
    const category = clamp(inputVal('pwCategory') || 'Septic Siphoning', 32);
    if (!title || !location) return;
    const docId = makeDocId('PWK');
    const path = `pastWork/${docId}`;
    try {
      await setDoc(doc(db, 'pastWork', docId), {
        title,
        location,
        category,
        date: getManilaTodayIso(),
        summary: '',
        published: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      el<HTMLFormElement>('pastWorkForm')?.reset();
      if (pwPhotoPreview) {
        pwPhotoPreview.src = '';
        pwPhotoPreview.classList.add('hidden');
      }
      const msg = el('pwSavedMsg');
      if (msg) {
        msg.classList.remove('hidden');
        window.setTimeout(() => msg.classList.add('hidden'), 2200);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  });

  // Site Copy & Rates Form (strictly splits public copy from admin-only rates/counters)
  el<HTMLFormElement>('copyForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const publicPayload = {
      badge: clamp(inputVal('copyBadge') || DEFAULT_SETTINGS.badge, 120),
      hotline: clamp(inputVal('copyHotline') || DEFAULT_SETTINGS.hotline, 40),
      updatedAt: serverTimestamp(),
    };
    const internalPayload = {
      resRate: clamp(inputVal('copyResRate') || DEFAULT_SETTINGS.resRate, 120),
      comRate: clamp(inputVal('copyComRate') || DEFAULT_SETTINGS.comRate, 120),
      quoteSeq: siteSettings.quoteSeq || 1,
      billingSeq: siteSettings.billingSeq || 1,
      updatedAt: serverTimestamp(),
    };
    const path = 'siteSettings/public';
    try {
      await Promise.all([
        setDoc(doc(db, 'siteSettings', 'public'), publicPayload),
        setDoc(doc(db, 'siteSettings', 'internal'), internalPayload),
      ]);
      siteSettings = {
        badge: publicPayload.badge,
        hotline: publicPayload.hotline,
        resRate: internalPayload.resRate,
        comRate: internalPayload.comRate,
        quoteSeq: internalPayload.quoteSeq,
        billingSeq: internalPayload.billingSeq,
      };
      const msg = el('copySavedMsg');
      if (msg) {
        msg.textContent = 'Saved to Firestore';
        msg.style.opacity = '1';
        window.setTimeout(() => {
          msg.style.opacity = '0';
        }, 2200);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  });

  // --- Smart Paste & Drag-and-Drop Paperwork Auto-Fill ---
  const dropZone = el('smartPasteDropZone');
  const pasteInput = el<HTMLTextAreaElement>('smartPasteInput');

  const runSmartAutofill = (raw: string, sourceLabel?: string): void => {
    const parsed = parseClientText(raw);
    applyParsedDetailsToPaperwork(parsed, sourceLabel);
  };

  el('runAutofillBtn')?.addEventListener('click', () => {
    if (!pasteInput) return;
    runSmartAutofill(pasteInput.value);
  });

  el('samplePasteBtn')?.addEventListener('click', () => {
    if (!pasteInput) return;
    pasteInput.value = SAMPLE_PASTE_TEXT;
    runSmartAutofill(SAMPLE_PASTE_TEXT, 'Sample Loaded');
  });

  el('clearPasteBtn')?.addEventListener('click', () => {
    if (pasteInput) pasteInput.value = '';
    const statusEl = el('smartPasteStatus');
    if (statusEl) statusEl.classList.add('hidden');
  });

  el('undoAutofillBtn')?.addEventListener('click', () => {
    if (!lastUndoSnapshot) return;
    restoreSnapshot(lastUndoSnapshot);
    lastUndoSnapshot = null;
    el('undoAutofillBtn')?.classList.add('hidden');
    const statusEl = el('smartPasteStatus');
    if (statusEl) {
      statusEl.textContent = 'Reverted to previous paperwork values.';
      statusEl.className = 'text-xs font-semibold text-slate-600';
    }
  });

  pasteInput?.addEventListener('paste', () => {
    // Wait one tick for pasted text to land in textarea, then auto-fill immediately
    window.setTimeout(() => {
      if (pasteInput.value.trim().length >= 8) {
        runSmartAutofill(pasteInput.value, 'Pasted');
      }
    }, 30);
  });

  if (dropZone) {
    const setDragActive = (active: boolean): void => {
      dropZone.classList.toggle('is-dragover', active);
    };

    dropZone.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
      setDragActive(true);
    });
    dropZone.addEventListener('dragleave', () => setDragActive(false));
    dropZone.addEventListener('drop', (ev) => {
      ev.preventDefault();
      setDragActive(false);
      if (!ev.dataTransfer) return;

      const bookingJson = ev.dataTransfer.getData('application/x-amaliman-booking');
      if (bookingJson) {
        try {
          const booking = JSON.parse(bookingJson) as BookingRecord;
          if (pasteInput) {
            pasteInput.value =
              `Client: ${booking.name}\nMobile: ${booking.phone}\nLocation: ${booking.address}\nService: ${booking.service}\nDate: ${booking.date}`;
          }
          hydratePaperworkFromBooking(booking, false);
          return;
        } catch {
          // Fall through to plain text
        }
      }

      const droppedFile = ev.dataTransfer.files?.[0];
      if (droppedFile && /\.(txt|csv|tsv|md)$/i.test(droppedFile.name) && droppedFile.size <= 512 * 1024) {
        droppedFile.text().then((content) => {
          if (content.trim()) {
            if (pasteInput) pasteInput.value = content;
            runSmartAutofill(content, `Dropped ${droppedFile.name}`);
          }
        }).catch(() => {
          showAdminBanner('Could not read dropped text file.', true);
        });
        return;
      }

      const plainText = ev.dataTransfer.getData('text/plain');
      if (plainText && plainText.trim()) {
        if (pasteInput) pasteInput.value = plainText;
        runSmartAutofill(plainText, 'Dropped');
      }
    });
  }

  // Clear Client Fields button
  el('clearClientFieldsBtn')?.addEventListener('click', () => {
    lastUndoSnapshot = captureSnapshot();
    setInputVal('bwCompany', '');
    setInputVal('bwAttention', '');
    setInputVal('bwLocation', '');
    setInputVal('bwProject', '');
    setInputVal('bwRecRep', '');
    activeBookingId = '';
    activeClientPhone = '';
    activeClientEmail = '';
    el('undoAutofillBtn')?.classList.remove('hidden');
    syncPaperwork();
    schedulePaperworkDraftSave();
    el<HTMLInputElement>('bwCompany')?.focus();
  });

  // Smart Auto-Filter Paste on ANY individual Paperwork or Manual Booking input
  const handleSmartInputPaste = (ev: ClipboardEvent, target: HTMLInputElement | HTMLTextAreaElement, scope: 'paperwork' | 'booking'): void => {
    const pasted = ev.clipboardData?.getData('text/plain') || '';
    if (!pasted.trim()) return;
    const qField = target.getAttribute('data-qfield');
    const fieldKey = qField ? `qfield-${qField}` : target.id || '';
    // Do not auto-route multi-field paste when editing multi-line scope/clause textareas
    const allowMulti =
      scope === 'paperwork'
        ? !['bwAccALines', 'bwAccBLines', 'bwAccCLines', 'bwAccMaterials', 'bwAccSafety', 'bwCertBody', 'bwCertPurpose'].includes(fieldKey)
        : true;
    const res = cleanSingleFieldPaste(fieldKey, pasted, allowMulti);

    if (res.mode === 'multi') {
      ev.preventDefault();
      if (scope === 'paperwork') {
        applyParsedDetailsToPaperwork(res.parsed, 'Auto-Filtered Paste');
      } else {
        if (res.parsed.company || res.parsed.attention) setInputVal('mbName', res.parsed.company || res.parsed.attention);
        if (res.parsed.phone) setInputVal('mbPhone', res.parsed.phone);
        if (res.parsed.email) setInputVal('mbEmail', res.parsed.email);
        if (res.parsed.service || res.parsed.project) setInputVal('mbService', res.parsed.service || res.parsed.project);
        if (res.parsed.location) setInputVal('mbAddress', res.parsed.location);
        if (res.parsed.date) setInputVal('mbDate', res.parsed.date);
        showAdminBanner(`Auto-filled booking fields: ${res.parsed.filledFields.join(', ')}`);
      }
      return;
    }

    if (res.cleaned && res.value !== pasted) {
      ev.preventDefault();
      target.value = res.value;
      target.dispatchEvent(new Event('input', { bubbles: true }));
      if (target.id) flashAutofilledInputs([target.id]);
      const statusEl = el('smartPasteStatus');
      if (scope === 'paperwork' && statusEl) {
        statusEl.textContent = `Auto-filtered label/extra words → "${res.value.slice(0, 60)}"`;
        statusEl.className = 'text-xs font-semibold text-emerald-700';
        statusEl.classList.remove('hidden');
      }
    }
  };

  el('panel-billing')?.addEventListener('paste', (ev) => {
    const target = ev.target as HTMLElement | null;
    if (!target || target.id === 'smartPasteInput' || target.id === 'archiveSearchInput') return;
    if ((target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && (target.classList.contains('bw-input') || target.hasAttribute('data-qfield'))) {
      handleSmartInputPaste(ev, target, 'paperwork');
    }
  });

  el('manualBookingForm')?.addEventListener('paste', (ev) => {
    const target = ev.target as HTMLElement | null;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      handleSmartInputPaste(ev, target, 'booking');
    }
  });

  // Direct Inline Paper Editing on #paperworkSheet (plain text only, zero XSS)
  const sheet = el('paperworkSheet');
  if (sheet) {
    sheet.addEventListener('paste', (ev) => {
      const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.paper-edit');
      if (!target) return;
      ev.preventDefault();
      const raw = ev.clipboardData?.getData('text/plain') || '';
      if (!raw) return;
      const syncId = target.getAttribute('data-sync-input') || target.getAttribute('data-sync-date') || target.getAttribute('data-sync-number') || '';
      const qCell = target.getAttribute('data-qcell');
      const fieldKey = qCell ? `qfield-${qCell.split(':')[1]}` : syncId;
      if (fieldKey) {
        const res = cleanSingleFieldPaste(fieldKey, raw, false);
        const textToInsert = res.mode === 'single' ? res.value : raw;
        insertPlainTextAtCursor(textToInsert);
      } else {
        insertPlainTextAtCursor(raw);
      }
      target.dispatchEvent(new Event('input', { bubbles: true }));
    });

    sheet.addEventListener('keydown', (ev) => {
      const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.paper-edit');
      if (!target) return;
      // Enter commits single-line inline fields instead of inserting stray <div> breaks
      const allowNewline =
        target.getAttribute('data-edit-key') === 'q_intro' ||
        target.getAttribute('data-sync-input') === 'bwCertBody' ||
        target.hasAttribute('data-sync-lines');
      if (ev.key === 'Enter' && !allowNewline) {
        ev.preventDefault();
        target.blur();
      }
    });

    sheet.addEventListener('input', (ev) => {
      const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.paper-edit');
      if (!target) return;
      const editKey = target.getAttribute('data-edit-key');
      if (editKey) {
        const text = target.textContent || '';
        if (editKey in defaultPaperTexts && text === defaultPaperTexts[editKey]) {
          delete paperTextOverrides[editKey];
        } else {
          paperTextOverrides[editKey] = text;
        }
        updateResetPaperButton();
        schedulePaperworkDraftSave();
        return;
      }

      const syncId = target.getAttribute('data-sync-input');
      if (syncId) {
        const text = (target.innerText || target.textContent || '').replace(/\r/g, '');
        if (syncId === 'bwRecWords') recWordsManual = text.trim().length > 0;
        setInputVal(syncId, text);
        syncPaperwork();
        schedulePaperworkDraftSave();
        return;
      }

      const syncLinesId = target.getAttribute('data-sync-lines');
      if (syncLinesId) {
        const cleanedLines = (target.innerText || target.textContent || '')
          .split(/\r?\n/)
          .map((l) => l.replace(/^\s*(?:→|->|\d+\.)\s*/, '').trim())
          .filter(Boolean)
          .join('\n');
        setInputVal(syncLinesId, cleanedLines);
        schedulePaperworkDraftSave();
        return;
      }

      const qCell = target.getAttribute('data-qcell');
      if (qCell) {
        const [idxStr, field] = qCell.split(':');
        const idx = Number(idxStr);
        const key = field as keyof ParsedLineItem;
        if (quoteRows[idx] && key) {
          const raw = (target.textContent || '').trim();
          quoteRows[idx][key] = key === 'amount' ? parsePesoAmount(raw) || raw.replace(/[^0-9.]/g, '') || '0' : raw;
          const editorInp = document.querySelector<HTMLInputElement>(`#quoteRowsEditor [data-qrow="${idx}"] [data-qfield="${key}"]`);
          if (editorInp) editorInp.value = quoteRows[idx][key];
          syncPaperwork();
          schedulePaperworkDraftSave();
        }
      }
    });

    sheet.addEventListener(
      'blur',
      (ev) => {
        const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.paper-edit');
        if (!target) return;

        const syncDateId = target.getAttribute('data-sync-date');
        if (syncDateId) {
          const iso = normalizeIsoDate(target.textContent || '');
          if (iso) {
            setInputVal(syncDateId, iso);
            syncPaperwork();
            schedulePaperworkDraftSave();
          }
          return;
        }

        const syncNumId = target.getAttribute('data-sync-number');
        if (syncNumId) {
          const parsedAmt = parsePesoAmount(target.textContent || '');
          if (parsedAmt) {
            setInputVal(syncNumId, parsedAmt);
            if (syncNumId === 'bwRecAmount') recWordsManual = false;
            syncPaperwork();
            schedulePaperworkDraftSave();
          }
          return;
        }

        if (target.hasAttribute('data-qcell') || target.hasAttribute('data-sync-lines')) {
          syncPaperwork();
        }
      },
      true
    );
  }

  el('toggleEditGuidesBtn')?.addEventListener('click', (ev) => {
    const btn = ev.currentTarget as HTMLButtonElement;
    const isOn = el('paperworkSheet')?.classList.toggle('show-edit-guides') ?? false;
    btn.setAttribute('aria-pressed', isOn ? 'true' : 'false');
    btn.textContent = isOn ? 'Hide Spots' : 'Show Spots';
    btn.className = isOn
      ? 'px-2.5 py-1.5 sm:py-1 rounded-full bg-brand-800 text-white text-[11px] font-semibold cursor-pointer'
      : 'px-2.5 py-1.5 sm:py-1 rounded-full border border-sky-300 bg-white hover:bg-sky-100 text-brand-800 text-[11px] font-semibold cursor-pointer';
  });

  el('resetPaperTextBtn')?.addEventListener('click', () => {
    paperTextOverrides = {};
    applyPaperTextOverrides();
    syncPaperwork();
    schedulePaperworkDraftSave();
    showAdminBanner('Restored all paper headings, labels, and terms to defaults.');
  });

  el('bwVatMode')?.addEventListener('change', () => {
    delete paperTextOverrides.q_tf_vat;
    updateResetPaperButton();
  });

  // Save to Firestore Archive & Archive filters
  el('savePaperworkRecordBtn')?.addEventListener('click', () => {
    void saveCurrentPaperworkToFirestore();
  });

  // Mobile Edit vs Preview toggle + Fit Zoom toggle + Sticky Bottom Action Bar (iPhone 13)
  el('mobileModeEditBtn')?.addEventListener('click', () => updateMobilePaperMode('edit'));
  el('mobileModePreviewBtn')?.addEventListener('click', () => updateMobilePaperMode('preview'));
  el('mobileBarToggleBtn')?.addEventListener('click', () => {
    updateMobilePaperMode(mobilePaperMode === 'edit' ? 'preview' : 'edit');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  el('mobileBarSaveBtn')?.addEventListener('click', () => void saveCurrentPaperworkToFirestore());
  el('mobileBarNewBtn')?.addEventListener('click', () => el('newPaperworkBtn')?.click());
  el<HTMLButtonElement>('mobileBarPdfBtn')?.addEventListener('click', function () {
    triggerPdfDownload(this);
  });
  el('toggleFitZoomBtn')?.addEventListener('click', () => {
    fitZoomEnabled = !fitZoomEnabled;
    updatePaperworkScale();
  });
  window.addEventListener('resize', () => {
    updateMobilePaperMode(mobilePaperMode);
    updatePaperworkScale();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) applyFreshTodayDates(false);
  });

  // Quick optional-section clear buttons
  el('clearWarrantyBtn')?.addEventListener('click', () => {
    setInputVal('bwQuoteWarranty', '');
    setCheckVal('bwQuoteWarrantyOn', false);
    syncPaperwork();
    schedulePaperworkDraftSave();
  });
  el('clearAccMatBtn')?.addEventListener('click', () => {
    setInputVal('bwAccMaterials', '');
    syncPaperwork();
    schedulePaperworkDraftSave();
  });
  el('clearAccSafetyBtn')?.addEventListener('click', () => {
    setInputVal('bwAccSafety', '');
    syncPaperwork();
    schedulePaperworkDraftSave();
  });
  el('clearCertPurposeBtn')?.addEventListener('click', () => {
    setInputVal('bwCertPurpose', '');
    syncPaperwork();
    schedulePaperworkDraftSave();
  });

  el('newPaperworkBtn')?.addEventListener('click', () => {
    lastUndoSnapshot = captureSnapshot();
    editingPaperworkId = '';
    activeBookingId = '';
    activeClientPhone = '';
    activeClientEmail = '';
    ['bwRefNumber', 'bwAttention', 'bwCompany', 'bwLocation', 'bwProject', 'bwQuoteDiscount', 'bwRecRep', 'bwRecAmount', 'bwRecQuoted', 'bwRecWords', 'bwRecRef', 'bwRecOther', 'bwRecFor', 'bwRecQtnRef', 'bwCertQty', 'bwCertService', 'bwCertBody'].forEach((id) => setInputVal(id, ''));
    setCheckVal('bwQuoteWarrantyOn', false);
    setCheckVal('bwIncludeHazWaste', false);
    setCheckVal('bwQuoteTermsOn', true);
    setCheckVal('bwShowClientSig', true);
    quoteRows = [{ desc: '', loc: '', qty: '', unit: 'lot', unitDesc: '', amount: '' }];
    beforePhotos.length = 0;
    afterPhotos.length = 0;
    paperTextOverrides = {};
    applyFreshTodayDates(true);
    applyPaperTextOverrides();
    renderQuoteRowsEditor();
    renderPhotoThumbs(beforePhotos, 'beforeThumbs', 'before');
    renderPhotoThumbs(afterPhotos, 'afterThumbs', 'after');
    el('undoAutofillBtn')?.classList.remove('hidden');
    clearPaperworkDraft();
    syncPaperwork();
    showAdminBanner('Started a blank draft with today\'s date (tap Undo to bring back previous details).');
  });

  // Auto-Draft Recovery & Offline Reconnect controls
  el('restoreDraftBtn')?.addEventListener('click', () => {
    try {
      const raw = localStorage.getItem(PAPERWORK_DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { docType?: string; snap?: PaperworkSnapshot };
        if (parsed.snap) {
          restoreSnapshot(parsed.snap);
          if (parsed.docType === 'quotation' || parsed.docType === 'accomplishment' || parsed.docType === 'receipt' || parsed.docType === 'certificate') {
            selectDocTab(parsed.docType);
          }
          draftHydratedThisSession = true;
          el('draftRecoveryBanner')?.classList.add('hidden');
          showAdminBanner('Restored your unsaved paperwork draft.');
        }
      }
    } catch {
      clearPaperworkDraft();
    }
  });

  el('dismissDraftBtn')?.addEventListener('click', () => {
    draftHydratedThisSession = true;
    clearPaperworkDraft();
  });

  el('adminReconnectBtn')?.addEventListener('click', () => {
    if (currentUser) {
      setOfflineBanner(false);
      mountAdminListeners();
      showAdminBanner('Reconnecting live Firestore sync…');
    }
  });

  window.addEventListener('offline', () => {
    setOfflineBanner(true, 'You are currently offline — live dispatch sync will resume automatically once reconnected.');
  });
  window.addEventListener('online', () => {
    if (currentUser) {
      setOfflineBanner(false);
      mountAdminListeners();
    }
  });

  el<HTMLInputElement>('archiveSearchInput')?.addEventListener('input', (e) => {
    archiveSearch = (e.target as HTMLInputElement).value;
    renderPaperworkArchive();
  });

  document.querySelectorAll<HTMLElement>('.archive-filter').forEach((btn) => {
    btn.addEventListener('click', () => {
      archiveFilter = btn.getAttribute('data-archive-filter') || 'all';
      document.querySelectorAll<HTMLElement>('.archive-filter').forEach((b) => {
        const active = b === btn;
        b.className = active
          ? 'archive-filter px-2.5 py-1 rounded-full text-[11px] font-semibold bg-brand-800 text-white cursor-pointer'
          : 'archive-filter px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white text-slate-600 border border-slate-200 cursor-pointer';
      });
      renderPaperworkArchive();
    });
  });

  el('exportArchiveCsvBtn')?.addEventListener('click', () => {
    if (!paperworkList.length) {
      showAdminBanner('No saved paperwork records to export yet.', true);
      return;
    }
    const headers = ['Ref Number', 'Type', 'Status', 'Date', 'Company', 'Attention', 'Phone', 'Email', 'Location', 'Service', 'Total Amount (PHP)'];
    const rows = paperworkList.map((p) =>
      [p.refNumber, p.docType, p.status, p.docDate, p.company, p.attention, p.phone, p.email, p.location, p.service, p.totalAmount]
        .map(csvCell)
        .join(',')
    );
    const csv = '\uFEFF' + [headers.map(csvCell).join(','), ...rows].join('\r\n');
    downloadTextFile(`AMAliman-Paperwork-${getManilaTodayIso()}.csv`, csv, 'text/csv;charset=utf-8');
    showAdminBanner(`Exported ${paperworkList.length} paperwork records to CSV.`);
  });

  el('exportArchiveJsonBtn')?.addEventListener('click', () => {
    const backup = {
      exportedAt: new Date().toISOString(),
      timezone: 'Asia/Manila',
      bookingsCount: bookingsList.length,
      paperworkCount: paperworkList.length,
      bookings: bookingsList,
      paperwork: paperworkList,
      pastWork: pastWorkList,
    };
    downloadTextFile(`AMAliman-FullBackup-${getManilaTodayIso()}.json`, JSON.stringify(backup, null, 2), 'application/json;charset=utf-8');
    showAdminBanner('Downloaded full JSON backup of bookings and paperwork.');
  });

  // Quotation rows & paperwork inputs
  el('addQuoteRowBtn')?.addEventListener('click', () => {
    if (quoteRows.length >= 25) {
      showAdminBanner('Maximum of 25 quotation line items reached.', true);
      return;
    }
    quoteRows.push({ desc: '', loc: '', qty: '1', unit: 'lot', unitDesc: '-', amount: '0' });
    renderQuoteRowsEditor();
    syncPaperwork();
  });

  const processMultiPhotoFiles = async (files: File[], targetArr: string[], thumbId: string, type: 'before' | 'after'): Promise<void> => {
    if (!files.length) return;
    const availableSlots = Math.max(0, MAX_PHOTOS_PER_SECTION - targetArr.length);
    if (availableSlots === 0) {
      showAdminBanner(`Maximum of ${MAX_PHOTOS_PER_SECTION} ${type} photos reached. Clear or remove one first.`, true);
      return;
    }

    const batch = files.slice(0, availableSlots);
    let added = 0;
    let heicCount = 0;
    let rejectedCount = 0;

    for (const file of batch) {
      try {
        const compressed = await compressImageFile(file);
        targetArr.push(compressed);
        added++;
      } catch (err) {
        const code = err instanceof Error ? err.message : '';
        if (code === 'HEIC_UNSUPPORTED') heicCount++;
        else rejectedCount++;
      }
    }

    renderPhotoThumbs(targetArr, thumbId, type);
    syncPaperwork();

    if (heicCount > 0) {
      showAdminBanner('iPhone HEIC photo skipped — please upload JPG/PNG (or set iPhone Camera > Formats to Most Compatible).', true);
    } else if (rejectedCount > 0) {
      showAdminBanner(`Added ${added} photo(s); ${rejectedCount} skipped (only JPG, PNG, WebP, or GIF under 15 MB allowed).`, true);
    } else if (files.length > availableSlots) {
      showAdminBanner(`Added ${added} photo(s) (limit is ${MAX_PHOTOS_PER_SECTION} per section).`);
    }
  };

  const bindMultiPhotoInput = (inputId: string, dropZoneId: string, targetArr: string[], thumbId: string, type: 'before' | 'after'): void => {
    const inp = el<HTMLInputElement>(inputId);
    inp?.addEventListener('change', async () => {
      const files = Array.from(inp.files || []);
      inp.value = '';
      await processMultiPhotoFiles(files, targetArr, thumbId, type);
    });
    const dz = el(dropZoneId);
    if (dz) {
      dz.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        dz.classList.add('ring-2', 'ring-brand-500');
      });
      dz.addEventListener('dragleave', () => {
        dz.classList.remove('ring-2', 'ring-brand-500');
      });
      dz.addEventListener('drop', async (ev) => {
        ev.preventDefault();
        dz.classList.remove('ring-2', 'ring-brand-500');
        const files = Array.from(ev.dataTransfer?.files || []);
        await processMultiPhotoFiles(files, targetArr, thumbId, type);
      });
    }
  };

  bindMultiPhotoInput('bwBeforeInput', 'beforeDropZone', beforePhotos, 'beforeThumbs', 'before');
  bindMultiPhotoInput('bwAfterInput', 'afterDropZone', afterPhotos, 'afterThumbs', 'after');

  el('clearBeforeBtn')?.addEventListener('click', () => {
    beforePhotos.length = 0;
    renderPhotoThumbs(beforePhotos, 'beforeThumbs', 'before');
    syncPaperwork();
  });
  el('clearAfterBtn')?.addEventListener('click', () => {
    afterPhotos.length = 0;
    renderPhotoThumbs(afterPhotos, 'afterThumbs', 'after');
    syncPaperwork();
  });

  el<HTMLInputElement>('bwSigInput')?.addEventListener('change', async (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files && input.files[0];
    if (!file) return;
    if (!ALLOWED_IMAGE_MIMES.has(file.type) || file.size > 5 * 1024 * 1024) {
      showAdminBanner('Signature must be a PNG, JPG, or WebP image under 5 MB.', true);
      input.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      if (typeof ev.target?.result === 'string') {
        try {
          localStorage.setItem(SIG_STORAGE_KEY, ev.target.result);
        } catch {
          showAdminBanner('Signature image was too large for browser storage. Please use a smaller PNG.', true);
        }
      }
      setCheckVal('bwShowSig', true);
      applySignaturePreview();
    };
    reader.readAsDataURL(file);
  });

  el('clearSigBtn')?.addEventListener('click', () => {
    try {
      localStorage.removeItem(SIG_STORAGE_KEY);
    } catch {
      // ignore
    }
    setInputVal('bwSigInput', '');
    applySignaturePreview();
  });

  el('clearCertQtyBtn')?.addEventListener('click', () => {
    setInputVal('bwCertQty', '');
    syncPaperwork();
    schedulePaperworkDraftSave();
  });
  el('fillCertBodyBtn')?.addEventListener('click', () => {
    setInputVal('bwCertBody', buildDefaultCertBodyText());
    syncPaperwork();
    schedulePaperworkDraftSave();
    el<HTMLTextAreaElement>('bwCertBody')?.focus();
  });
  el('clearCertBodyBtn')?.addEventListener('click', () => {
    setInputVal('bwCertBody', '');
    syncPaperwork();
    schedulePaperworkDraftSave();
  });

  el('bwRecWords')?.addEventListener('input', () => {
    recWordsManual = inputVal('bwRecWords').trim().length > 0;
  });
  el('bwRecAmount')?.addEventListener('input', () => {
    recWordsManual = false;
  });

  document.querySelectorAll<HTMLElement>('.bw-input').forEach((node) => {
    node.addEventListener('input', () => {
      syncPaperwork();
      schedulePaperworkDraftSave();
    });
    node.addEventListener('change', () => {
      syncPaperwork();
      schedulePaperworkDraftSave();
    });
  });

  document.querySelectorAll<HTMLElement>('.doc-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const docType = btn.getAttribute('data-doc') as 'quotation' | 'accomplishment' | 'receipt' | 'certificate' | null;
      if (docType) selectDocTab(docType);
    });
  });

  el('printPaperworkBtn')?.addEventListener('click', () => window.print());
  el<HTMLButtonElement>('savePdfPaperworkBtn')?.addEventListener('click', function () {
    triggerPdfDownload(this);
  });
  document.querySelectorAll<HTMLElement>('[data-action="print"]').forEach((b) => {
    b.addEventListener('click', () => window.print());
  });
  document.querySelectorAll<HTMLButtonElement>('[data-action="pdf"]').forEach((b) => {
    b.addEventListener('click', () => triggerPdfDownload(b));
  });
}

// --- Bootstrap ---
function init(): void {
  applyFreshTodayDates(false);
  captureDefaultPaperTexts();
  bindEvents();
  renderQuoteRowsEditor();
  renderPhotoThumbs(beforePhotos, 'beforeThumbs', 'before');
  renderPhotoThumbs(afterPhotos, 'afterThumbs', 'after');
  updateMobilePaperMode('edit');
  syncPaperwork();
  updateResetPaperButton();
  window.requestAnimationFrame(updatePaperworkScale);

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      showAdminGate('');
      return;
    }
    const role = getAdminRole(user.email);
    if (!user.emailVerified || !role) {
      await signOut(auth);
      showAdminGate('Access denied. This account is not authorized.');
      return;
    }
    showAdminWorkspace(user, role);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
