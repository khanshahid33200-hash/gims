import crypto from 'node:crypto';
import * as db from './store.js';
import { TEST, GRACE_MS } from './config.js';
import { QUESTIONS } from './questions.js';

export const N = QUESTIONS.length;
export const DURATION_MS = TEST.durationMin * 60 * 1000;

const KEY = {
  attempts: `mt:${TEST.id}:attempts`, // attemptId -> attempt JSON
  rolls: `mt:${TEST.id}:rolls`,       // mobile number -> latest attemptId
  progress: `mt:${TEST.id}:progress`, // attemptId -> autosaved answers while the test is running
  settings: `mt:${TEST.id}:settings`,
};

export const DEFAULT_SETTINGS = { open: true, accessCode: '', oneAttempt: false, showReview: true };

export async function getSettings() {
  const raw = await db.get(KEY.settings);
  let s = {};
  try { s = raw ? JSON.parse(raw) : {}; } catch {}
  return { ...DEFAULT_SETTINGS, ...s };
}

export async function saveSettings(input) {
  const cur = await getSettings();
  const s = {
    open: typeof input.open === 'boolean' ? input.open : cur.open,
    accessCode: typeof input.accessCode === 'string' ? input.accessCode.trim().slice(0, 40) : cur.accessCode,
    oneAttempt: typeof input.oneAttempt === 'boolean' ? input.oneAttempt : cur.oneAttempt,
    showReview: typeof input.showReview === 'boolean' ? input.showReview : cur.showReview,
  };
  await db.set(KEY.settings, JSON.stringify(s));
  return s;
}

const norm = s => String(s ?? '').trim().replace(/\s+/g, ' ');
export const rollKey = d => norm(d.phone);
export const sameName = (a, b) => norm(a).toLowerCase() === norm(b).toLowerCase();

export function cleanAnswers(arr) {
  return Array.from({ length: N }, (_, i) => {
    const v = Array.isArray(arr) ? arr[i] : null;
    return Number.isInteger(v) && v >= 0 && v <= 3 ? v : null;
  });
}

export function scoreOf(answers) {
  let correct = 0, wrong = 0;
  answers.forEach((a, i) => {
    if (a == null) return;
    if (a === QUESTIONS[i].a) correct++; else wrong++;
  });
  const score = Math.round((correct * TEST.plus - wrong * TEST.minus) * 100) / 100;
  return { correct, wrong, skipped: N - correct - wrong, score };
}

export const deadline = a => a.startedAt + DURATION_MS;
export const isExpired = (a, now = Date.now()) => a.status === 'in_progress' && now > deadline(a) + GRACE_MS;

export function newAttempt(d) {
  return {
    id: crypto.randomBytes(12).toString('hex'),
    name: norm(d.name), phone: norm(d.phone), email: norm(d.email), city: norm(d.city),
    status: 'in_progress',
    startedAt: Date.now(),
    lastSeen: Date.now(),
    answers: Array(N).fill(null),
    answered: 0,
  };
}

// Score an attempt. how = 'submitted' (student pressed submit or the timer ended) or
// 'auto' (time ran out without a submission; the last autosaved answers are scored).
export function finalize(a, answers, how, reason) {
  const now = Date.now();
  a.answers = cleanAnswers(answers);
  a.answered = a.answers.filter(x => x != null).length;
  Object.assign(a, scoreOf(a.answers));
  a.status = how;
  if (reason === 'close') a.autoClosed = true;
  a.submittedAt = how === 'auto' ? deadline(a) : now;
  a.late = how === 'submitted' && now > deadline(a) + GRACE_MS;
  a.timeTaken = Math.min(a.submittedAt, deadline(a)) - a.startedAt;
  return a;
}

export const isVoidFirstAttempt = a =>
  !!a && (a.autoClosed === true || a.status === 'auto' || (a.timeTaken != null && a.timeTaken < 60_000));

export async function getAttempt(id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) return null;
  const raw = await db.hget(KEY.attempts, id);
  return raw ? JSON.parse(raw) : null;
}
export const putAttempt = a => { meritCache = null; return db.hset(KEY.attempts, a.id, JSON.stringify(a)); };
export const dropAttempt = id => { meritCache = null; return db.hdel(KEY.attempts, id); };

// Autosaved answers live in their own hash so a late autosave can never overwrite a submitted attempt.
export async function getProgress(id) {
  const raw = await db.hget(KEY.progress, id);
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}
export const putProgress = (id, answers) =>
  db.hset(KEY.progress, id, JSON.stringify({ answers: cleanAnswers(answers), at: Date.now() }));

function withProgress(a, p) {
  if (a.status === 'in_progress' && p) {
    a.answers = cleanAnswers(p.answers);
    a.answered = a.answers.filter(x => x != null).length;
    a.lastSeen = Math.max(a.lastSeen || 0, p.at || 0);
  }
  return a;
}

// Load one attempt with its latest autosave; scores it automatically if its time ran out.
export async function loadAttempt(id) {
  const a = await getAttempt(id);
  if (!a) return null;
  if (a.status === 'in_progress') {
    withProgress(a, await getProgress(id));
    if (isExpired(a)) { finalize(a, a.answers, 'auto'); await putAttempt(a); }
  }
  return a;
}

export async function allAttempts() {
  const [h, prog] = await Promise.all([db.hgetall(KEY.attempts), db.hgetall(KEY.progress)]);
  const list = [];
  for (const v of Object.values(h)) {
    let a;
    try { a = JSON.parse(v); } catch { continue; }
    if (a.status === 'in_progress') {
      let p = null;
      try { p = prog[a.id] ? JSON.parse(prog[a.id]) : null; } catch {}
      withProgress(a, p);
      if (isExpired(a)) { finalize(a, a.answers, 'auto'); await putAttempt(a); }
    }
    list.push(a);
  }
  return list;
}

export const getRoll = k => db.hget(KEY.rolls, k);
export const claimRoll = (k, id) => db.hsetnx(KEY.rolls, k, id);
export const setRoll = (k, id) => db.hset(KEY.rolls, k, id);

export async function deleteAttempt(id) {
  meritCache = null;
  const a = await getAttempt(id);
  await db.hdel(KEY.attempts, id);
  await db.hdel(KEY.progress, id);
  if (a) {
    const k = rollKey(a);
    if ((await db.hget(KEY.rolls, k)) === id) await db.hdel(KEY.rolls, k);
  }
}

export async function clearAll() {
  meritCache = null;
  await db.del(KEY.attempts);
  await db.del(KEY.rolls);
  await db.del(KEY.progress);
}

// What a student sees after submitting.
export function resultFor(a, settings) {
  return {
    status: a.status, late: !!a.late,
    name: a.name, phone: a.phone, city: a.city,
    score: a.score, correct: a.correct, wrong: a.wrong, skipped: a.skipped,
    timeTaken: a.timeTaken, total: N,
    answers: a.answers,
    key: settings.showReview ? QUESTIONS.map(q => q.a) : null,
    canRetake: !settings.oneAttempt && settings.open,
  };
}

let meritCache = null;
const MERIT_TTL_MS = 20_000;

// Public merit list: grouped by student mobile (ranked by first attempt); reattempts flagged with all scores.
export async function meritList(attemptId, withCity = false) {
  const now = Date.now();
  let cached = process.env.VERCEL && meritCache && (now - meritCache.at < MERIT_TTL_MS) ? meritCache : null;
  if (!cached) {
    const attempts = await allAttempts();
    const fin = attempts
      .filter(a => a.status !== 'in_progress')
      .sort((x, y) => x.startedAt - y.startedAt);

    const byStudent = new Map();
    for (const a of fin) {
      const key = rollKey(a) || norm(a.name).toLowerCase();
      let g = byStudent.get(key);
      if (!g) { g = []; byStudent.set(key, g); }
      g.push(a);
    }

    const mapped = [...byStudent.values()].map(g => {
      const meritIdx = g.length > 1 && isVoidFirstAttempt(g[0]) ? 1 : 0;
      return { g, meritIdx, merit: g[meritIdx] };
    });

    const entries = mapped.sort((ax, ay) => {
      const x = ax.merit, y = ay.merit;
      return y.score - x.score || x.timeTaken - y.timeTaken || x.startedAt - y.startedAt;
    });

    let lastRank = 0;
    const rows = entries.map(({ g, meritIdx, merit }, i) => {
      const prevMerit = i > 0 ? entries[i - 1].merit : null;
      const rank = prevMerit && merit.score === prevMerit.score ? lastRank : i + 1;
      lastRank = rank;
      const reattempted = g.length > 1;
      return {
        ids: g.map(x => x.id),
        rank,
        name: merit.name,
        score: merit.score,
        city: merit.city || '',
        reattempted,
        meritAttempt: meritIdx + 1,
        ...(reattempted ? {
          attempts: g.map((x, idx) => ({ n: idx + 1, score: x.score, timeTaken: x.timeTaken, merit: idx === meritIdx })),
        } : {}),
      };
    });
    cached = { at: now, rows };
    if (process.env.VERCEL) meritCache = cached;
  }

  let myRank = null, myIndex = -1;
  const ranks = cached.rows.map((r, i) => {
    if (attemptId && r.ids.includes(attemptId)) { myRank = r.rank; myIndex = i; }
    const item = { rank: r.rank, name: r.name, score: r.score, reattempted: r.reattempted };
    if (r.reattempted) {
      item.meritAttempt = r.meritAttempt;
      item.attempts = r.attempts;
    }
    if (withCity) item.city = r.city;
    return item;
  });

  return { ranks, totalRanked: ranks.length, myRank, myIndex };
}
