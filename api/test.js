// Student API.
// GET  /api/test                     -> test details + questions (without answers)
// POST /api/test {action:'start'}    -> register a student and start (or resume) their attempt
// POST /api/test {action:'save'}     -> autosave answers while the test is running
// POST /api/test {action:'submit'}   -> score the attempt and return the result
import { json, readJson, handle, HttpError } from '../lib/http.js';
import { TEST } from '../lib/config.js';
import { QUESTIONS } from '../lib/questions.js';
import { storeKind } from '../lib/store.js';
import {
  N, DURATION_MS, DEFAULT_SETTINGS, getSettings, rollKey, sameName, newAttempt, finalize,
  loadAttempt, getAttempt, putAttempt, dropAttempt, putProgress, getRoll, claimRoll, setRoll,
  resultFor, isExpired, meritList,
} from '../lib/attempts.js';

export const GET = handle(async request => {
  const url = new URL(request.url);
  if (url.searchParams.get('ranks') === '1') {
    const attemptId = url.searchParams.get('attemptId') || '';
    const withCity = url.searchParams.get('details') === '1';
    const m = await meritList(attemptId, withCity);
    const body = JSON.stringify({ title: TEST.title, total: N, updatedAt: Date.now(), ...m });
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': attemptId ? 'no-store' : 'public, s-maxage=15, stale-while-revalidate=30',
      },
    });
  }
  let s = DEFAULT_SETTINGS, storageError = null;
  try { s = await getSettings(); } catch (e) { storageError = e.message; }
  return json({
    test: { ...TEST, total: N, durationMs: DURATION_MS },
    questions: QUESTIONS.map(({ q, o }) => ({ q, o })),
    open: s.open && !storageError,
    needsCode: !!s.accessCode,
    oneAttempt: s.oneAttempt,
    storageError: storageError || (storeKind === 'none' ? 'Storage is not connected.' : null),
  });
});

const clip = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);

function readDetails(b) {
  const d = {
    name: clip(b.name, 60), phone: String(b.phone ?? '').replace(/\D/g, ''),
    email: clip(b.email, 80), city: clip(b.city, 40),
  };
  if (d.phone.length === 12 && d.phone.startsWith('91')) d.phone = d.phone.slice(2);
  if (d.name.length < 2) throw new HttpError(400, 'Please enter your full name.');
  if (!/^[6-9]\d{9}$/.test(d.phone)) throw new HttpError(400, 'Please enter a valid 10-digit mobile number.');
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) throw new HttpError(400, 'Please enter a valid email, or leave it empty.');
  if (!d.city) throw new HttpError(400, 'Please enter your city.');
  return d;
}

const startPayload = (a, answers, resumed) => ({
  attemptId: a.id, startedAt: a.startedAt, durationMs: DURATION_MS, serverNow: Date.now(),
  answers: answers || a.answers, resumed: !!resumed,
});

async function start(b) {
  const s = await getSettings();
  if (!s.open) throw new HttpError(403, 'The test is closed right now. Please ask your teacher.');
  if (s.accessCode && clip(b.code, 40).toLowerCase() !== s.accessCode.toLowerCase())
    throw new HttpError(403, 'The access code is not correct. Ask your teacher for the code.');
  const d = readDetails(b);
  const k = rollKey(d);

  for (let tries = 0; tries < 3; tries++) {
    const existingId = await getRoll(k);
    const old = existingId ? await loadAttempt(existingId) : null;
    if (old) {
      if (old.status === 'in_progress') {
        if (!sameName(old.name, d.name))
          throw new HttpError(409, 'This mobile number has already started the test under a different name. Check your details, or ask your teacher.');
        return startPayload(old, old.answers, true);
      }
      if (s.oneAttempt) {
        if (!sameName(old.name, d.name))
          throw new HttpError(409, 'This mobile number has already taken the test under a different name. Check your details, or ask your teacher.');
        return { finished: true, attemptId: old.id, result: resultFor(old, s) };
      }
      const a = newAttempt(d);
      await putAttempt(a);
      await setRoll(k, a.id);
      return startPayload(a);
    }
    const a = newAttempt(d);
    await putAttempt(a);
    if (await claimRoll(k, a.id)) return startPayload(a);
    await dropAttempt(a.id); // someone with the same roll registered at the same moment; check again
  }
  throw new HttpError(409, 'Please try again.');
}

async function save(b) {
  const a = await getAttempt(b.attemptId);
  if (!a) throw new HttpError(404, 'Your attempt was not found. It may have been reset by your teacher.', { gone: true });
  if (a.status !== 'in_progress' || isExpired(a)) return { ok: true, finished: true };
  await putProgress(a.id, b.answers);
  return { ok: true, serverNow: Date.now() };
}

async function submit(b) {
  const s = await getSettings();
  const a = await loadAttempt(b.attemptId);
  if (!a) throw new HttpError(404, 'Your attempt was not found. It may have been reset by your teacher.', { gone: true });
  if (a.status === 'in_progress') {
    finalize(a, b.answers, 'submitted', b.reason);
    await putAttempt(a);
  }
  return { result: resultFor(a, s) };
}

export const POST = handle(async request => {
  const b = await readJson(request);
  if (b.action === 'start') return json(await start(b));
  if (b.action === 'save') return json(await save(b));
  if (b.action === 'submit') return json(await submit(b));
  throw new HttpError(400, 'Unknown action.');
});
