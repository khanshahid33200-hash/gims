// Storage for registrations, answers and settings.
// Priority:
// 1. Postgres (Supabase / Neon) via POSTGRES_URL / POSTGRES_URL_NON_POOLING / DATABASE_URL
// 2. Upstash Redis via KV_REST_API_URL + KV_REST_API_TOKEN
// 3. Local file (.data/db.json) for local testing
import fs from 'node:fs';
import path from 'node:path';

const PG_URL = process.env.POSTGRES_URL || process.env.POSTGRES_URL_NON_POOLING || process.env.DATABASE_URL;
const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const R_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export const storeKind = PG_URL ? 'postgres' : (R_URL && R_TOKEN) ? 'redis' : process.env.VERCEL ? 'none' : 'file';

export class StoreMissing extends Error {}

// ---- Postgres store (Supabase / Neon) ----
let pgSql = null;
let pgReady = null;
async function pg() {
  if (!pgSql) {
    const { default: postgres } = await import('postgres');
    pgSql = postgres(PG_URL, { prepare: false, ssl: 'require', max: 3, idle_timeout: 20 });
  }
  if (!pgReady) {
    pgReady = (async () => {
      await pgSql`CREATE TABLE IF NOT EXISTS mt_hash (k TEXT NOT NULL, f TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (k, f))`;
      await pgSql`CREATE TABLE IF NOT EXISTS mt_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`;
    })().catch(e => { pgReady = null; throw e; });
  }
  await pgReady;
  return pgSql;
}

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
  if (storeKind === 'none') throw new StoreMissing('Storage is not connected. Add Supabase or Redis to this Vercel project.');
}

export async function hget(key, field) {
  need();
  if (storeKind === 'postgres') {
    const rows = await (await pg())`SELECT v FROM mt_hash WHERE k = ${key} AND f = ${field}`;
    return rows[0]?.v ?? null;
  }
  if (storeKind === 'redis') return redis(['HGET', key, field]);
  return readDb().h[key]?.[field] ?? null;
}
export async function hset(key, field, value) {
  need();
  if (storeKind === 'postgres') {
    await (await pg())`INSERT INTO mt_hash (k, f, v) VALUES (${key}, ${field}, ${value}) ON CONFLICT (k, f) DO UPDATE SET v = EXCLUDED.v`;
    return;
  }
  if (storeKind === 'redis') return redis(['HSET', key, field, value]);
  return fileOp(db => { (db.h[key] ||= {})[field] = value; });
}
export async function hsetnx(key, field, value) {
  need();
  if (storeKind === 'postgres') {
    const rows = await (await pg())`INSERT INTO mt_hash (k, f, v) VALUES (${key}, ${field}, ${value}) ON CONFLICT (k, f) DO NOTHING RETURNING f`;
    return rows.length > 0;
  }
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
  if (storeKind === 'postgres') {
    const rows = await (await pg())`SELECT f, v FROM mt_hash WHERE k = ${key}`;
    const o = {};
    for (const r of rows) o[r.f] = r.v;
    return o;
  }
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
  if (storeKind === 'postgres') {
    await (await pg())`DELETE FROM mt_hash WHERE k = ${key} AND f = ${field}`;
    return;
  }
  if (storeKind === 'redis') return redis(['HDEL', key, field]);
  return fileOp(db => { if (db.h[key]) delete db.h[key][field]; });
}
export async function get(key) {
  need();
  if (storeKind === 'postgres') {
    const rows = await (await pg())`SELECT v FROM mt_kv WHERE k = ${key}`;
    return rows[0]?.v ?? null;
  }
  if (storeKind === 'redis') return redis(['GET', key]);
  return readDb().s[key] ?? null;
}
export async function set(key, value) {
  need();
  if (storeKind === 'postgres') {
    await (await pg())`INSERT INTO mt_kv (k, v) VALUES (${key}, ${value}) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`;
    return;
  }
  if (storeKind === 'redis') return redis(['SET', key, value]);
  return fileOp(db => { db.s[key] = value; });
}
export async function del(key) {
  need();
  if (storeKind === 'postgres') {
    const s = await pg();
    await s`DELETE FROM mt_hash WHERE k = ${key}`;
    await s`DELETE FROM mt_kv WHERE k = ${key}`;
    return;
  }
  if (storeKind === 'redis') return redis(['DEL', key]);
  return fileOp(db => { delete db.h[key]; delete db.s[key]; });
}
