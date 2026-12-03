// One-shot migration helper: copies Upstash Redis data (when readable) into Supabase Postgres.
// Run with: node scripts/migrate-redis-to-postgres.mjs
import postgres from 'postgres';
import { TEST } from '../lib/config.js';

try { process.loadEnvFile('.env.local'); } catch {}

const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const R_TOKEN = process.env.KV_REST_API_TOKEN || process.env.KV_REST_API_READ_ONLY_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const PG_URL = process.env.POSTGRES_URL || process.env.POSTGRES_URL_NON_POOLING || process.env.DATABASE_URL;

if (!R_URL || !R_TOKEN) throw new Error('Missing Upstash Redis REST env vars');
if (!PG_URL) throw new Error('Missing Supabase Postgres env vars');

async function redis(cmd) {
  const r = await fetch(R_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${R_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
  return j.result;
}

const sql = postgres(PG_URL, { prepare: false, ssl: 'require', max: 3 });
await sql`CREATE TABLE IF NOT EXISTS mt_hash (k TEXT NOT NULL, f TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (k, f))`;
await sql`CREATE TABLE IF NOT EXISTS mt_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`;

const hashKeys = [
  `mt:${TEST.id}:attempts`,
  `mt:${TEST.id}:rolls`,
  `mt:${TEST.id}:progress`,
];

for (const key of hashKeys) {
  const arr = (await redis(['HGETALL', key])) || [];
  let count = 0;
  for (let i = 0; i < arr.length; i += 2) {
    await sql`INSERT INTO mt_hash (k, f, v) VALUES (${key}, ${arr[i]}, ${arr[i + 1]}) ON CONFLICT (k, f) DO UPDATE SET v = EXCLUDED.v`;
    count++;
  }
  console.log(`Migrated ${count} rows for ${key}`);
}

const settingsKey = `mt:${TEST.id}:settings`;
const settingsVal = await redis(['GET', settingsKey]);
if (settingsVal != null) {
  await sql`INSERT INTO mt_kv (k, v) VALUES (${settingsKey}, ${settingsVal}) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`;
  console.log(`Migrated settings (${settingsKey})`);
}

await sql.end();
console.log('Migration complete!');
