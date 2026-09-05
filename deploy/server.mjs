// Dependency-free static server with one dynamic trick nginx could not do:
// injecting per-validator Open Graph tags when a shared /validator/:id link is
// unfurled by Twitter, Telegram, Discord and friends. Everything else behaves
// like the nginx setup it replaces: immutable hashed assets that genuinely 404,
// an SPA fallback for client-side routes, and the same security headers.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderValidatorCard } from './og-image.mjs';

const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const PORT = Number(process.env.PORT || 8080);
// Used only to point mix-page OG tags at the profile API's generated card.
const PROFILE_API_ORIGIN = process.env.PROFILE_API_ORIGIN;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.woff2': 'font/woff2',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
};

// Account ids are lowercase hostnames; anything else is treated as no profile.
const ACCOUNT_ID_PATTERN = /^[a-z\d_.-]{2,64}$/;
const MAINNET_RPC_URL = 'https://free.rpc.fastnear.com';
// An epoch is roughly 12 hours; refreshing every 10 minutes keeps the set close
// to current without putting the unfurl path on the critical path of an RPC.
const VALIDATOR_SET_TTL_MS = 10 * 60 * 1000;
let validatorSet = { ids: null, fetchedAt: 0, inFlight: null };

/**
 * The set of account ids that are actually current mainnet validators.
 *
 * Without this, /validator/:id and /og/:id.png answered for any syntactically
 * valid account id: `totally.fake.account.near` unfurled with a real-looking
 * card and the copy "Meet totally.fake.account.near: live performance,
 * estimated net APY after fees, and instant staking". A share link is the one
 * surface people judge before they click, so it must not vouch for an account
 * that does not stake.
 *
 * Failing open is deliberate. If the RPC is unreachable we return null and the
 * caller serves the page as before — a stale allowlist must never take down
 * every share link on the site.
 */
async function currentValidatorIds() {
  const now = Date.now();
  if (validatorSet.ids && now - validatorSet.fetchedAt < VALIDATOR_SET_TTL_MS) return validatorSet.ids;
  if (validatorSet.inFlight) return validatorSet.inFlight;

  validatorSet.inFlight = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5_000);
    try {
      const response = await fetch(MAINNET_RPC_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'og', method: 'validators', params: [null] }),
        signal: controller.signal,
      });
      const payload = await response.json();
      const current = payload?.result?.current_validators;
      if (!Array.isArray(current) || current.length === 0) return validatorSet.ids;
      const ids = new Set(current.map((validator) => validator.account_id));
      validatorSet = { ids, fetchedAt: Date.now(), inFlight: null };
      return ids;
    } catch {
      return validatorSet.ids;
    } finally {
      clearTimeout(timeout);
      validatorSet.inFlight = null;
    }
  })();
  return validatorSet.inFlight;
}

async function isKnownValidator(accountId) {
  const ids = await currentValidatorIds();
  return ids === null || ids.has(accountId);
}
const VALIDATOR_PATH = /^\/validator\/([^/]+)\/?$/;
const MIX_PATH = /^\/mix\/([a-f\d]{4,32})\/?$/;
const OG_IMAGE_PATH = /^\/og\/([a-z\d_.-]{2,64})\.png$/;

// Generated cards are deterministic per account — render each once, then reuse.
const ogImageCache = new Map();

function requestOrigin(request) {
  const proto = (request.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = request.headers['x-forwarded-host'] || request.headers.host || 'localhost';
  return `${proto}://${host}`;
}

let shellHtml;
async function loadShell() {
  if (!shellHtml) shellHtml = await readFile(path.join(DIST, 'index.html'), 'utf8');
  return shellHtml;
}

/** Replaces an existing meta tag carrying the key, or appends one before </head>. */
function upsertMeta(html, keyAttribute, keyValue, replacement) {
  const pattern = new RegExp(`<meta[^>]*\\s${keyAttribute}=["']${keyValue}["'][^>]*>`, 'i');
  return pattern.test(html) ? html.replace(pattern, replacement) : html.replace('</head>', `${replacement}\n  </head>`);
}

/**
 * The title/description/url are swapped for the validator, and the image gets
 * a per-account generated card (absolute URL — crawlers require one).
 */
function injectValidatorMeta(html, accountId, origin) {
  const escaped = accountId.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
  const url = `${origin}/validator/${encodeURIComponent(accountId)}`;
  const image = `${origin}/og/${encodeURIComponent(accountId)}.png`;
  const alt = `NearStake card for ${escaped}.`;
  let output = html;
  output = upsertMeta(output, 'property', 'og:url', `<meta property="og:url" content="${url}" />`);
  output = upsertMeta(output, 'property', 'og:title', `<meta property="og:title" content="${escaped} on NearStake" />`);
  output = upsertMeta(output, 'property', 'og:description', `<meta property="og:description" content="Meet ${escaped}: live performance, estimated net APY after fees, and instant staking — self-custodial, your wallet signs every stake." />`);
  output = upsertMeta(output, 'property', 'og:image', `<meta property="og:image" content="${image}" />`);
  output = upsertMeta(output, 'property', 'og:image:alt', `<meta property="og:image:alt" content="${alt}" />`);
  output = upsertMeta(output, 'name', 'twitter:title', `<meta name="twitter:title" content="${escaped} on NearStake" />`);
  output = upsertMeta(output, 'name', 'twitter:description', `<meta name="twitter:description" content="Live stats, est. net APY after fees, and instant staking for ${escaped}." />`);
  output = upsertMeta(output, 'name', 'twitter:image', `<meta name="twitter:image" content="${image}" />`);
  output = upsertMeta(output, 'rel', 'canonical', `<link rel="canonical" href="${url}" />`);
  return output;
}

/** Mix pages get their OG image from the profile API's generated card. */
function injectMixMeta(html, mixId, origin) {
  const url = `${origin}/mix/${mixId}`;
  let output = html;
  output = upsertMeta(output, 'property', 'og:url', `<meta property="og:url" content="${url}" />`);
  output = upsertMeta(output, 'property', 'og:title', `<meta property="og:title" content="A NEAR mix worth copying" />`);
  output = upsertMeta(output, 'property', 'og:description', `<meta property="og:description" content="A hand-picked, diversification-first NEAR staking mix — pools, weights and estimated net APY after fees. Make it yours in one tap." />`);
  if (PROFILE_API_ORIGIN) {
    const image = `${PROFILE_API_ORIGIN}/v1/mixes/${mixId}/og.png`;
    output = upsertMeta(output, 'property', 'og:image', `<meta property="og:image" content="${image}" />`);
    output = upsertMeta(output, 'name', 'twitter:image', `<meta name="twitter:image" content="${image}" />`);
  }
  output = upsertMeta(output, 'rel', 'canonical', `<link rel="canonical" href="${url}" />`);
  return output;
}

function send(response, status, body, headers) {
  response.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  response.end(body);
}

async function sendFile(response, filePath, cacheControl) {
  try {
    const body = await readFile(filePath);
    send(response, 200, body, {
      'Content-Type': CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': cacheControl,
    });
  } catch {
    send(response, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
  }
}

async function resolveStatic(urlPath) {
  const safePath = path.normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(DIST, safePath);
  if (!filePath.startsWith(DIST)) return undefined;
  try {
    const info = await stat(filePath);
    if (info.isFile()) return filePath;
  } catch {
    // Falls through to the SPA branch.
  }
  return undefined;
}

const server = createServer(async (request, response) => {
  const urlPath = new URL(request.url || '/', 'http://localhost').pathname;

  if (urlPath === '/healthz') {
    send(response, 200, 'ok\n', { 'Content-Type': 'text/plain; charset=utf-8' });
    return;
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    send(response, 405, 'Method not allowed', { 'Content-Type': 'text/plain; charset=utf-8' });
    return;
  }

  // Hashed build output must 404 when it is genuinely missing — falling back to
  // index.html would serve HTML under a .js URL cached for a year.
  if (urlPath.startsWith('/assets/')) {
    await sendFile(response, path.join(DIST, urlPath.slice(1)), 'public, max-age=31536000, immutable');
    return;
  }

  const ogImage = OG_IMAGE_PATH.exec(urlPath);
  if (ogImage) {
    const accountId = ogImage[1];
    if (!await isKnownValidator(accountId)) {
      send(response, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
      return;
    }
    let card = ogImageCache.get(accountId);
    if (!card) {
      card = renderValidatorCard(accountId);
      ogImageCache.set(accountId, card);
    }
    send(response, 200, card, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
    return;
  }

  // Anything else under /og/ has no image behind it — 404, never the app shell.
  if (urlPath.startsWith('/og/')) {
    send(response, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    return;
  }

  const sharedValidator = VALIDATOR_PATH.exec(urlPath);
  if (sharedValidator && ACCOUNT_ID_PATTERN.test(sharedValidator[1]) && await isKnownValidator(sharedValidator[1])) {
    try {
      const shell = await loadShell();
      send(response, 200, injectValidatorMeta(shell, sharedValidator[1], requestOrigin(request)), {
        'Content-Type': CONTENT_TYPES['.html'],
        'Cache-Control': 'public, max-age=300',
      });
      return;
    } catch {
      // Shell missing means the build output is broken; fall through to a 500 below.
      send(response, 500, 'Server error', { 'Content-Type': 'text/plain; charset=utf-8' });
      return;
    }
  }

  const sharedMix = MIX_PATH.exec(urlPath);
  if (sharedMix) {
    try {
      const shell = await loadShell();
      send(response, 200, injectMixMeta(shell, sharedMix[1], requestOrigin(request)), {
        'Content-Type': CONTENT_TYPES['.html'],
        'Cache-Control': 'public, max-age=300',
      });
      return;
    } catch {
      send(response, 500, 'Server error', { 'Content-Type': 'text/plain; charset=utf-8' });
      return;
    }
  }

  const staticFile = await resolveStatic(urlPath === '/' ? '/index.html' : urlPath);
  if (staticFile) {
    await sendFile(response, staticFile, 'no-cache');
    return;
  }

  // Client-side routes (/plan, /control, /control/positions, /studio) have no file behind
  // them. A path carrying a file extension is not one of those — it is asking
  // for a file that does not exist, and answering with the app shell made
  // /robots.txt and /sitemap.xml return HTML under a 200, which is worse than
  // a plain 404 for anything reading them.
  if (/\.[a-z\d]{1,8}$/i.test(urlPath)) {
    send(response, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    return;
  }

  try {
    const shell = await loadShell();
    send(response, 200, shell, { 'Content-Type': CONTENT_TYPES['.html'], 'Cache-Control': 'no-cache' });
  } catch {
    send(response, 500, 'Server error', { 'Content-Type': 'text/plain; charset=utf-8' });
  }
});

server.listen(PORT, () => {
  console.log(`[nearstake] serving ${DIST} on port ${PORT}`);
});
