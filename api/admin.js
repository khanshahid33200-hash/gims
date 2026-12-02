// Admin API. Every action except 'login' needs the token returned by 'login'.
import { json, readJson, handle, HttpError } from '../lib/http.js';
import { checkLogin, makeToken, requireAdmin } from '../lib/auth.js';
import { TEST } from '../lib/config.js';
import { QUESTIONS } from '../lib/questions.js';
import { storeKind } from '../lib/store.js';
import { N, DURATION_MS, allAttempts, getSettings, saveSettings, deleteAttempt, clearAll } from '../lib/attempts.js';

const wait = ms => new Promise(r => setTimeout(r, ms));

export const POST = handle(async request => {
  const b = await readJson(request);

  if (b.action === 'login') {
    if (!checkLogin(b.email, b.password)) {
      await wait(700); // slows down password guessing
      throw new HttpError(401, 'Wrong email or password.');
    }
    return json({ token: makeToken() });
  }

  requireAdmin(request);

  switch (b.action) {
    case 'data': {
      const [attempts, settings] = await Promise.all([allAttempts(), getSettings()]);
      attempts.sort((x, y) => y.startedAt - x.startedAt);
      return json({
        attempts, settings, storage: storeKind, serverNow: Date.now(),
        test: { ...TEST, total: N, durationMs: DURATION_MS },
        questions: QUESTIONS,
      });
    }
    case 'settings':
      return json({ settings: await saveSettings(b.settings || {}) });
    case 'delete':
      if (typeof b.id !== 'string') throw new HttpError(400, 'Missing id.');
      await deleteAttempt(b.id);
      return json({ ok: true });
    case 'clear':
      if (b.confirm !== 'DELETE') throw new HttpError(400, 'Type DELETE to confirm.');
      await clearAll();
      return json({ ok: true });
    default:
      throw new HttpError(400, 'Unknown action.');
  }
});
