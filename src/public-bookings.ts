import { collection, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, testConnection } from './firebase';

export interface PublicBookingInput {
  ticketId: string;
  name: string;
  phone: string;
  email?: string;
  propertyType: string;
  service: string;
  address: string;
  urgency: string;
  date: string;
  time: string;
  rescheduleFrom?: string;
  privacyAcceptedAt?: string;
}

export interface PublicPastWorkItem {
  id: string;
  title: string;
  location: string;
  category: string;
  summary: string;
  photoUrl: string;
}

function clamp(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function sanitizePhone(val: unknown): string {
  return String(val ?? '')
    .replace(/[^0-9+\-\s()]/g, '')
    .trim()
    .slice(0, 32);
}

function isSafeImagePath(url: string): boolean {
  if (!url) return false;
  return /^https:\/\/[a-zA-Z0-9._\-/%?=&+:~]+$/.test(url) || /^assets\/[a-zA-Z0-9._\-/]+$/.test(url);
}

function makeDocId(ticketId: string): string {
  const cleanTicket = ticketId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'AMA';
  const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${cleanTicket}-${suffix}`;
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

export async function createBooking(input: PublicBookingInput): Promise<{ id: string; ticketId: string }> {
  const ticketId =
    clamp(input.ticketId, 40)
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '') || `AMA-${Date.now().toString().slice(-6)}`;
  const docId = makeDocId(ticketId);
  const path = `bookings/${docId}`;

  const payload = {
    ticketId,
    name: clamp(input.name, 120),
    phone: sanitizePhone(input.phone),
    email: clamp(input.email || '', 120).toLowerCase(),
    propertyType: clamp(input.propertyType || 'Residential', 60),
    service: clamp(input.service || 'Septic Tank Siphoning', 120),
    address: clamp(input.address, 300),
    urgency: clamp(input.urgency || 'Urgent Emergency (Today ASAP)', 80),
    date: clamp(input.date || getManilaTodayIso(), 32),
    time: clamp(input.time || 'ASAP', 64),
    status: 'Pending' as const,
    notes: '',
    rescheduleFrom: clamp(input.rescheduleFrom || '', 40),
    privacyAcceptedAt: clamp(input.privacyAcceptedAt || new Date().toISOString(), 64),
    dispatchedAt: '',
    completedAt: '',
    cancelledAt: '',
    statusUpdatedBy: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'bookings', docId), payload);
    return { id: docId, ticketId };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchPublishedPastWork(): Promise<PublicPastWorkItem[]> {
  try {
    const q = query(collection(db, 'pastWork'), where('published', '==', true), limit(20));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawUrl = typeof data.photoUrl === 'string' ? data.photoUrl.trim() : '';
        return {
          id: d.id,
          title: clamp(data.title, 120),
          location: clamp(data.location, 120),
          category: clamp(data.category, 40),
          summary: clamp(data.summary, 300),
          photoUrl: isSafeImagePath(rawUrl) ? rawUrl : '',
        };
      })
      .filter((item) => item.title && item.photoUrl);
  } catch {
    return [];
  }
}

async function syncPublicSiteSettings(): Promise<void> {
  try {
    const snap = await getDoc(doc(db, 'siteSettings', 'public'));
    if (!snap.exists()) return;
    const data = snap.data() as Record<string, unknown>;
    const badgeText = typeof data.badge === 'string' ? data.badge.trim() : '';
    if (badgeText) {
      const badgeEl = document.getElementById('liveHeroBadgeText');
      if (badgeEl) badgeEl.textContent = badgeText;
    }
  } catch {
    // Public siteSettings document may not be initialized yet; keep default static copy
  }
}

declare global {
  interface Window {
    AMAlimanFirebase?: {
      createBooking: typeof createBooking;
      fetchPublishedPastWork: typeof fetchPublishedPastWork;
    };
  }
}

window.AMAlimanFirebase = {
  createBooking,
  fetchPublishedPastWork,
};

testConnection();
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    void syncPublicSiteSettings();
  });
} else {
  void syncPublicSiteSettings();
}
