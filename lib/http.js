import { StoreMissing } from './store.js';

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export async function readJson(request) {
  const text = await request.text();
  if (text.length > 200_000) throw new HttpError(413, 'Request too large.');
  try { return JSON.parse(text || '{}'); } catch { throw new HttpError(400, 'Invalid request.'); }
}

// Wraps a handler so thrown errors become clean JSON responses.
export function handle(fn) {
  return async request => {
    try {
      return await fn(request);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...(e.extra || {}) }, e.status);
      if (e instanceof StoreMissing) return json({ error: e.message }, 503);
      console.error(e);
      return json({ error: 'Server error. Please try again.' }, 500);
    }
  };
}
