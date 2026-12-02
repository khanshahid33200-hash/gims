// Storage for registrations, answers and settings.
// On Vercel it uses Upstash Redis (added from the Vercel Storage / Marketplace tab), which sets
// KV_REST_API_URL + KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN).
// On your own computer, with no Redis configured, it saves to .data/db.json instead.
import fs from 'node:fs';
import path from 'node:path';

const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const R_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export const storeKind = R_URL && R_TOKEN ? 'redis' : process.env.VERCEL ? 'none' : 'file';

export class StoreMissing extends Error {}

async function redis(cmd) {
  const r = await fetch(R_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${R_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok || j.error) throw new Error('Database error: ' + (j.error || r.status));
  return j.result;
}

// ---- local file store (development only) ----
const FILE = path.join(process.cwd(), '.data', 'db.json');
function readDb() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return { h: {}, s: {} }; }
}
function writeDb(db) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, FILE);
}
function fileOp(fn) {
  const db = readDb();
  const out = fn(db);
  writeDb(db);
  return out;
}

function need() {
  if (storeKind === 'none') throw new StoreMissing('Storage is not connected. Add Upstash Redis to this Vercel project.');
}

export async function hget(key, field) {
  need();
  if (storeKind === 'redis') return redis(['HGET', key, field]);
  return readDb().h[key]?.[field] ?? null;
}
export async function hset(key, field, value) {
  need();
  if (storeKind === 'redis') return redis(['HSET', key, field, value]);
  return fileOp(db => { (db.h[key] ||= {})[field] = value; });
}
export async function hsetnx(key, field, value) {
  need();
  if (storeKind === 'redis') return (await redis(['HSETNX', key, field, value])) === 1;
  return fileOp(db => {
    const h = (db.h[key] ||= {});
    if (field in h) return false;
    h[field] = value;
    return true;
  });
}
export async function hgetall(key) {
  need();
  if (storeKind === 'redis') {
    const arr = (await redis(['HGETALL', key])) || [];
    const o = {};
    for (let i = 0; i < arr.length; i += 2) o[arr[i]] = arr[i + 1];
    return o;
  }
  return { ...(readDb().h[key] || {}) };
}
export async function hdel(key, field) {
  need();
  if (storeKind === 'redis') return redis(['HDEL', key, field]);
  return fileOp(db => { if (db.h[key]) delete db.h[key][field]; });
}
export async function get(key) {
  need();
  if (storeKind === 'redis') return redis(['GET', key]);
  return readDb().s[key] ?? null;
}
export async function set(key, value) {
  need();
  if (storeKind === 'redis') return redis(['SET', key, value]);
  return fileOp(db => { db.s[key] = value; });
}
export async function del(key) {
  need();
  if (storeKind === 'redis') return redis(['DEL', key]);
  return fileOp(db => { delete db.h[key]; delete db.s[key]; });
}
