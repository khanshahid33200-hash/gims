// API tests. Run with `npm test`. Uses a temporary local data file, never your real data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const origCwd = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mocktest-'));
process.chdir(tmp);
delete process.env.KV_REST_API_URL; delete process.env.UPSTASH_REDIS_REST_URL; delete process.env.VERCEL;
delete process.env.POSTGRES_URL; delete process.env.POSTGRES_URL_NON_POOLING; delete process.env.DATABASE_URL;
process.env.ADMIN_EMAIL = 'Boss@Example.com';
process.env.ADMIN_PASSWORD = 'secret-pw';

const testApi = await import(new URL('../api/test.js', import.meta.url));
const adminApi = await import(new URL('../api/admin.js', import.meta.url));
const { QUESTIONS } = await import(new URL('../lib/questions.js', import.meta.url));
const store = await import(new URL('../lib/store.js', import.meta.url));

const req = (body, token) => new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
const call = async (fn, body, token) => { const r = await fn(req(body, token)); return { status: r.status, body: await r.json() }; };
const T = b => call(testApi.POST, b);
const A = (b, t) => call(adminApi.POST, b, t);
const stu = (o = {}) => ({ action: 'start', name: 'Asha Verma', phone: '9876543210', email: '', city: 'Noida', ...o });

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('ok -', name); }

await test('GET sends questions without answers', async () => {
  const r = await testApi.GET(new Request('http://x/api/test'));
  const j = await r.json();
  assert.equal(j.questions.length, 100);
  assert.ok(j.questions.every(q => !('a' in q)));
  assert.ok(!JSON.stringify(j).includes('"a":'));
  assert.equal(j.open, true);
});

await test('start validates details', async () => {
  assert.equal((await T(stu({ name: 'A' }))).status, 400);
  assert.equal((await T(stu({ city: '' }))).status, 400);
  assert.equal((await T(stu({ phone: '' }))).status, 400);
  assert.equal((await T(stu({ phone: '12345' }))).status, 400);
  assert.equal((await T(stu({ email: 'not-an-email', phone: '9000000001' }))).status, 400);
  assert.equal((await T(stu({ phone: '+91 98765 43211', email: 'asha@example.com' }))).status, 200);
});

let id;
await test('start, resume on another device, block a different name', async () => {
  const a = await T(stu());
  assert.equal(a.status, 200); id = a.body.attemptId;
  const b = await T(stu({ name: '  asha   VERMA ' }));
  assert.equal(b.body.attemptId, id); assert.equal(b.body.resumed, true);
  assert.equal((await T(stu({ name: 'Someone Else' }))).status, 409);
});

await test('autosave and resume returns saved answers', async () => {
  const ans = Array(100).fill(null); ans[0] = 1; ans[1] = 0;
  assert.equal((await T({ action: 'save', attemptId: id, answers: ans })).status, 200);
  const r = await T(stu());
  assert.equal(r.body.answers[0], 1); assert.equal(r.body.answers[1], 0);
});

await test('submit scores on the server and is idempotent', async () => {
  const ans = QUESTIONS.map(q => q.a); ans[0] = (ans[0] + 1) % 4; ans[1] = null; // 98 right, 1 wrong, 1 skipped
  const r = await T({ action: 'submit', attemptId: id, answers: ans });
  assert.equal(r.body.result.correct, 98); assert.equal(r.body.result.wrong, 1); assert.equal(r.body.result.skipped, 1);
  assert.equal(r.body.result.score, 97.75);
  assert.equal(r.body.result.key.length, 100);
  const again = await T({ action: 'submit', attemptId: id, answers: Array(100).fill(0) });
  assert.equal(again.body.result.score, 97.75);
  const late = await T({ action: 'save', attemptId: id, answers: Array(100).fill(0) });
  assert.equal(late.body.finished, true);
  const rk = await (await testApi.GET(new Request('http://x/api/test?ranks=1&attemptId=' + id))).json();
  assert.ok(rk.ranks.length >= 1);
  assert.equal(rk.myRank, 1);
  assert.equal(rk.totalRanked, rk.ranks.length);
  const me = rk.ranks[rk.myIndex];
  assert.equal(me.name, 'Asha Verma');
  assert.equal(me.score, 97.75);
  assert.equal(me.reattempted, false);
  assert.deepEqual(Object.keys(me).sort(), ['name', 'rank', 'reattempted', 'score']);
  const rkd = await (await testApi.GET(new Request('http://x/api/test?ranks=1&details=1&attemptId=' + id))).json();
  const med = rkd.ranks[rkd.myIndex];
  assert.equal(med.city, 'Noida');
  assert.deepEqual(Object.keys(med).sort(), ['city', 'name', 'rank', 'reattempted', 'score']);
});

await test('reattempt is allowed by default: rank stays by first attempt when >= 1 min & manual, else 2nd attempt', async () => {
  const first = await T(stu({ phone: '9000000077', name: 'Retry Kid' }));
  const ans1 = Array(100).fill(null); ans1[0] = QUESTIONS[0].a; ans1[1] = QUESTIONS[1].a; // 1st score = 2
  const done1 = await T({ action: 'submit', attemptId: first.body.attemptId, answers: ans1 });
  assert.ok(done1.body.result.canRetake);
  assert.equal(done1.body.result.score, 2);
  // Simulate 1st attempt taking 2 minutes (>= 60s) so 1st attempt is valid
  const key = 'mt:gims-mock-1:attempts';
  const a1 = JSON.parse(await store.hget(key, first.body.attemptId));
  a1.startedAt -= 120_000; a1.timeTaken = 120_000;
  await store.hset(key, a1.id, JSON.stringify(a1));

  const second = await T(stu({ phone: '9000000077', name: 'Retry Kid' }));
  assert.equal(second.status, 200); assert.ok(!second.body.finished);
  assert.notEqual(second.body.attemptId, first.body.attemptId);
  assert.ok(second.body.answers.every(a => a === null)); // fresh, blank answers
  const ans2 = Array(100).fill(null); ans2[0] = QUESTIONS[0].a; // 2nd score = 1
  await T({ action: 'submit', attemptId: second.body.attemptId, answers: ans2 });
  const rk = await (await testApi.GET(new Request('http://x/api/test?ranks=1&details=1&attemptId=' + second.body.attemptId))).json();
  const matches = rk.ranks.filter(x => x.name === 'Retry Kid');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].score, 2); // ranked by 1st attempt
  assert.equal(matches[0].meritAttempt, 1);
  assert.equal(matches[0].reattempted, true);
  assert.equal(matches[0].attempts.length, 2);
  assert.equal(matches[0].attempts[0].merit, true);
  assert.equal(matches[0].attempts[1].merit, false);
  assert.equal(rk.myRank, matches[0].rank);

  // Student whose 1st attempt ended under 1 minute or via autoClosed/refresh uses 2nd attempt in merit list
  const quick1 = await T(stu({ phone: '9000000088', name: 'Refresh Kid' }));
  await T({ action: 'submit', attemptId: quick1.body.attemptId, answers: Array(100).fill(null), reason: 'close' });
  const quick2 = await T(stu({ phone: '9000000088', name: 'Refresh Kid' }));
  const ansQ2 = Array(100).fill(null); ansQ2[0] = QUESTIONS[0].a; ansQ2[1] = QUESTIONS[1].a; ansQ2[2] = QUESTIONS[2].a; // score = 3
  await T({ action: 'submit', attemptId: quick2.body.attemptId, answers: ansQ2 });
  const rk2 = await (await testApi.GET(new Request('http://x/api/test?ranks=1&details=1&attemptId=' + quick2.body.attemptId))).json();
  const rf = rk2.ranks.find(x => x.name === 'Refresh Kid');
  assert.equal(rf.score, 3); // 2nd attempt counts for merit
  assert.equal(rf.meritAttempt, 2);
  assert.equal(rf.reattempted, true);
  assert.equal(rf.attempts[0].merit, false);
  assert.equal(rf.attempts[1].merit, true);
});

await test('one attempt per mobile number: same student gets their result back', async () => {
  await store.set('mt:gims-mock-1:settings', JSON.stringify({ oneAttempt: true })); // admin turns the restriction on
  const r = await T(stu());
  assert.equal(r.body.finished, true); assert.equal(r.body.result.score, 97.75);
  assert.equal((await T(stu({ name: 'Other Kid' }))).status, 409);
});

let tok;
await test('admin login', async () => {
  assert.equal((await A({ action: 'login', email: 'boss@example.com', password: 'nope' })).status, 401);
  assert.equal((await A({ action: 'login', email: 'other@example.com', password: 'secret-pw' })).status, 401);
  assert.equal((await A({ action: 'login', password: 'secret-pw' })).status, 401);
  assert.equal((await A({ action: 'data' })).status, 401);
  assert.equal((await A({ action: 'data' }, '123.abc')).status, 401);
  const r = await A({ action: 'login', email: ' boss@example.com ', password: 'secret-pw' });
  tok = r.body.token; assert.ok(tok);
  const d = await A({ action: 'data' }, tok);
  assert.equal(d.status, 200); assert.equal(d.body.attempts.length, 6);
  const asha = d.body.attempts.find(a => a.id === id);
  assert.equal(asha.status, 'submitted'); assert.equal(asha.city, 'Noida');
});

await test('settings: close test and access code', async () => {
  await A({ action: 'settings', settings: { open: false } }, tok);
  assert.equal((await T(stu({ phone: '9000000099' }))).status, 403);
  await A({ action: 'settings', settings: { open: true, accessCode: 'LX2026' } }, tok);
  assert.equal((await T(stu({ phone: '9000000099' }))).status, 403);
  assert.equal((await T(stu({ phone: '9000000099', code: 'lx2026' }))).status, 200);
  await A({ action: 'settings', settings: { accessCode: '' } }, tok);
});

await test('delete lets the student retake', async () => {
  assert.equal((await A({ action: 'delete', id }, tok)).status, 200);
  const r = await T(stu());
  assert.equal(r.status, 200); assert.notEqual(r.body.attemptId, id);
  assert.equal((await T({ action: 'save', attemptId: id, answers: [] })).body.gone, true);
});

await test('time-over attempts are scored from autosaved answers', async () => {
  const r = await T(stu({ phone: '9000000055', name: 'Late Student' }));
  const ans = Array(100).fill(null); ans[2] = QUESTIONS[2].a;
  await T({ action: 'save', attemptId: r.body.attemptId, answers: ans });
  const key = 'mt:gims-mock-1:attempts';
  const a = JSON.parse(await store.hget(key, r.body.attemptId));
  a.startedAt -= 3 * 60 * 60 * 1000; await store.hset(key, a.id, JSON.stringify(a));
  const d = await A({ action: 'data' }, tok);
  const got = d.body.attempts.find(x => x.id === a.id);
  assert.equal(got.status, 'auto'); assert.equal(got.correct, 1); assert.equal(got.score, 1);
});

await test('many students at once', async () => {
  const rs = await Promise.all(Array.from({ length: 50 }, (_, i) => T(stu({ name: 'Student ' + i, phone: '91' + String(i).padStart(8, '0') }))));
  assert.ok(rs.every(r => r.status === 200));
  const same = await Promise.all(Array.from({ length: 5 }, () => T(stu({ name: 'Twin', phone: '9000000066' }))));
  assert.equal(new Set(same.map(r => r.body.attemptId)).size, 1);
});

await test('clear all', async () => {
  assert.equal((await A({ action: 'clear', confirm: 'no' }, tok)).status, 400);
  await A({ action: 'clear', confirm: 'DELETE' }, tok);
  assert.equal((await A({ action: 'data' }, tok)).body.attempts.length, 0);
});

process.chdir(origCwd);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} tests passed`);
