import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

// Baseline security headers for all responses (iframe-compatible for preview environments)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  next();
});

// Configurable hidden admin route slug (defaults to an unguessable path; override via ADMIN_ROUTE_SLUG secret)
const rawAdminSlug = (process.env.ADMIN_ROUTE_SLUG || 'ops-portal-aliman-8x4k').trim();
const safeAdminSlug =
  rawAdminSlug
    .replace(/^[/.]+|[/.]+$/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .replace(/\.{2,}/g, '.') || 'ops-portal-aliman-8x4k';
const adminPath = `/${safeAdminSlug}`;

const BLOCKED_FILES = new Set([
  '/admin',
  '/admin.html',
  '/preview',
  '/preview.html',
  '/server.js',
  '/package.json',
  '/package-lock.json',
  '/bun.lock',
  '/metadata.json',
  '/tsconfig.json',
  '/eslint.config.mjs',
  '/firebase-applet-config.json',
  '/firebase-blueprint.json',
  '/firestore.rules',
  '/draft_firestore.rules',
  '/security_spec.md',
  '/google-apps-script.js',
  '/vercel.json',
  '/wrangler.jsonc',
  '/worker.js',
  '/ops',
  '/_headers',
]);

// Serve the hidden admin workspace ONLY at the configured secret route
app.get([adminPath, `${adminPath}/`], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.sendFile(path.join(__dirname, 'admin.html'));
});

// Localhost-only PDF auto-save into OneDrive A.M Aliman Docs folders (allowlisted, traversal-guarded)
const DOCS_ROOT = process.env.LOCAL_DOCS_ROOT || 'C:\\Users\\nueva\\OneDrive\\Documents\\A.M Aliman Docs';
const FOLDER_MAP = {
  quotation: 'Quotations',
  accomplishment: 'Accomplishment Report',
  receipt: 'Acknowledgment Receipt',
  certificate: 'Certificate',
};
app.post('/api/local/save-pdf', express.raw({ type: 'application/pdf', limit: '25mb' }), (req, res) => {
  const host = String(req.hostname || '').toLowerCase();
  if (host !== 'localhost' && host !== '127.0.0.1' && host !== '::1') {
    return res.status(404).type('text/plain').send('Not Found');
  }
  const docType = String(req.headers['x-doc-type'] || '').trim().toLowerCase();
  const subfolder = FOLDER_MAP[docType];
  if (!subfolder) return res.status(400).json({ ok: false, error: 'Unknown document type' });
  let rawName = 'Document.pdf';
  try {
    rawName = decodeURIComponent(String(req.headers['x-file-name'] || 'Document.pdf'));
  } catch {
    // keep default
  }
  let safeName = rawName
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
  if (!safeName) safeName = 'Document';
  if (!/\.pdf$/i.test(safeName)) safeName += '.pdf';
  safeName = safeName.slice(0, 140);

  const targetDir = path.join(DOCS_ROOT, subfolder);
  const targetPath = path.join(targetDir, safeName);
  if (!path.resolve(targetPath).startsWith(path.resolve(DOCS_ROOT) + path.sep)) {
    return res.status(403).json({ ok: false, error: 'Invalid target path' });
  }
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ ok: false, error: 'Empty PDF payload' });
  }
  try {
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(targetPath, req.body);
    return res.json({ ok: true, folder: subfolder, filename: safeName });
  } catch {
    return res.status(500).json({ ok: false, error: 'Failed to save PDF' });
  }
});

// Block direct /admin discovery, dev previews, internal configs, rules, reference attachments, social assets, and source files with 404
app.use((req, res, next) => {
  const normalized = path.posix.normalize(req.path).replace(/\/+$/, '') || '/';
  const lower = normalized.toLowerCase();
  if (
    BLOCKED_FILES.has(lower) ||
    lower.endsWith('.md') ||
    lower.startsWith('/admin/') ||
    lower.startsWith('/ops/') ||
    lower.startsWith('/public') ||
    lower.startsWith('/social-media') ||
    lower.startsWith('/node_modules') ||
    lower.startsWith('/src') ||
    lower.startsWith('/.')
  ) {
    return res.status(404).type('text/plain').send('Not Found');
  }
  next();
});

app.use(
  express.static(__dirname, {
    extensions: ['html'],
    dotfiles: 'ignore',
    etag: true,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      }
    },
  })
);

app.use((_req, res) => {
  res.status(404).type('text/plain').send('Not Found');
});

app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://${HOST}:${PORT}`);
});
