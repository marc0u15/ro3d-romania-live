import fs from 'node:fs';
import path from 'node:path';

const LIVE_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const FETCH_TIMEOUT_MS = 6500;
const CONCURRENCY = 6;

const YT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  Accept: 'text/html,application/xhtml+xml',
};

/** @type {{ expiresAt: number, payload: { liveIds: string[], replacements: Record<string, string>, checkedAtMs: number } } | null} */
let cachedResult = null;
/** @type {Promise<{ liveIds: string[], replacements: Record<string, string>, checkedAtMs: number }> | null} */
let inFlightCheck = null;

function loadCuratedStreams(rootDir) {
  const candidates = [
    path.join(rootDir, 'server', 'curated_streams.json'),
    path.join(rootDir, 'src', 'data', 'curated_streams.json'),
  ];
  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Try next candidate
    }
  }
  return [];
}

async function fetchHtml(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: YT_HEADERS,
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeAscii(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function inspectYouTubeHtml(html) {
  if (!html) {
    return { isLiveNow: false, playableInEmbed: false, videoId: null, channelId: null, title: '' };
  }

  // Strictly require active live broadcast (`"isLiveNow":true`), rejecting 12h/24h finished VODs
  const isLiveNow = /"isLiveNow"\s*:\s*true/.test(html);
  const embedBlocked = /"playableInEmbed"\s*:\s*false/.test(html);
  const statusError = /"status"\s*:\s*"(ERROR|LOGIN_REQUIRED|UNPLAYABLE)"/.test(html);

  const canonicalMatch = html.match(/<link\s+rel="canonical"\s+href="https:\/\/www\.youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})"/);
  const detailsIdMatch = html.match(/"videoDetails"\s*:\s*\{[^}]*?"videoId"\s*:\s*"([a-zA-Z0-9_-]{11})"/);
  const videoId = canonicalMatch?.[1] ?? detailsIdMatch?.[1] ?? null;

  const channelMatch =
    html.match(/"channelId"\s*:\s*"(UC[a-zA-Z0-9_-]{22})"/) ??
    html.match(/https:\/\/www\.youtube\.com\/channel\/(UC[a-zA-Z0-9_-]{22})/);
  const channelId = channelMatch?.[1] ?? null;

  const titleMatch =
    html.match(/<meta\s+name="title"\s+content="([^"]*)"/) ??
    html.match(/"videoDetails"\s*:\s*\{[^}]*?"title"\s*:\s*"([^"]*)"/);
  const title = titleMatch?.[1] ?? '';

  return {
    isLiveNow: isLiveNow && !statusError,
    playableInEmbed: !embedBlocked,
    videoId,
    channelId,
    title,
  };
}

function extractLiveTabVideoIds(html) {
  if (!html) return [];
  const ids = [];
  const seen = new Set();

  // Modern YouTube `/streams` tab explicitly tags every active live stream with THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE
  const liveBadgeRegex = /"THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE"[\s\S]{0,200}?"animationActivationTargetId"\s*:\s*"([a-zA-Z0-9_-]{11})"/g;
  let m;
  while ((m = liveBadgeRegex.exec(html)) !== null && ids.length < 10) {
    if (!seen.has(m[1])) {
      seen.add(m[1]);
      ids.push(m[1]);
    }
  }

  // Fallback for classic videoRenderer / gridVideoRenderer markup
  if (ids.length === 0) {
    const fallbackRegex = /"videoId"\s*:\s*"([a-zA-Z0-9_-]{11})"/g;
    while ((m = fallbackRegex.exec(html)) !== null && ids.length < 8) {
      if (!seen.has(m[1])) {
        seen.add(m[1]);
        ids.push(m[1]);
      }
    }
  }
  return ids;
}

async function resolveChannelLiveStreams(channelHandle) {
  const tabHtml = await fetchHtml(`https://www.youtube.com/${encodeURIComponent(channelHandle)}/streams`);
  const candidateIds = extractLiveTabVideoIds(tabHtml);
  const verified = await runWithConcurrency(candidateIds, 4, async (vid) => {
    const h = await fetchHtml(`https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`);
    const info = inspectYouTubeHtml(h);
    if (info.isLiveNow && info.playableInEmbed) {
      return { videoId: vid, title: info.title };
    }
    return null;
  });
  return verified.filter(Boolean);
}

/**
 * Checks a single curated stream's `videoId`. If it is no longer actively live (`isLiveNow: true`),
 * attempts self-healing auto-discovery via `https://www.youtube.com/channel/${channelId}/live`
 * AND (for multi-camera channels) the channel's `/streams` tab while enforcing location keyword honesty.
 */
async function checkStreamWithFailover(stream, channelStreamsCache) {
  const originalId = stream.videoId;
  const watchHtml = await fetchHtml(`https://www.youtube.com/watch?v=${encodeURIComponent(originalId)}`);
  const watchInfo = inspectYouTubeHtml(watchHtml);

  if (watchInfo.isLiveNow && watchInfo.playableInEmbed) {
    return { originalId, activeId: originalId, replaced: false };
  }

  const channelId = stream.channelId || watchInfo.channelId;
  const matchesKeywords = (title) => {
    if (stream.singleCamChannel || !Array.isArray(stream.matchKeywords) || stream.matchKeywords.length === 0) {
      return true;
    }
    const normTitle = normalizeAscii(title);
    return stream.matchKeywords.some((kw) => normTitle.includes(normalizeAscii(kw)));
  };

  // 1. Try canonical `/channel/${channelId}/live` (or `/@handle/live`)
  const liveUrl = channelId
    ? `https://www.youtube.com/channel/${encodeURIComponent(channelId)}/live`
    : stream.channelHandle
      ? `https://www.youtube.com/${encodeURIComponent(stream.channelHandle)}/live`
      : null;

  if (liveUrl) {
    const liveHtml = await fetchHtml(liveUrl);
    const liveInfo = inspectYouTubeHtml(liveHtml);
    if (liveInfo.isLiveNow && liveInfo.playableInEmbed && liveInfo.videoId && matchesKeywords(liveInfo.title)) {
      return {
        originalId,
        activeId: liveInfo.videoId,
        replaced: liveInfo.videoId !== originalId,
      };
    }
  }

  // 2. For multi-cam channels, resolve all active live streams from `/@handle/streams` once per check cycle
  if (stream.channelHandle && !stream.singleCamChannel) {
    let tabStreamsPromise = channelStreamsCache.get(stream.channelHandle);
    if (!tabStreamsPromise) {
      tabStreamsPromise = resolveChannelLiveStreams(stream.channelHandle);
      channelStreamsCache.set(stream.channelHandle, tabStreamsPromise);
    }
    const activeTabStreams = await tabStreamsPromise;
    const candidate = activeTabStreams.find((s) => matchesKeywords(s.title));
    if (candidate && candidate.videoId) {
      return {
        originalId,
        activeId: candidate.videoId,
        replaced: candidate.videoId !== originalId,
      };
    }
  }

  return { originalId, activeId: null, replaced: false };
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

/**
 * Returns live broadcast status & auto-resolved replacement IDs for all curated streams,
 * cached in memory for 10 minutes.
 */
export async function getLiveStreamsStatus(rootDir = process.cwd()) {
  const now = Date.now();
  if (cachedResult && cachedResult.expiresAt > now) {
    return cachedResult.payload;
  }
  if (inFlightCheck) {
    return inFlightCheck;
  }

  inFlightCheck = (async () => {
    try {
      const streams = loadCuratedStreams(rootDir);
      const channelStreamsCache = new Map();
      const checked = await runWithConcurrency(streams, CONCURRENCY, (s) =>
        checkStreamWithFailover(s, channelStreamsCache),
      );

      /** @type {string[]} */
      const liveIds = [];
      /** @type {Record<string, string>} */
      const replacements = {};
      const seenActive = new Set();

      for (const item of checked) {
        if (!item || !item.activeId) continue;
        if (item.replaced) {
          replacements[item.originalId] = item.activeId;
        }
        if (!seenActive.has(item.activeId)) {
          seenActive.add(item.activeId);
          liveIds.push(item.activeId);
        }
      }

      // Guard against cloud datacenter IP consent/bot walls: if fewer than 40% of
      // curated independent 24/7 webcams verify live, fall back to the full list
      // while preserving any auto-resolved channel replacements.
      const minHealthyCount = Math.ceil(streams.length * 0.4);
      const isFallback = streams.length > 0 && liveIds.length < minHealthyCount;
      const finalLiveIds = isFallback
        ? Array.from(
            new Set(
              streams
                .map((s) => replacements[s.videoId] || s.videoId)
                .filter(Boolean),
            ),
          )
        : liveIds;

      const payload = {
        liveIds: finalLiveIds,
        replacements,
        fallback: isFallback,
        checkedAtMs: Date.now(),
      };

      cachedResult = {
        expiresAt: payload.checkedAtMs + LIVE_CACHE_TTL_MS,
        payload,
      };
      return payload;
    } catch {
      return {
        liveIds: [],
        replacements: {},
        checkedAtMs: Date.now(),
      };
    } finally {
      inFlightCheck = null;
    }
  })();

  return inFlightCheck;
}
