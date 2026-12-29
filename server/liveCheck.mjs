import fs from 'node:fs';
import path from 'node:path';

const API_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes for YouTube Data API v3 (preserves daily quota)
const HTML_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes for remote live-feed & keyless HTML fallback
const REMOTE_FEED_TIMEOUT_MS = 5000;
const REMOTE_FEED_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const REMOTE_LIVE_FEED_URL =
  process.env.LIVE_FEED_URL ||
  'https://raw.githubusercontent.com/marc0u15/ro3d-romania-live/live-feed/live-status.json';
const FETCH_TIMEOUT_MS = 6500;
const CONCURRENCY = 6;

const YT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  Accept: 'text/html,application/xhtml+xml',
};

/** @type {{ expiresAt: number, payload: { liveIds: string[], replacements: Record<string, string>, source: string, fallback?: boolean, checkedAtMs: number } } | null} */
let cachedResult = null;
/** @type {Promise<{ liveIds: string[], replacements: Record<string, string>, source: string, fallback?: boolean, checkedAtMs: number }> | null} */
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

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHtml(url) {
  const res = await fetchWithTimeout(url, {
    method: 'GET',
    headers: YT_HEADERS,
    redirect: 'follow',
  });
  if (!res || !res.ok) return null;
  try {
    return await res.text();
  } catch {
    return null;
  }
}

async function fetchJson(url) {
  const res = await fetchWithTimeout(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res || !res.ok) return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function normalizeAscii(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function scoreKeywordMatch(stream, title) {
  if (stream.singleCamChannel || !Array.isArray(stream.matchKeywords) || stream.matchKeywords.length === 0) {
    return 1;
  }
  const normTitle = normalizeAscii(title);
  let score = 0;
  for (let i = 0; i < stream.matchKeywords.length; i++) {
    const kw = normalizeAscii(stream.matchKeywords[i]);
    if (kw && normTitle.includes(kw)) {
      // Give slightly higher weight to the first (most specific) keyword
      score += i === 0 ? 3 : 2;
    }
  }
  return score;
}

/**
 * Strict YouTube Data API v3 live check:
 * ONLY returns true when `liveStreamingDetails.actualStartTime` exists,
 * `liveStreamingDetails.actualEndTime` is absent (rejects finished 10h/12h VODs),
 * and `status.embeddable !== false`.
 */
function isApiVideoTrulyLive(item) {
  if (!item || !item.id) return false;
  const details = item.liveStreamingDetails;
  const status = item.status;
  return Boolean(
    details &&
      typeof details.actualStartTime === 'string' &&
      details.actualStartTime.length > 0 &&
      !details.actualEndTime &&
      status?.embeddable !== false,
  );
}

/**
 * Official YouTube Data API v3 checker & self-healing channel resolver.
 * - Step 1: Batch-checks all curated videoIds in 1 single API call (1 quota unit).
 * - Step 2: For any offline/ended VOD stream, queries `search?channelId=...&eventType=live&type=video`
 *           once per affected channelId, batch-verifies candidate live/embeddable status in 1 call,
 *           and maps replacements cleanly by keyword specificity without duplicate assignments.
 */
async function checkViaYouTubeDataApi(streams, apiKey) {
  const uniqueIds = Array.from(new Set(streams.map((s) => s.videoId).filter(Boolean)));
  if (uniqueIds.length === 0) {
    return {
      liveIds: [],
      replacements: {},
      source: 'youtube-api-v3',
      checkedAtMs: Date.now(),
    };
  }

  // Step 1: Single batched `videos.list` call (supports up to 50 IDs = 1 quota unit)
  const batchUrl =
    `https://www.googleapis.com/youtube/v3/videos` +
    `?part=snippet,liveStreamingDetails,status` +
    `&id=${encodeURIComponent(uniqueIds.join(','))}` +
    `&key=${encodeURIComponent(apiKey)}`;

  const batchData = await fetchJson(batchUrl);
  if (!batchData || !Array.isArray(batchData.items)) {
    return null; // Trigger keyless HTML fallback if API fails or quota is exhausted
  }

  const itemById = new Map();
  for (const item of batchData.items) {
    if (item && item.id) itemById.set(item.id, item);
  }

  /** @type {string[]} */
  const liveIds = [];
  /** @type {Record<string, string>} */
  const replacements = {};
  const seenActive = new Set();
  /** @type {Array<object>} */
  const offlineStreams = [];

  for (const stream of streams) {
    const item = itemById.get(stream.videoId);
    if (isApiVideoTrulyLive(item)) {
      if (!seenActive.has(stream.videoId)) {
        seenActive.add(stream.videoId);
        liveIds.push(stream.videoId);
      }
    } else {
      offlineStreams.push(stream);
    }
  }

  // Step 2: Resolve rotated streams per affected unique channelId
  if (offlineStreams.length > 0) {
    const affectedChannelIds = new Set();
    for (const stream of offlineStreams) {
      const item = itemById.get(stream.videoId);
      const chId = stream.channelId || item?.snippet?.channelId || null;
      if (chId) affectedChannelIds.add(chId);
    }

    /** @type {Map<string, Array<{ videoId: string, title: string }>>} */
    const rawCandidatesByChannel = new Map();
    const allCandidateIds = new Set();

    await runWithConcurrency(Array.from(affectedChannelIds), 4, async (channelId) => {
      const searchUrl =
        `https://www.googleapis.com/youtube/v3/search` +
        `?part=snippet&channelId=${encodeURIComponent(channelId)}` +
        `&eventType=live&type=video&maxResults=10` +
        `&key=${encodeURIComponent(apiKey)}`;

      const searchData = await fetchJson(searchUrl);
      const items = Array.isArray(searchData?.items) ? searchData.items : [];
      const found = [];
      for (const it of items) {
        const vid = it?.id?.videoId;
        const title = it?.snippet?.title || '';
        if (typeof vid === 'string' && vid.length === 11) {
          found.push({ videoId: vid, title });
          allCandidateIds.add(vid);
        }
      }
      rawCandidatesByChannel.set(channelId, found);
    });

    // Batch-verify every discovered candidate in 1 single `videos.list` call (1 quota unit)
    const verifiedCandidateById = new Map();
    if (allCandidateIds.size > 0) {
      const verifyUrl =
        `https://www.googleapis.com/youtube/v3/videos` +
        `?part=snippet,liveStreamingDetails,status` +
        `&id=${encodeURIComponent(Array.from(allCandidateIds).slice(0, 50).join(','))}` +
        `&key=${encodeURIComponent(apiKey)}`;

      const verifyData = await fetchJson(verifyUrl);
      if (verifyData && Array.isArray(verifyData.items)) {
        for (const it of verifyData.items) {
          if (isApiVideoTrulyLive(it)) {
            verifiedCandidateById.set(it.id, {
              videoId: it.id,
              title: it.snippet?.title || '',
            });
          }
        }
      }
    }

    // Track already-claimed candidate IDs per channel so multi-cam channels avoid duplicate mappings
    const claimedPerChannel = new Map();
    for (const stream of offlineStreams) {
      const item = itemById.get(stream.videoId);
      const chId = stream.channelId || item?.snippet?.channelId || null;
      if (!chId) continue;

      const rawList = rawCandidatesByChannel.get(chId) || [];
      const verifiedList = rawList
        .map((c) => verifiedCandidateById.get(c.videoId))
        .filter(Boolean);

      if (verifiedList.length === 0) continue;

      let claimed = claimedPerChannel.get(chId);
      if (!claimed) {
        claimed = new Set();
        claimedPerChannel.set(chId, claimed);
      }

      // Score candidates by keyword specificity, strongly preferring unclaimed active streams
      const ranked = verifiedList
        .map((cand) => ({
          cand,
          score: scoreKeywordMatch(stream, cand.title),
          unclaimed: !claimed.has(cand.videoId),
        }))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => {
          if (a.unclaimed !== b.unclaimed) return a.unclaimed ? -1 : 1;
          return b.score - a.score;
        });

      const best = ranked[0]?.cand;
      if (best && best.videoId) {
        claimed.add(best.videoId);
        if (best.videoId !== stream.videoId) {
          replacements[stream.videoId] = best.videoId;
        }
        if (!seenActive.has(best.videoId)) {
          seenActive.add(best.videoId);
          liveIds.push(best.videoId);
        }
      }
    }
  }

  return {
    liveIds,
    replacements,
    source: 'youtube-api-v3',
    checkedAtMs: Date.now(),
  };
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

async function resolveChannelLiveStreamsHtml(channelHandle) {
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
 * Keyless HTML fallback checker (used when `YOUTUBE_API_KEY` is absent or unavailable).
 */
async function checkStreamWithFailoverHtml(stream, channelStreamsCache) {
  const originalId = stream.videoId;
  const watchHtml = await fetchHtml(`https://www.youtube.com/watch?v=${encodeURIComponent(originalId)}`);
  const watchInfo = inspectYouTubeHtml(watchHtml);

  if (watchInfo.isLiveNow && watchInfo.playableInEmbed) {
    return { originalId, activeId: originalId, replaced: false };
  }

  const channelId = stream.channelId || watchInfo.channelId;
  const matchesKeywords = (title) => scoreKeywordMatch(stream, title) > 0;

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
      tabStreamsPromise = resolveChannelLiveStreamsHtml(stream.channelHandle);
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

async function checkViaHtmlFallback(streams) {
  const channelStreamsCache = new Map();
  const checked = await runWithConcurrency(streams, CONCURRENCY, (s) =>
    checkStreamWithFailoverHtml(s, channelStreamsCache),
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

  return {
    liveIds: finalLiveIds,
    replacements,
    source: 'html-fallback',
    fallback: isFallback,
    checkedAtMs: Date.now(),
  };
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

async function fetchRemoteLiveFeed() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REMOTE_FEED_TIMEOUT_MS);
  try {
    const res = await fetch(REMOTE_LIVE_FEED_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (
      !Array.isArray(data?.liveIds) ||
      data.liveIds.length === 0 ||
      typeof data.checkedAtMs !== 'number' ||
      Date.now() - data.checkedAtMs >= REMOTE_FEED_MAX_AGE_MS
    ) {
      return null;
    }
    return {
      liveIds: data.liveIds,
      replacements: data.replacements && typeof data.replacements === 'object' ? data.replacements : {},
      source: 'github-live-feed',
      checkedAtMs: data.checkedAtMs,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Returns live broadcast status & auto-resolved replacement IDs for all curated streams.
 * - Uses official YouTube Data API v3 (30-minute cache) whenever `YOUTUBE_API_KEY` is configured.
 * - On keyless Cloud Run deploys, reads the auto-refreshed GitHub `live-feed` JSON (10-minute cache).
 * - Falls back cleanly to HTML verification + datacenter consent guard (10-minute cache) otherwise.
 */
export async function getLiveStreamsStatus(
  rootDir = process.cwd(),
  youtubeApiKey = (process.env.YOUTUBE_API_KEY || '').trim() || null,
) {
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
      let payload = null;
      let ttlMs = HTML_CACHE_TTL_MS;

      if (youtubeApiKey) {
        payload = await checkViaYouTubeDataApi(streams, youtubeApiKey);
        if (payload) {
          ttlMs = API_CACHE_TTL_MS;
        }
      }

      if (!payload) {
        payload = await fetchRemoteLiveFeed();
        if (payload) {
          ttlMs = HTML_CACHE_TTL_MS;
        }
      }

      if (!payload) {
        payload = await checkViaHtmlFallback(streams);
        ttlMs = HTML_CACHE_TTL_MS;
      }

      cachedResult = {
        expiresAt: payload.checkedAtMs + ttlMs,
        payload,
      };
      return payload;
    } catch {
      return {
        liveIds: [],
        replacements: {},
        source: 'error-fallback',
        checkedAtMs: Date.now(),
      };
    } finally {
      inFlightCheck = null;
    }
  })();

  return inFlightCheck;
}
