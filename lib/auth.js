// Admin login. The admin email and password come from the ADMIN_EMAIL and ADMIN_PASSWORD
// environment variables (locally: the git-ignored .env file; on Vercel: Settings → Environment
// Variables). Login is refused until both are set.
import crypto from 'node:crypto';
import { HttpError } from './http.js';

const SESSION_MS = 12 * 60 * 60 * 1000;

export const adminEmail = () => (process.env.ADMIN_EMAIL || '').trim().toLowerCase() || null;
export const adminPassword = () => process.env.ADMIN_PASSWORD || null;
const configured = () => !!(adminEmail() && adminPassword());

const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const secret = () => process.env.SESSION_SECRET || 'mock-test:' + adminEmail() + ':' + adminPassword();
const sign = s => crypto.createHmac('sha256', secret()).update(s).digest('base64url');

export function checkLogin(email, password) {
  if (!configured()) throw new HttpError(503, 'Admin login is not set up. Add ADMIN_EMAIL and ADMIN_PASSWORD in Vercel → Settings → Environment Variables, then redeploy.');
  // Both comparisons always run so timing does not reveal which one was wrong.
  const okEmail = typeof email === 'string' && same(email.trim().toLowerCase(), adminEmail());
  const okPass = typeof password === 'string' && same(password, adminPassword());
  return okEmail && okPass;
}

export function makeToken() {
  const exp = String(Date.now() + SESSION_MS);
  return exp + '.' + sign(exp);
}

export function requireAdmin(request) {
  const h = request.headers.get('authorization') || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  const [exp, sig] = t.split('.');
  const ok = configured() && exp && sig && Number(exp) > Date.now() &&
    crypto.timingSafeEqual(sha(sig), sha(sign(exp)));
  if (!ok) throw new HttpError(401, 'Please log in again.');
}
