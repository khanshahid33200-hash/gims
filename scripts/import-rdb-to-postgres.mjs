// Parses an exported Redis RDB file and imports hashes/strings into Supabase Postgres.
// Usage: node scripts/import-rdb-to-postgres.mjs <path-to-rdb>
import fs from 'node:fs';
import postgres from 'postgres';

try { process.loadEnvFile('.env.local'); } catch {}

const rdbPath = process.argv[2];
if (!rdbPath) throw new Error('Usage: node scripts/import-rdb-to-postgres.mjs <path-to-rdb>');

const PG_URL = process.env.POSTGRES_URL || process.env.POSTGRES_URL_NON_POOLING || process.env.DATABASE_URL;
if (!PG_URL) throw new Error('Missing POSTGRES_URL / DATABASE_URL');

function parseRdb(buf) {
  if (buf.subarray(0, 5).toString('ascii') !== 'REDIS') {
    throw new Error('Not a valid Redis RDB file');
  }
  let p = 9; // skip REDISxxxx

  function readLen() {
    const first = buf[p++];
    const type = first >> 6;
    if (type === 0) return { len: first & 0x3f, enc: false };
    if (type === 1) return { len: ((first & 0x3f) << 8) | buf[p++], enc: false };
    if (type === 2) {
      if (first === 0x80) { const v = buf.readUInt32BE(p); p += 4; return { len: v, enc: false }; }
      if (first === 0x81) { const v = Number(buf.readBigUInt64BE(p)); p += 8; return { len: v, enc: false }; }
    }
    return { len: first & 0x3f, enc: true };
  }

  function lzfDecompress(inp, outLen) {
    const out = Buffer.alloc(outLen);
    let i = 0, o = 0;
    while (i < inp.length) {
      const ctrl = inp[i++];
      if (ctrl < 32) {
        const len = ctrl + 1;
        inp.copy(out, o, i, i + len);
        i += len; o += len;
      } else {
        let len = ctrl >> 5;
        let ref = o - ((ctrl & 0x1f) << 8) - 1;
        if (len === 7) len += inp[i++];
        ref -= inp[i++];
        len += 2;
        while (len--) { out[o++] = out[ref++]; }
      }
    }
    if (o !== outLen) throw new Error(`LZF size mismatch: got ${o}, expected ${outLen}`);
    return out;
  }

  function readStr() {
    const { len, enc } = readLen();
    if (!enc) { const s = buf.subarray(p, p + len); p += len; return s.toString('utf8'); }
    if (len === 0) { const v = buf.readInt8(p); p += 1; return String(v); }
    if (len === 1) { const v = buf.readInt16LE(p); p += 2; return String(v); }
    if (len === 2) { const v = buf.readInt32LE(p); p += 4; return String(v); }
    if (len === 3) {
      const clen = readLen().len;
      const ulen = readLen().len;
      const comp = buf.subarray(p, p + clen);
      p += clen;
      return lzfDecompress(comp, ulen).toString('utf8');
    }
    throw new Error(`Unsupported RDB string encoding: ${len} at ${p}`);
  }

  const hashes = [];
  const kvs = [];

  while (p < buf.length) {
    const op = buf[p++];
    if (op === 0xff) break;
    if (op === 0xfa) { readStr(); readStr(); continue; }
    if (op === 0xfe) { readLen(); continue; }
    if (op === 0xfb) { readLen(); readLen(); continue; }
    if (op === 0xfd) { p += 4; continue; }
    if (op === 0xfc) { p += 8; continue; }

    const key = readStr();
    if (op === 0) {
      kvs.push({ k: key, v: readStr() });
    } else if (op === 4) {
      const count = readLen().len;
      const entries = [];
      for (let i = 0; i < count; i++) {
        entries.push({ k: key, f: readStr(), v: readStr() });
      }
      hashes.push({ key, entries });
    } else {
      throw new Error(`Unsupported RDB value type ${op} for key ${key}`);
    }
  }

  return { hashes, kvs };
}

const raw = fs.readFileSync(rdbPath);
const { hashes, kvs } = parseRdb(raw);

// Validate parsed JSON payloads before touching the database
for (const { key, entries } of hashes) {
  if (key.endsWith(':attempts') || key.endsWith(':progress')) {
    for (const e of entries) JSON.parse(e.v);
  }
  console.log(`Validated ${entries.length} entries for ${key}`);
}
for (const kv of kvs) {
  JSON.parse(kv.v);
  console.log(`Validated KV ${kv.k}`);
}

const sql = postgres(PG_URL, { prepare: false, ssl: 'require', max: 3 });
await sql`CREATE TABLE IF NOT EXISTS mt_hash (k TEXT NOT NULL, f TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (k, f))`;
await sql`CREATE TABLE IF NOT EXISTS mt_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`;

const BATCH = 100;
for (const { key, entries } of hashes) {
  let inserted = 0;
  for (let i = 0; i < entries.length; i += BATCH) {
    const chunk = entries.slice(i, i + BATCH);
    const res = await sql`
      INSERT INTO mt_hash ${sql(chunk, 'k', 'f', 'v')}
      ON CONFLICT (k, f) DO NOTHING
      RETURNING f
    `;
    inserted += res.length;
  }
  console.log(`Imported ${key}: ${inserted} new rows (${entries.length} total in RDB)`);
}

for (const kv of kvs) {
  await sql`INSERT INTO mt_kv (k, v) VALUES (${kv.k}, ${kv.v}) ON CONFLICT (k) DO NOTHING`;
  console.log(`Imported KV: ${kv.k}`);
}

await sql.end();
console.log('RDB import complete!');
