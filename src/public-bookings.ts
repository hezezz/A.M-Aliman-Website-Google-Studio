import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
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

function clamp(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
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
  const ticketId = clamp(input.ticketId, 40).toUpperCase().replace(/[^A-Z0-9-]/g, '') || `AMA-${Date.now().toString().slice(-6)}`;
  const docId = makeDocId(ticketId);
  const path = `bookings/${docId}`;

  const payload = {
    ticketId,
    name: clamp(input.name, 120),
    phone: clamp(input.phone, 32),
    email: clamp(input.email || '', 120).toLowerCase(),
    propertyType: clamp(input.propertyType || 'Residential', 60),
    service: clamp(input.service || 'Septic Tank Siphoning', 120),
    address: clamp(input.address, 300),
    urgency: clamp(input.urgency || 'Scheduled', 80),
    date: clamp(input.date || getManilaTodayIso(), 32),
    time: clamp(input.time || 'Anytime', 64),
    status: 'Pending' as const,
    notes: '',
    rescheduleFrom: clamp(input.rescheduleFrom || '', 40),
    privacyAcceptedAt: clamp(input.privacyAcceptedAt || new Date().toISOString(), 64),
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
    };
  }
}

window.AMAlimanFirebase = {
  createBooking,
};

testConnection();
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    void syncPublicSiteSettings();
  });
} else {
  void syncPublicSiteSettings();
}
