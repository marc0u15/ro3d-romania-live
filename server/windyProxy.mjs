import fs from 'node:fs';
import path from 'node:path';
import { getLiveStreamsStatus } from './liveCheck.mjs';

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes (keeps expiring Windy URLs fresh)
const MAX_CACHE_ENTRIES = 200;
const REQUEST_TIMEOUT_MS = 8500;

// Romania strict geographic bounds for `/api/webcams` input validation
const RO_MIN_LAT = 43.0;
const RO_MAX_LAT = 49.0;
const RO_MIN_LON = 19.5;
const RO_MAX_LON = 30.5;
const MIN_RADIUS_KM = 1.0;
const MAX_RADIUS_KM = 50.0;

// Per-IP sliding-window rate limits (requests per 60 seconds)
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMITS = {
  webcams: 30,
  liveStatus: 20,
};
const MAX_RATE_KEYS = 4000;

/** @type {Map<string, { expiresAt: number, payload: object }>} */
const cache = new Map();

/** @type {Map<string, number[]>} */
const rateBuckets = new Map();

// Periodic stale-IP cleanup so rate limiter memory never leaks
const cleanupTimer = setInterval(() => {
  const cutoff = Date.now() - RATE_WINDOW_MS;
  for (const [key, timestamps] of rateBuckets) {
    const recent = timestamps.filter((t) => t > cutoff);
    if (recent.length === 0) {
      rateBuckets.delete(key);
    } else {
      rateBuckets.set(key, recent);
    }
  }
}, RATE_WINDOW_MS);
if (typeof cleanupTimer.unref === 'function') {
  cleanupTimer.unref();
}

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https://*.windy.com https://imgproxy.windy.com https://i.ytimg.com",
    "connect-src 'self' https://api.open-meteo.com https://air-quality-api.open-meteo.com https://www.seismicportal.eu",
    'frame-src https://www.youtube-nocookie.com https://webcams.windy.com https://*.windy.com',
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};

let envLoaded = false;

/**
 * Loads key=value pairs from project root `.env` into `process.env` (if not already set).
 * Strictly server-side — NEVER import this file from browser code.
 */
export function loadDotEnv(rootDir = process.cwd()) {
  if (envLoaded) return;
  envLoaded = true;

  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return;

  try {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore unreadable .env — gracefully behave as unconfigured
  }
}

export function getWindyApiKey(rootDir = process.cwd()) {
  loadDotEnv(rootDir);
  const key = (process.env.WINDY_API_KEY || '').trim();
  return key.length > 0 ? key : null;
}

export function getYouTubeApiKey(rootDir = process.cwd()) {
  loadDotEnv(rootDir);
  const key = (process.env.YOUTUBE_API_KEY || '').trim();
  return key.length > 0 ? key : null;
}

function getClientIp(req) {
  const xff = req.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(req, bucketName, maxPerMin) {
  const ip = getClientIp(req);
  const key = `${bucketName}:${ip}`;
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;

  const prev = rateBuckets.get(key) ?? [];
  const recent = prev.filter((t) => t > cutoff);

  if (recent.length >= maxPerMin) {
    const oldest = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_WINDOW_MS - now) / 1000));
    rateBuckets.set(key, recent);
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  if (rateBuckets.size >= MAX_RATE_KEYS && !rateBuckets.has(key)) {
    const firstKey = rateBuckets.keys().next().value;
    if (firstKey !== undefined) rateBuckets.delete(firstKey);
  }
  rateBuckets.set(key, recent);
  return { allowed: true, retryAfterSec: 0 };
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function extractPlayerUrl(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'object') {
    if (typeof node.embed === 'string') return node.embed;
    if (typeof node.link === 'string') return node.link;
  }
  return '';
}

function normalizeWindyWebcam(raw, originLat, originLon) {
  const id = String(raw.webcamId ?? raw.id ?? '');
  const loc = raw.location ?? {};
  const camLat = Number(loc.latitude);
  const camLon = Number(loc.longitude);
  const distanceKm =
    Number.isFinite(camLat) && Number.isFinite(camLon)
      ? Math.round(haversineKm(originLat, originLon, camLat, camLon) * 100) / 100
      : 999;

  const currentImg = raw.images?.current ?? {};
  const previewUrl =
    typeof currentImg.preview === 'string' && currentImg.preview
      ? currentImg.preview
      : typeof currentImg.thumbnail === 'string'
        ? currentImg.thumbnail
        : '';

  const player = raw.player ?? {};
  const livePlayerUrl = extractPlayerUrl(player.live);
  const dayPlayerUrl = extractPlayerUrl(player.day);
  const monthPlayerUrl = extractPlayerUrl(player.month);
  const webcamUrl =
    typeof raw.urls?.detail === 'string' && raw.urls.detail
      ? raw.urls.detail
      : id
        ? `https://www.windy.com/webcams/${encodeURIComponent(id)}`
        : 'https://www.windy.com';

  return {
    id,
    title: String(raw.title ?? 'Public Webcam').trim(),
    city: String(loc.city || loc.region || '').trim(),
    lat: Number.isFinite(camLat) ? camLat : null,
    lon: Number.isFinite(camLon) ? camLon : null,
    distanceKm,
    previewUrl,
    livePlayerUrl,
    dayPlayerUrl,
    monthPlayerUrl,
    webcamUrl,
  };
}

/**
 * Queries Windy Webcams API v3 nearby endpoint with 5-minute in-memory caching.
 * Always resolves cleanly (never throws unhandled errors to callers).
 */
export async function queryWindyWebcams(lat, lon, radius = 25, rootDir = process.cwd()) {
  const apiKey = getWindyApiKey(rootDir);
  if (!apiKey) {
    return { configured: false, cams: [] };
  }

  const maxDistanceKm = Math.max(MIN_RADIUS_KM, Math.min(MAX_RADIUS_KM, radius));
  const apiRadiusKm = Math.max(1, Math.min(MAX_RADIUS_KM, Math.ceil(maxDistanceKm)));

  const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)},${maxDistanceKm.toFixed(2)}`;
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    return hit.payload;
  }

  const endpoint =
    `https://api.windy.com/webcams/api/v3/webcams` +
    `?nearby=${lat.toFixed(4)},${lon.toFixed(4)},${apiRadiusKm}` +
    `&include=images,player,location&limit=6`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: {
        'x-windy-api-key': apiKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      return { configured: true, cams: [] };
    }

    const data = await res.json();
    const list = Array.isArray(data?.webcams) ? data.webcams : [];

    const activeCams = list
      .filter((w) => w && w.status === 'active')
      .map((w) => normalizeWindyWebcam(w, lat, lon))
      .filter(
        (w) =>
          w.id &&
          w.distanceKm <= maxDistanceKm &&
          (w.previewUrl || w.livePlayerUrl || w.dayPlayerUrl || w.monthPlayerUrl),
      )
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, 4);

    const payload = { configured: true, cams: activeCams };

    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(cacheKey, { expiresAt: now + CACHE_TTL_MS, payload });

    return payload;
  } catch {
    return { configured: true, cams: [] };
  } finally {
    clearTimeout(timer);
  }
}

function sendJson(res, statusCode, body, extraHeaders = {}, isHead = false) {
  const json = JSON.stringify(body);
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(isHead ? undefined : json);
}

/**
 * Handles `/api/health`, `/api/live-status`, and `/api/webcams` for both Node `http.Server`
 * and Vite middlewares. Returns `true` if handled, `false` otherwise.
 */
export async function handleApiRequest(req, res, rootDir = process.cwd()) {
  if (!req.url) return false;
  const parsed = new URL(req.url, 'http://localhost');
  const pathname = parsed.pathname;

  if (!pathname.startsWith('/api/')) return false;

  const method = (req.method || 'GET').toUpperCase();
  const isHead = method === 'HEAD';
  if (method !== 'GET' && !isHead) {
    sendJson(res, 405, { error: 'Method Not Allowed' }, { Allow: 'GET, HEAD' });
    return true;
  }

  if (pathname === '/api/health') {
    const configured = getWindyApiKey(rootDir) !== null;
    const youtubeConfigured = getYouTubeApiKey(rootDir) !== null;
    sendJson(
      res,
      200,
      {
        ok: true,
        service: 'ro3d-romania-live',
        windyConfigured: configured,
        youtubeApiConfigured: youtubeConfigured,
        timestamp: new Date().toISOString(),
      },
      {},
      isHead,
    );
    return true;
  }

  if (pathname === '/api/live-status') {
    const limit = checkRateLimit(req, 'liveStatus', RATE_LIMITS.liveStatus);
    if (!limit.allowed) {
      sendJson(
        res,
        429,
        { error: 'Too Many Requests' },
        { 'Retry-After': String(limit.retryAfterSec) },
        isHead,
      );
      return true;
    }

    const youtubeApiKey = getYouTubeApiKey(rootDir);
    const payload = await getLiveStreamsStatus(rootDir, youtubeApiKey);
    sendJson(res, 200, payload, {}, isHead);
    return true;
  }

  if (pathname === '/api/webcams') {
    const limit = checkRateLimit(req, 'webcams', RATE_LIMITS.webcams);
    if (!limit.allowed) {
      sendJson(
        res,
        429,
        { error: 'Too Many Requests', configured: getWindyApiKey(rootDir) !== null, cams: [] },
        { 'Retry-After': String(limit.retryAfterSec) },
        isHead,
      );
      return true;
    }

    const lat = Number.parseFloat(parsed.searchParams.get('lat') ?? '');
    const lon = Number.parseFloat(parsed.searchParams.get('lon') ?? '');
    const rawRadiusParam = parsed.searchParams.get('radius');
    const radius = rawRadiusParam === null ? 25 : Number.parseFloat(rawRadiusParam);

    const validLat = Number.isFinite(lat) && lat >= RO_MIN_LAT && lat <= RO_MAX_LAT;
    const validLon = Number.isFinite(lon) && lon >= RO_MIN_LON && lon <= RO_MAX_LON;
    const validRadius = Number.isFinite(radius) && radius >= MIN_RADIUS_KM && radius <= MAX_RADIUS_KM;

    if (!validLat || !validLon || !validRadius) {
      sendJson(
        res,
        400,
        {
          configured: getWindyApiKey(rootDir) !== null,
          cams: [],
          error: `Parameters must stay within Romania bounds (lat ${RO_MIN_LAT}..${RO_MAX_LAT}, lon ${RO_MIN_LON}..${RO_MAX_LON}, radius ${MIN_RADIUS_KM}..${MAX_RADIUS_KM} km).`,
        },
        {},
        isHead,
      );
      return true;
    }

    const payload = await queryWindyWebcams(lat, lon, radius, rootDir);
    sendJson(res, 200, payload, {}, isHead);
    return true;
  }

  sendJson(res, 404, { error: 'Not Found' }, {}, isHead);
  return true;
}
