import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const COOKIE_NAME = 'tmf_session';
const SESSION_TTL_SEC = 60 * 60 * 24 * 30; // 30일 유지

function getAppPassword(): string {
  return (process.env.APP_PASSWORD ?? '').trim();
}

function getSigningSecret(): string {
  const custom = (process.env.APP_SESSION_SECRET ?? '').trim();
  if (custom) return custom;
  return `tmf-session-v1:${getAppPassword()}`;
}

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function isAuthEnabled(): boolean {
  return getAppPassword().length > 0;
}

export function verifyPassword(candidate: string): boolean {
  const expected = getAppPassword();
  if (!expected) return true;
  return safeEqual(candidate, expected);
}

export function createSessionToken(): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const payload = `v1.${exp}`;
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [ver, expStr, sig] = parts;
  if (ver !== 'v1') return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`${ver}.${expStr}`)
    .digest('base64url');
  return safeEqual(sig, expectedSig);
}

function parseCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const items = cookieHeader.split(';');
  for (const item of items) {
    const idx = item.indexOf('=');
    if (idx === -1) continue;
    const k = item.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(item.slice(idx + 1).trim());
    }
  }
  return undefined;
}

export function isRequestAuthenticated(req: Request): boolean {
  if (!isAuthEnabled()) return true;
  const token = parseCookie(req.headers.cookie, COOKIE_NAME);
  return verifySessionToken(token);
}

export function isValidCronSecret(req: Request): boolean {
  const expected = (process.env.CRON_SECRET ?? '').trim();
  if (!expected) return false;
  const headerVal =
    (typeof req.headers['x-cron-secret'] === 'string' ? req.headers['x-cron-secret'] : '') ||
    (typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
      ? req.headers.authorization.slice(7)
      : '');
  if (!headerVal) return false;
  return safeEqual(headerVal.trim(), expected);
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps =
    req.secure ||
    (typeof req.headers['x-forwarded-proto'] === 'string' &&
      req.headers['x-forwarded-proto'].includes('https'));
  const attrs = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SEC}`,
  ];
  if (isHttps) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}

const PUBLIC_API_PATHS = new Set([
  '/health',
  '/auth/status',
  '/auth/login',
  '/auth/logout',
  '/google/callback',
]);

const CRON_ALLOWED_PATHS = new Set(['/sync', '/email/send']);

export function requireAuthMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (!isAuthEnabled()) {
    next();
    return;
  }
  if (PUBLIC_API_PATHS.has(req.path)) {
    next();
    return;
  }
  if (CRON_ALLOWED_PATHS.has(req.path) && isValidCronSecret(req)) {
    next();
    return;
  }
  if (isRequestAuthenticated(req)) {
    next();
    return;
  }
  res.status(401).json({
    error: '로그인이 필요합니다.',
    authRequired: true,
  });
}
