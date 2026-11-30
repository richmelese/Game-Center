// Production static file server for the built SPA (npm run build && npm run serve).
// Vite only builds static files — it has no request-time header hook like next.config.ts's
// headers() did, so the same security headers are applied here instead, at serve time.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const DIST = join(ROOT, 'dist');

// Read the same .env the build used (VITE_API_URL, VITE_GAMES_BASE_URL, FRAME_ANCESTORS),
// so the security headers name the real API/games hosts instead of the localhost defaults.
// Variables already set in the environment win. Needs Node 20.12+; skipped if no .env.
try {
  process.loadEnvFile(join(ROOT, '.env'));
} catch {
  /* no .env file, or an older Node without loadEnvFile — keep the environment as is */
}
const PORT = Number(process.env.PORT) || 3000;
const isDev = process.env.NODE_ENV !== 'production';

const apiOrigin = new URL(process.env.VITE_API_URL ?? 'http://localhost:4000/api').origin;
const gamesOrigin = new URL(process.env.VITE_GAMES_BASE_URL ?? 'http://localhost:8642').origin;

// Who may show this site inside a frame. 'none' blocks clickjacking, but a host app that
// embeds the page (e.g. a SuperApp H5 container) needs its origin listed here, space-separated.
const frameAncestors = process.env.FRAME_ANCESTORS?.trim() || "'none'";

/**
 * Content-Security-Policy: scripts and styles only from this site, API calls only to the
 * teleGame API, game frames and pictures only from the game suppliers, and the site itself
 * can only be framed by FRAME_ANCESTORS (clickjacking).
 */
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'", // Tailwind-generated inline styles (transform/background etc.)
  `img-src 'self' data: blob: ${gamesOrigin}`,
  "font-src 'self' data:",
  `connect-src 'self' ${apiOrigin}`,
  `frame-src https://muen-web.tmofamily.com ${gamesOrigin}`,
  `frame-ancestors ${frameAncestors}`,
  "form-action 'self'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ');

const SECURITY_HEADERS = {
  'Content-Security-Policy': csp,
  // the old header only knows DENY/SAMEORIGIN; frame-ancestors above replaces it when set
  ...(frameAncestors === "'none'" ? { 'X-Frame-Options': 'DENY' } : {}),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  // only takes effect when served over HTTPS
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

createServer(async (req, res) => {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(key, value);

  const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
  const safePath = normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = join(DIST, safePath);

  // index.html must always be re-checked, or a WebView (e.g. the telebirr SuperApp) keeps
  // running an old build; the hashed files under /assets/ never change, so cache them hard.
  const NO_CACHE = 'no-cache, must-revalidate';
  const cacheFor = (p) =>
    p.startsWith(join(DIST, 'assets')) ? 'public, max-age=31536000, immutable' : NO_CACHE;

  try {
    let body = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream',
      'Cache-Control': cacheFor(filePath),
    });
    res.end(body);
  } catch {
    // client-side routing: unknown paths fall back to index.html
    try {
      const body = await readFile(join(DIST, 'index.html'));
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': NO_CACHE });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  }
}).listen(PORT, () => {
  console.log(`Game Center serving dist/ on http://localhost:${PORT}${isDev ? ' (NODE_ENV is not production)' : ''}`);
});
