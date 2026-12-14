import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import firebaseConfig from '../../firebase-applet-config.json';
import { adminAuth } from '../lib/firebase-admin.ts';
import { upsertSqlUser, type ChatUserIdentity } from '../db/chatRepo.ts';

export const CHAT_SESSION_COOKIE_NAME = 'aroos_chat_session';
const CHAT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const EPHEMERAL_CHAT_SECRET = crypto.randomBytes(32).toString('hex');

export interface AuthenticatedChatRequest extends Request {
  chatUser?: ChatUserIdentity;
}

function getChatSigningSecret(): string {
  const envSecret = process.env.CHAT_SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) return envSecret;
  const sqlSecret = process.env.SQL_PASSWORD?.trim();
  if (sqlSecret && sqlSecret.length >= 8) {
    return crypto.createHash('sha256').update(`aroos-chat:${sqlSecret}`).digest('hex');
  }
  return EPHEMERAL_CHAT_SECRET;
}

function timingSafeEqualsText(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function signChatSessionToken(user: ChatUserIdentity): {
  token: string;
  expiresAt: number;
} {
  const expiresAt = Date.now() + CHAT_SESSION_TTL_MS;
  const payload = Buffer.from(
    JSON.stringify({
      uid: user.uid,
      email: user.email || '',
      name: user.name || '',
      brandName: user.brandName || '',
      exp: expiresAt,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getChatSigningSecret())
    .update(payload)
    .digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt };
}

export function verifyChatSessionToken(token: string): ChatUserIdentity | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getChatSigningSecret())
    .update(payload)
    .digest('base64url');
  if (!timingSafeEqualsText(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: string;
      email?: string;
      name?: string;
      brandName?: string;
      exp?: number;
    };
    if (!parsed.uid || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return {
      uid: String(parsed.uid),
      email: String(parsed.email || ''),
      name: String(parsed.name || ''),
      brandName: String(parsed.brandName || ''),
    };
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  const forwarded = req.headers['x-forwarded-proto'];
  if (typeof forwarded === 'string' && forwarded.split(',')[0]?.trim().toLowerCase() === 'https') {
    return true;
  }
  return process.env.NODE_ENV === 'production';
}

export function setChatSessionCookie(req: Request, res: Response, token: string): void {
  const secure = isSecureRequest(req);
  const parts = [
    `${CHAT_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(CHAT_SESSION_TTL_MS / 1000)}`,
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    parts.push('Secure', 'Partitioned');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearChatSessionCookie(req: Request, res: Response): void {
  const secure = isSecureRequest(req);
  const parts = [
    `${CHAT_SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) {
    parts.push('Secure', 'Partitioned');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function decodeFirestoreValue(val: Record<string, unknown> | undefined): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    const arr = (val.arrayValue as { values?: Record<string, unknown>[] })?.values || [];
    return arr.map((item) => decodeFirestoreValue(item));
  }
  if ('mapValue' in val) {
    const fields = (val.mapValue as { fields?: Record<string, Record<string, unknown>> })?.fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function decodeFirestoreDocument(docObj: {
  name?: string;
  fields?: Record<string, Record<string, unknown>>;
}): Record<string, unknown> | null {
  if (!docObj?.fields) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(docObj.fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  if (!out.id && typeof docObj.name === 'string') {
    const segments = docObj.name.split('/');
    out.id = segments[segments.length - 1] || '';
  }
  return out;
}

async function queryFirestoreUsers(
  fieldPath: string,
  value: string,
  limitCount = 5
): Promise<Record<string, unknown>[]> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(
    firebaseConfig.firestoreDatabaseId || '(default)'
  )}/documents:runQuery?key=${encodeURIComponent(firebaseConfig.apiKey)}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'users' }],
        where: {
          fieldFilter: {
            field: { fieldPath },
            op: 'EQUAL',
            value: { stringValue: value },
          },
        },
        limit: limitCount,
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`Firestore REST query failed (${response.status})`);
  }

  const rows = (await response.json()) as Array<{
    document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
  }>;

  return rows
    .map((r) => (r.document ? decodeFirestoreDocument(r.document) : null))
    .filter((doc): doc is Record<string, unknown> => Boolean(doc));
}

async function getFirestoreDocByPath(
  collectionName: string,
  docId: string
): Promise<Record<string, unknown> | null> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(
    firebaseConfig.firestoreDatabaseId || '(default)'
  )}/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(
    docId
  )}?key=${encodeURIComponent(firebaseConfig.apiKey)}`;

  const response = await fetch(url);
  if (response.status === 404) return null;
  if (!response.ok) return null;
  const docObj = (await response.json()) as {
    name?: string;
    fields?: Record<string, Record<string, unknown>>;
  };
  return decodeFirestoreDocument(docObj);
}

function verifyStoredPasswordNode(plainInput: string, storedPassword?: unknown): boolean {
  const stored = typeof storedPassword === 'string' ? storedPassword : '';
  if (!stored || !plainInput) return false;

  if (stored.startsWith('pbkdf2_sha256$')) {
    const rest = stored.slice('pbkdf2_sha256$'.length);
    const parts = rest.split('$');
    if (parts.length !== 3) return false;
    const iterations = Number(parts[0]);
    const saltHex = parts[1];
    const expectedHex = parts[2];
    if (
      !Number.isFinite(iterations) ||
      iterations <= 0 ||
      !saltHex ||
      !/^[0-9a-f]+$/i.test(saltHex) ||
      !expectedHex
    ) {
      return false;
    }
    const derivedHex = crypto
      .pbkdf2Sync(plainInput, Buffer.from(saltHex, 'hex'), iterations, 32, 'sha256')
      .toString('hex');
    return timingSafeEqualsText(derivedHex, expectedHex);
  }

  if (stored.startsWith('sha256$')) {
    const rest = stored.slice('sha256$'.length);
    const parts = rest.split('$');
    if (parts.length !== 2) return false;
    const [saltHex, expectedHex] = parts;
    if (!saltHex || !expectedHex) return false;
    const computed = crypto
      .createHash('sha256')
      .update(`${saltHex}:${plainInput}`)
      .digest('hex');
    return timingSafeEqualsText(computed, expectedHex);
  }

  return timingSafeEqualsText(plainInput, stored);
}

export async function verifyPasswordAgainstFirestoreUser(
  identifier: string,
  password: string
): Promise<{ ok: true; user: ChatUserIdentity } | { ok: false; status: number; error: string }> {
  const trimmed = identifier.trim();
  const cleanLower = trimmed.toLowerCase();
  if (!trimmed || !password) {
    return { ok: false, status: 400, error: 'Email dan kata sandi wajib diisi.' };
  }

  try {
    const candidatesById = new Map<string, Record<string, unknown>>();

    if (cleanLower.includes('@')) {
      const emailHash = crypto.createHash('sha256').update(cleanLower).digest('hex');
      const regDoc = await getFirestoreDocByPath('email_registry', emailHash);
      if (regDoc && typeof regDoc.userId === 'string' && regDoc.userId) {
        const userDoc = await getFirestoreDocByPath('users', regDoc.userId);
        if (userDoc && typeof userDoc.id === 'string') {
          candidatesById.set(userDoc.id, userDoc);
        }
      }
      if (candidatesById.size === 0) {
        const emailMatches = await queryFirestoreUsers('email', cleanLower, 3);
        for (const u of emailMatches) {
          if (typeof u.id === 'string') candidatesById.set(u.id, u);
        }
      }
    } else {
      const [nameMatches, brandMatches] = await Promise.all([
        queryFirestoreUsers('name', trimmed, 5),
        queryFirestoreUsers('sellerProfile.brandName', trimmed, 5),
      ]);
      for (const u of [...nameMatches, ...brandMatches]) {
        if (typeof u.id === 'string') candidatesById.set(u.id, u);
      }
    }

    const candidates = Array.from(candidatesById.values());
    if (candidates.length === 0) {
      return { ok: false, status: 401, error: 'Akun tidak ditemukan.' };
    }

    const matched = candidates.filter((u) => verifyStoredPasswordNode(password, u.password));
    if (matched.length !== 1) {
      return { ok: false, status: 401, error: 'Email atau kata sandi tidak valid.' };
    }

    const account = matched[0];
    if (account.accountStatus === 'blocked' || account.accountStatus === 'banned') {
      return {
        ok: false,
        status: 403,
        error: 'Akun Anda sedang dibatasi oleh admin.',
      };
    }

    const sellerProfile =
      account.sellerProfile && typeof account.sellerProfile === 'object'
        ? (account.sellerProfile as Record<string, unknown>)
        : null;

    const user: ChatUserIdentity = {
      uid: String(account.id || ''),
      email: typeof account.email === 'string' ? account.email : '',
      name: typeof account.name === 'string' ? account.name : '',
      brandName:
        sellerProfile && typeof sellerProfile.brandName === 'string'
          ? sellerProfile.brandName
          : '',
    };

    try {
      await upsertSqlUser(user);
    } catch (sqlErr) {
      console.warn('[ChatAuth] upsertSqlUser warning (password auth):', sqlErr);
    }
    return { ok: true, user };
  } catch (err) {
    console.error('[ChatAuth] verifyPasswordAgainstFirestoreUser error:', err);
    return {
      ok: false,
      status: 500,
      error: 'Gagal memverifikasi sesi chat di server.',
    };
  }
}

export async function verifyLegacyAccountCredentials(
  identifier: string,
  password: string
): Promise<
  | {
      ok: true;
      userId: string;
      email: string;
      name: string;
      brandName: string;
      alreadyAuthLinked: boolean;
    }
  | { ok: false; status: number; error: string }
> {
  const trimmed = identifier.trim();
  const cleanLower = trimmed.toLowerCase();
  if (!trimmed || !password) {
    return { ok: false, status: 400, error: 'Email dan kata sandi wajib diisi.' };
  }

  try {
    const candidatesById = new Map<string, Record<string, unknown>>();

    if (cleanLower.includes('@')) {
      const emailHash = crypto.createHash('sha256').update(cleanLower).digest('hex');
      const regDoc = await getFirestoreDocByPath('email_registry', emailHash);
      if (regDoc && typeof regDoc.userId === 'string' && regDoc.userId) {
        const userDoc = await getFirestoreDocByPath('users', regDoc.userId);
        if (userDoc && typeof userDoc.id === 'string') {
          candidatesById.set(userDoc.id, userDoc);
        }
      }
      if (candidatesById.size === 0) {
        const emailMatches = await queryFirestoreUsers('email', cleanLower, 3);
        for (const u of emailMatches) {
          if (typeof u.id === 'string') candidatesById.set(u.id, u);
        }
      }
    } else {
      const [nameMatches, brandMatches] = await Promise.all([
        queryFirestoreUsers('name', trimmed, 5),
        queryFirestoreUsers('sellerProfile.brandName', trimmed, 5),
      ]);
      for (const u of [...nameMatches, ...brandMatches]) {
        if (typeof u.id === 'string') candidatesById.set(u.id, u);
      }
    }

    const candidates = Array.from(candidatesById.values());
    if (candidates.length === 0) {
      return { ok: false, status: 401, error: 'Email atau kata sandi tidak valid.' };
    }

    const matched = candidates.filter((u) => verifyStoredPasswordNode(password, u.password));
    if (matched.length !== 1) {
      return { ok: false, status: 401, error: 'Email atau kata sandi tidak valid.' };
    }

    const account = matched[0];
    if (account.accountStatus === 'blocked' || account.accountStatus === 'banned') {
      return {
        ok: false,
        status: 403,
        error: 'Akun Anda sedang dibatasi oleh admin.',
      };
    }

    const sellerProfile =
      account.sellerProfile && typeof account.sellerProfile === 'object'
        ? (account.sellerProfile as Record<string, unknown>)
        : null;

    return {
      ok: true,
      userId: String(account.id || ''),
      email: typeof account.email === 'string' ? account.email : '',
      name: typeof account.name === 'string' ? account.name : '',
      brandName:
        sellerProfile && typeof sellerProfile.brandName === 'string'
          ? sellerProfile.brandName
          : '',
      alreadyAuthLinked: Boolean(typeof account.authUid === 'string' && account.authUid.trim()),
    };
  } catch (err) {
    console.error('[Auth] verifyLegacyAccountCredentials error:', err);
    return {
      ok: false,
      status: 500,
      error: 'Gagal memeriksa akun di server. Silakan coba lagi.',
    };
  }
}

export async function sendOfficialFirebasePasswordReset(
  rawEmail: string
): Promise<
  | { ok: true }
  | { ok: false; status: number; code?: string; error: string }
> {
  const email = rawEmail.trim().toLowerCase();
  const apiKey = firebaseConfig.apiKey;
  const sendOobUrl = `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(
    apiKey
  )}`;

  const callSendOob = async () => {
    const resp = await fetch(sendOobUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'PASSWORD_RESET',
        email,
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    return { ok: resp.ok, status: resp.status, errorMsg: json?.error?.message || '' };
  };

  try {
    const firstAttempt = await callSendOob();
    if (firstAttempt.ok) {
      return { ok: true };
    }

    if (firstAttempt.errorMsg.includes('TOO_MANY_ATTEMPTS_TRY_LATER')) {
      return {
        ok: false,
        status: 429,
        code: 'TOO_MANY_ATTEMPTS_TRY_LATER',
        error: 'Terlalu banyak permintaan reset ke server email. Silakan tunggu beberapa menit.',
      };
    }

    if (firstAttempt.errorMsg.includes('OPERATION_NOT_ALLOWED')) {
      return {
        ok: false,
        status: 400,
        code: 'EMAIL_PROVIDER_DISABLED',
        error:
          'Autentikasi Email/Password belum diaktifkan di Firebase Console (Authentication > Sign-in method).',
      };
    }

    if (firstAttempt.errorMsg.includes('EMAIL_NOT_FOUND')) {
      // Check if this email belongs to a legacy Firestore user who has not yet been bridged to Firebase Auth
      const emailHash = crypto.createHash('sha256').update(email).digest('hex');
      const regDoc = await getFirestoreDocByPath('email_registry', emailHash).catch(() => null);
      let legacyUserDoc: Record<string, unknown> | null = null;
      if (regDoc && typeof regDoc.userId === 'string' && regDoc.userId) {
        legacyUserDoc = await getFirestoreDocByPath('users', regDoc.userId).catch(() => null);
      }
      if (!legacyUserDoc) {
        const matches = await queryFirestoreUsers('email', email, 1).catch(() => []);
        legacyUserDoc = matches[0] || null;
      }

      if (legacyUserDoc && legacyUserDoc.accountStatus !== 'banned') {
        // Provision Firebase Auth account with a discarded 256-bit cryptographically random password
        // so the user can immediately receive an official Firebase Auth password reset link.
        const discardedRandomSecret = `${crypto.randomBytes(32).toString('hex')}Aa1!`;
        const signUpUrl = `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(
          apiKey
        )}`;
        const signUpResp = await fetch(signUpUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email,
            password: discardedRandomSecret,
            returnSecureToken: false,
          }),
        });
        if (signUpResp.ok) {
          const secondAttempt = await callSendOob();
          if (secondAttempt.ok) {
            return { ok: true };
          }
        }
      }

      // Uniform anti-enumeration success even when email is not registered
      return { ok: true };
    }

    if (firstAttempt.errorMsg.includes('INVALID_EMAIL')) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_EMAIL',
        error: 'Format alamat email tidak valid.',
      };
    }

    // Do not leak whether an address exists on unknown client errors
    return { ok: true };
  } catch (err) {
    console.error('[Auth] sendOfficialFirebasePasswordReset error:', err);
    return {
      ok: false,
      status: 500,
      error: 'Gagal menghubungi server verifikasi email. Silakan coba lagi.',
    };
  }
}

export async function verifyFirebaseIdTokenToChatUser(
  idToken: string,
  hints?: { name?: string; brandName?: string }
): Promise<ChatUserIdentity> {
  const decoded = await adminAuth.verifyIdToken(idToken);
  let existingDoc = await getFirestoreDocByPath('users', decoded.uid).catch(() => null);

  if (!existingDoc) {
    const authMatches = await queryFirestoreUsers('authUid', decoded.uid, 1).catch(() => []);
    if (authMatches[0]) {
      existingDoc = authMatches[0];
    } else if (decoded.email) {
      const cleanEmail = decoded.email.trim().toLowerCase();
      const emailHash = crypto.createHash('sha256').update(cleanEmail).digest('hex');
      const regDoc = await getFirestoreDocByPath('email_registry', emailHash).catch(() => null);
      if (regDoc && typeof regDoc.userId === 'string' && regDoc.userId) {
        existingDoc = await getFirestoreDocByPath('users', regDoc.userId).catch(() => null);
      }
    }
  }

  const sellerProfile =
    existingDoc?.sellerProfile && typeof existingDoc.sellerProfile === 'object'
      ? (existingDoc.sellerProfile as Record<string, unknown>)
      : null;

  if (existingDoc?.accountStatus === 'blocked' || existingDoc?.accountStatus === 'banned') {
    throw new Error('ACCOUNT_RESTRICTED');
  }

  const resolvedUid =
    existingDoc && typeof existingDoc.id === 'string' && existingDoc.id.trim()
      ? existingDoc.id.trim()
      : decoded.uid;

  const user: ChatUserIdentity = {
    uid: resolvedUid,
    email:
      decoded.email ||
      (typeof existingDoc?.email === 'string' ? existingDoc.email : '') ||
      '',
    name:
      (typeof existingDoc?.name === 'string' && existingDoc.name) ||
      hints?.name ||
      decoded.name ||
      'Pengguna AROOS',
    brandName:
      (sellerProfile && typeof sellerProfile.brandName === 'string' && sellerProfile.brandName) ||
      hints?.brandName ||
      '',
  };

  try {
    await upsertSqlUser(user);
  } catch (sqlErr) {
    console.warn('[ChatAuth] upsertSqlUser warning (firebase auth):', sqlErr);
  }
  return user;
}

export async function resolveChatUserFromTokenOrCookie(
  rawToken?: string,
  cookieHeader?: string
): Promise<ChatUserIdentity | null> {
  const token = (rawToken || '').trim();
  if (token) {
    const sessionUser = verifyChatSessionToken(token);
    if (sessionUser) {
      return sessionUser;
    }
    try {
      return await verifyFirebaseIdTokenToChatUser(token);
    } catch {
      return null;
    }
  }

  const cookies = parseCookieHeader(cookieHeader);
  const cookieToken = cookies[CHAT_SESSION_COOKIE_NAME];
  if (cookieToken) {
    return verifyChatSessionToken(cookieToken);
  }
  return null;
}

export async function requireChatAuth(
  req: AuthenticatedChatRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  const user = await resolveChatUserFromTokenOrCookie(bearerToken, req.headers.cookie);
  if (!user) {
    res.status(401).json({
      code: 'CHAT_AUTH_REQUIRED',
      error: 'Sesi chat belum terverifikasi. Silakan masuk ulang untuk mengakses chat.',
    });
    return;
  }

  req.chatUser = user;
  next();
}
