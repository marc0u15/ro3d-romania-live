import fs from 'node:fs';
import path from 'node:path';
import { getLiveStreamsStatus } from './liveCheck.mjs';

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes (keeps expiring Windy URLs fresh)
const MAX_CACHE_ENTRIES = 200;
const REQUEST_TIMEOUT_MS = 8500;

/** @type {Map<string, { expiresAt: number, payload: object }>} */
const cache = new Map();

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

  const clampedLat = Math.max(-90, Math.min(90, lat));
  const clampedLon = Math.max(-180, Math.min(180, lon));
  // Keep exact requested max distance (e.g. 1.2 km for in-city landmarks);
  // query Windy with ceil integer km and strictly filter by Haversine distance <= maxDistanceKm.
  const maxDistanceKm = Math.max(0.2, Math.min(250, radius));
  const apiRadiusKm = Math.max(1, Math.min(250, Math.ceil(maxDistanceKm)));

  const cacheKey = `${clampedLat.toFixed(3)},${clampedLon.toFixed(3)},${maxDistanceKm.toFixed(2)}`;
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    return hit.payload;
  }

  const endpoint =
    `https://api.windy.com/webcams/api/v3/webcams` +
    `?nearby=${clampedLat.toFixed(4)},${clampedLon.toFixed(4)},${apiRadiusKm}` +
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
      .map((w) => normalizeWindyWebcam(w, clampedLat, clampedLon))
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

function sendJson(res, statusCode, body) {
  const json = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(json);
}

/**
 * Handles `/api/health` and `/api/webcams` for both Node `http.Server` and Vite middlewares.
 * Returns `true` if handled, `false` otherwise.
 */
export async function handleApiRequest(req, res, rootDir = process.cwd()) {
  if (!req.url) return false;
  const parsed = new URL(req.url, 'http://localhost');
  const pathname = parsed.pathname;

  if (pathname === '/api/health') {
    const configured = getWindyApiKey(rootDir) !== null;
    sendJson(res, 200, {
      ok: true,
      service: 'ro3d-romania-live',
      windyConfigured: configured,
      timestamp: new Date().toISOString(),
    });
    return true;
  }

  if (pathname === '/api/live-status') {
    if (req.method && req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return true;
    }
    const payload = await getLiveStreamsStatus(rootDir);
    sendJson(res, 200, payload);
    return true;
  }

  if (pathname === '/api/webcams') {
    if (req.method && req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return true;
    }

    const lat = Number.parseFloat(parsed.searchParams.get('lat') ?? '');
    const lon = Number.parseFloat(parsed.searchParams.get('lon') ?? '');
    const rawRadius = Number.parseFloat(parsed.searchParams.get('radius') ?? '25');
    const radius = Number.isFinite(rawRadius) ? rawRadius : 25;

    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      sendJson(res, 400, {
        configured: getWindyApiKey(rootDir) !== null,
        cams: [],
        error: 'Valid numeric lat and lon query parameters are required.',
      });
      return true;
    }

    const payload = await queryWindyWebcams(lat, lon, radius, rootDir);
    sendJson(res, 200, payload);
    return true;
  }

  return false;
}
