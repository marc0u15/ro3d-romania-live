import fs from 'node:fs';
import path from 'node:path';
import { getLiveStreamsStatus } from '../server/liveCheck.mjs';

const apiKey = (process.env.YOUTUBE_API_KEY || '').trim();
if (!apiKey) {
  console.error('Missing YOUTUBE_API_KEY environment variable.');
  process.exit(1);
}

const rootDir = process.cwd();
const payload = await getLiveStreamsStatus(rootDir, apiKey);

if (payload.source !== 'youtube-api-v3' || !Array.isArray(payload.liveIds) || payload.liveIds.length === 0) {
  console.error(
    `Unexpected live status result (source=${payload.source}, count=${payload.liveIds?.length ?? 0}). Aborting feed update.`,
  );
  process.exit(1);
}

const out = {
  liveIds: payload.liveIds,
  replacements: payload.replacements || {},
  source: payload.source,
  checkedAtMs: payload.checkedAtMs,
};

const outPath = path.join(rootDir, 'live-status.json');
fs.writeFileSync(outPath, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
console.log(
  `Wrote live-status.json (${out.liveIds.length} live, ${Object.keys(out.replacements).length} replaced).`,
);
