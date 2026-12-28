const ADMIN_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com https://unpkg.com https://apis.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.googleusercontent.com; connect-src 'self' data: blob: https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://unpkg.com https://fonts.googleapis.com https://fonts.gstatic.com; frame-src 'self' blob: data: https://*.firebaseapp.com https://accounts.google.com; child-src 'self' blob: data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

const DEFAULT_NOTIFY_TO = [
  'adrianaliman86@gmail.com',
  'nuevahezekiah00@gmail.com',
  'amalimansiphoning@gmail.com',
];
const DEFAULT_FROM = 'A.M. Aliman Dispatch <dispatch@amalimansiphoning.com>';
const ALLOWED_ORIGINS = new Set([
  'https://amalimansiphoning.com',
  'https://www.amalimansiphoning.com',
]);
const MAX_BODY_BYTES = 8192;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanText(val, maxLen) {
  return String(val ?? '')
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function normalizeEmail(raw) {
  const s = String(raw ?? '').trim().slice(0, 120);
  if (!s) return '';
  if (/[\r\n\s,;<>]/.test(s)) return null;
  return /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/.test(s) ? s.toLowerCase() : null;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function readBoundedText(request, maxBytes) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > maxBytes) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(merged);
}

// shortcut: best-effort per-POP Cache API limit (5/10min/IP); add Turnstile or KV limiter if spam ever occurs
async function isRateLimited(request) {
  const cache = globalThis.caches?.default;
  if (!cache) return false;
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const bucket = Math.floor(Date.now() / 600000);
  const key = new Request(`https://rate.internal/notify/${encodeURIComponent(ip)}/${bucket}`);
  const hit = await cache.match(key);
  const count = hit ? Number(await hit.text()) || 0 : 0;
  if (count >= 5) return true;
  await cache.put(
    key,
    new Response(String(count + 1), {
      headers: { 'Cache-Control': 'max-age=600' },
    })
  );
  return false;
}

function buildBookingRowsHtml(b) {
  const rows = [
    ['Client Name', b.name, '#0f172a'],
    ['Mobile', b.phone, '#059669'],
    ...(b.email ? [['Email', b.email, '#2563eb']] : []),
    ['Property', b.propertyType, '#0f172a'],
    ['Service', b.service, '#028090'],
    ['Address', b.address, '#0f172a'],
    ['Urgency', b.urgency, '#d97706'],
    ['Schedule', `${b.date} @ ${b.time}`, '#0f172a'],
  ];
  return rows
    .map(
      ([label, val, color]) =>
        `<tr><td style="padding:8px 12px 8px 0;color:#64748b;width:110px;vertical-align:top;">${escapeHtml(label)}</td><td style="padding:8px 0;font-weight:700;color:${color};">${escapeHtml(val)}</td></tr>`
    )
    .join('');
}

function buildBookingRowsText(b) {
  return [
    `Client Name: ${b.name}`,
    `Mobile: ${b.phone}`,
    ...(b.email ? [`Email: ${b.email}`] : []),
    `Property: ${b.propertyType}`,
    `Service: ${b.service}`,
    `Address: ${b.address}`,
    `Urgency: ${b.urgency}`,
    `Schedule: ${b.date} @ ${b.time}`,
  ];
}

function buildAdminEmail(b) {
  const waPhone = b.phoneDigits.startsWith('0') ? `63${b.phoneDigits.slice(1)}` : b.phoneDigits;
  const subject = `NEW BOOKING #${b.ticketId}: ${b.service} - ${b.address}`.slice(0, 160);
  const text = [
    `URGENT DISPATCH ALERT — New Booking Confirmed!`,
    `Ticket #${b.ticketId} - Saved to Dispatch Dashboard`,
    '',
    ...buildBookingRowsText(b),
    '',
    `Call Client Now: tel:${b.phoneDigits}`,
    `Message on WhatsApp: https://wa.me/${waPhone}`,
  ].join('\n');
  const html =
    `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;border:2px solid #f77f00;border-radius:16px;overflow:hidden;background:#ffffff;">` +
    `<div style="background:#0b2545;color:#ffffff;padding:22px 20px;text-align:center;">` +
    `<div style="font-size:12px;font-weight:700;letter-spacing:1px;color:#fbbf24;text-transform:uppercase;">URGENT DISPATCH ALERT</div>` +
    `<h2 style="margin:6px 0 0;font-size:22px;color:#ffffff;">New Booking Confirmed!</h2>` +
    `<p style="margin:6px 0 0;font-size:13px;color:#cbd5e1;">Ticket <strong style="color:#ffffff;">#${escapeHtml(b.ticketId)}</strong> - Saved to Dispatch Dashboard</p>` +
    `</div>` +
    `<div style="padding:20px 24px 24px;background:#ffffff;color:#1e293b;">` +
    `<table style="width:100%;border-collapse:collapse;font-size:14px;">${buildBookingRowsHtml(b)}</table>` +
    `<div style="margin-top:22px;text-align:center;">` +
    `<a href="tel:${escapeHtml(b.phoneDigits)}" style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:700;font-size:13px;margin:4px;">Call Client Now</a>` +
    `<a href="https://wa.me/${escapeHtml(waPhone)}" style="display:inline-block;background:#0b2545;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:700;font-size:13px;margin:4px;">Message on WhatsApp</a>` +
    `</div></div></div>`;
  return { subject, text, html };
}

function toBase64UrlUtf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function buildClientEmail(b) {
  const prefill = toBase64UrlUtf8(JSON.stringify({
    t: b.ticketId,
    n: b.name,
    p: b.phone,
    e: b.email || '',
    pr: b.propertyType,
    s: b.service,
    a: b.baseAddress || b.address,
    l: b.landmark || '',
    d: b.date,
    tm: b.time,
  }));
  const callUrl = 'https://amalimansiphoning.com/?call=1#hotline';
  const reschedUrl = `https://amalimansiphoning.com/?reschedule=${encodeURIComponent(b.ticketId)}#reschedule=${prefill}`;
  const subject = `Booking Confirmed #${b.ticketId} - A.M. Aliman Services`;
  const text = [
    `A.M. ALIMAN DISPATCH CONFIRMATION — Booking Confirmed!`,
    `Ticket #${b.ticketId} - Our team has received your request`,
    '',
    ...buildBookingRowsText(b),
    '',
    `Call Dispatcher (24/7 Hotline): ${callUrl}`,
    `Phone: 0949-977-7000 (Smart) | 0955-116-8000 (Globe / Viber)`,
    `Reschedule Slot: ${reschedUrl}`,
  ].join('\n');
  const html =
    `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;border:2px solid #f77f00;border-radius:16px;overflow:hidden;background:#ffffff;">` +
    `<div style="background:#0b2545;color:#ffffff;padding:22px 20px;text-align:center;">` +
    `<div style="font-size:12px;font-weight:700;letter-spacing:1px;color:#fbbf24;text-transform:uppercase;">A.M. ALIMAN DISPATCH CONFIRMATION</div>` +
    `<h2 style="margin:6px 0 0;font-size:22px;color:#ffffff;">Booking Confirmed!</h2>` +
    `<p style="margin:6px 0 0;font-size:13px;color:#cbd5e1;">Ticket <strong style="color:#ffffff;">#${escapeHtml(b.ticketId)}</strong> - Our team has received your request</p>` +
    `</div>` +
    `<div style="padding:20px 24px 24px;background:#ffffff;color:#1e293b;">` +
    `<table style="width:100%;border-collapse:collapse;font-size:14px;">${buildBookingRowsHtml(b)}</table>` +
    `<div style="margin-top:22px;text-align:center;">` +
    `<a href="${callUrl}" style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:700;font-size:13px;margin:4px;">Call Dispatcher</a>` +
    `<a href="${reschedUrl}" style="display:inline-block;background:#0b2545;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:700;font-size:13px;margin:4px;">Reschedule Slot</a>` +
    `</div></div></div>`;
  return { subject, text, html };
}

async function sendResend(apiKey, payload) {
  return fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
}

async function handleNotifyBooking(request, env) {
  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  }
  const origin = request.headers.get('Origin') || '';
  if (!origin || !ALLOWED_ORIGINS.has(origin.toLowerCase())) {
    return jsonResponse({ ok: false, error: 'Forbidden' }, 403);
  }
  if (!env.RESEND_API_KEY) {
    console.error(JSON.stringify({ event: 'notify_missing_key' }));
    return jsonResponse({ ok: false, error: 'Email notifications are not configured yet.' }, 503);
  }
  if (await isRateLimited(request)) {
    return jsonResponse({ ok: false, error: 'Too many requests' }, 429);
  }
  const raw = await readBoundedText(request, MAX_BODY_BYTES);
  if (raw === null) {
    return jsonResponse({ ok: false, error: 'Payload too large' }, 413);
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON' }, 400);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return jsonResponse({ ok: false, error: 'Invalid payload' }, 400);
  }
  if (data.website) {
    return jsonResponse({ ok: true, skipped: true });
  }

  const email = normalizeEmail(data.email);
  const name = cleanText(data.name, 100);
  const phone = cleanText(data.phone, 24);
  const phoneDigits = phone.replace(/\D/g, '');
  const service = cleanText(data.service, 100);
  const address = cleanText(data.address, 280);
  const ticketId = cleanText(data.ticketId, 40).replace(/[^A-Za-z0-9-]/g, '');

  if (
    email === null ||
    name.length < 2 ||
    phoneDigits.length < 10 ||
    phoneDigits.length > 13 ||
    !service ||
    address.length < 4 ||
    !ticketId
  ) {
    return jsonResponse({ ok: false, error: 'Invalid booking fields' }, 400);
  }

  const booking = {
    ticketId,
    name,
    phone,
    phoneDigits,
    email,
    propertyType: cleanText(data.propertyType || 'Residential', 40),
    service,
    address,
    baseAddress: cleanText(data.baseAddress || address, 220),
    landmark: cleanText(data.landmark || '', 120),
    urgency: cleanText(data.urgency || 'Scheduled Dispatch', 60),
    date: cleanText(data.date, 32),
    time: cleanText(data.time, 64),
  };

  const toList = (env.NOTIFY_TO ? String(env.NOTIFY_TO).split(',') : DEFAULT_NOTIFY_TO)
    .map((e) => normalizeEmail(e))
    .filter((e) => Boolean(e));
  if (!toList.length) {
    console.error(JSON.stringify({ event: 'notify_no_recipients' }));
    return jsonResponse({ ok: false, error: 'No recipients configured' }, 503);
  }
  const fromAddress = cleanText(env.RESEND_FROM || DEFAULT_FROM, 120);
  const adminMail = buildAdminEmail(booking);

  try {
    const adminRes = await sendResend(env.RESEND_API_KEY, {
      from: fromAddress,
      to: toList,
      reply_to: booking.email || 'amalimansiphoning@gmail.com',
      subject: adminMail.subject,
      html: adminMail.html,
      text: adminMail.text,
    });
    if (!adminRes.ok) {
      console.error(JSON.stringify({ event: 'resend_admin_error', status: adminRes.status }));
      return jsonResponse({ ok: false, error: 'Email delivery failed' }, 502);
    }

    let clientSent = false;
    if (booking.email) {
      try {
        const clientMail = buildClientEmail(booking);
        const clientRes = await sendResend(env.RESEND_API_KEY, {
          from: fromAddress,
          to: [booking.email],
          reply_to: 'amalimansiphoning@gmail.com',
          subject: clientMail.subject,
          html: clientMail.html,
          text: clientMail.text,
        });
        clientSent = clientRes.ok;
        if (!clientRes.ok) {
          console.error(JSON.stringify({ event: 'resend_client_error', status: clientRes.status }));
        }
      } catch {
        console.error(JSON.stringify({ event: 'resend_client_exception' }));
      }
    }

    return jsonResponse({ ok: true, ticketId: booking.ticketId, recipients: toList.length, clientSent });
  } catch {
    console.error(JSON.stringify({ event: 'resend_network_error' }));
    return jsonResponse({ ok: false, error: 'Email delivery failed' }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();
    let path = url.pathname.toLowerCase();
    try {
      path = decodeURIComponent(path);
    } catch {
      return new Response('Bad Request', { status: 400 });
    }
    path = path.replace(/\/{2,}/g, '/');

    if (host !== 'ops.amalimansiphoning.com' && path === '/api/notify-booking') {
      return handleNotifyBooking(request, env);
    }

    if (host === 'ops.amalimansiphoning.com') {
      if (path === '/ops' || path === '/ops/' || path === '/ops/index.html' || path === '/admin' || path === '/admin.html') {
        return Response.redirect(`${url.origin}/`, 302);
      }
      const targetUrl = new URL(request.url);
      if (path === '/' || path === '/index.html') {
        // Fetch '/ops/' (not '/ops/index.html') so Cloudflare Assets returns 200 directly without a 307 redirect
        targetUrl.pathname = '/ops/';
      } else if (path === '/assets/dist/admin-app.js') {
        targetUrl.pathname = '/ops/admin-app.js';
      } else if (!path.startsWith('/assets/')) {
        return new Response('Not Found', { status: 404 });
      }
      const res = await env.ASSETS.fetch(new Request(targetUrl, request));
      const headers = new Headers(res.headers);
      headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      headers.set('X-Robots-Tag', 'noindex, nofollow');
      headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
      headers.set('Content-Security-Policy', ADMIN_CSP);
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    }

    if (
      path === '/admin' ||
      path === '/admin.html' ||
      path.startsWith('/admin/') ||
      path === '/ops' ||
      path.startsWith('/ops/') ||
      path === '/assets/owner-signature.png'
    ) {
      return new Response('Not Found', { status: 404 });
    }

    return env.ASSETS.fetch(request);
  },
};
