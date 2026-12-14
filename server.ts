import 'dotenv/config';
import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import {
  canUserAccessConversation,
  ensureChatSchema,
  getConversationById,
  isChatSqlAvailable,
  isSqlUnavailableError,
  listConversationsForUser,
  listMessagesForConversation,
  markMessagesAsRead,
  patchConversation,
  sendConversationMessageBatch,
  syncSellerProfileToConversations,
  updateMessageOfferStatus,
  updateTypingStatus,
  upsertConversation,
  type ChatUserIdentity,
} from './src/db/chatRepo.ts';
import {
  clearChatSessionCookie,
  requireChatAuth,
  resolveChatUserFromTokenOrCookie,
  sendOfficialFirebasePasswordReset,
  setChatSessionCookie,
  signChatSessionToken,
  verifyFirebaseIdTokenToChatUser,
  verifyLegacyAccountCredentials,
  verifyPasswordAgainstFirestoreUser,
  type AuthenticatedChatRequest,
} from './src/middleware/auth.ts';
import type { ChatConversation, ChatMessage, OfferStatus } from './src/types/index.ts';

const EPHEMERAL_ADMIN_SECRET = crypto.randomBytes(32).toString('hex');

interface ClaimedAdminCredentials {
  saltHex: string;
  hashHex: string;
}

let claimedAdminCredentials: ClaimedAdminCredentials | null = null;

function getEnvAdminPassword(): string | null {
  const envPass = process.env.SUPERADMIN_PASSWORD?.trim();
  return envPass && envPass.length > 0 ? envPass : null;
}

function isAdminConfigured(): boolean {
  return Boolean(getEnvAdminPassword() || claimedAdminCredentials);
}

function hashSecretScrypt(password: string, saltHex: string): string {
  return crypto.scryptSync(password, saltHex, 64).toString('hex');
}

function verifyClaimedAdminPassword(password: string): boolean {
  if (!claimedAdminCredentials) return false;
  const candidateHex = hashSecretScrypt(password, claimedAdminCredentials.saltHex);
  return timingSafeEqualsText(candidateHex, claimedAdminCredentials.hashHex);
}

function getAdminSigningSecret(): string {
  const envSecret = process.env.SUPERADMIN_SESSION_SECRET?.trim();
  return envSecret && envSecret.length >= 16 ? envSecret : EPHEMERAL_ADMIN_SECRET;
}

function createRateLimiter(options: { windowMs: number; maxRequests: number; message: string }) {
  const buckets = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const ip =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
        : undefined) ||
      req.ip ||
      req.socket.remoteAddress ||
      'unknown';
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const recent = (buckets.get(ip) || []).filter((ts) => ts > cutoff);
    if (recent.length >= options.maxRequests) {
      res.status(429).json({ error: options.message });
      return;
    }
    recent.push(now);
    buckets.set(ip, recent);
    if (buckets.size > 500) {
      for (const [key, timestamps] of buckets.entries()) {
        if (timestamps.every((t) => t <= cutoff)) {
          buckets.delete(key);
        }
      }
    }
    next();
  };
}

const adminAuthLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 10,
  message: 'Terlalu banyak percobaan login Superadmin. Coba lagi dalam 1 menit.',
});

const chatAuthLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 25,
  message: 'Terlalu banyak percobaan verifikasi chat. Coba lagi dalam 1 menit.',
});

const legacyLoginLimiter = createRateLimiter({
  windowMs: 5 * 60_000,
  maxRequests: 15,
  message: 'Terlalu banyak percobaan login. Tunggu beberapa menit sebelum mencoba lagi.',
});

const passwordResetIpLimiter = createRateLimiter({
  windowMs: 10 * 60_000,
  maxRequests: 8,
  message: 'Terlalu banyak permintaan atur ulang kata sandi dari perangkat Anda. Coba lagi dalam 10 menit.',
});

const passwordResetEmailBuckets = new Map<string, number[]>();
const PASSWORD_RESET_COOLDOWN_MS = 60_000;
const PASSWORD_RESET_EMAIL_WINDOW_MS = 15 * 60_000;
const PASSWORD_RESET_EMAIL_MAX_REQUESTS = 3;

const VALID_OFFER_STATUSES = new Set<OfferStatus>(['accepted', 'pending', 'rejected', 'countered']);

function timingSafeEqualsText(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function signAdminToken(username: string): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ sub: username, role: 'superadmin', exp: expiresAt })).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAdminSigningSecret())
    .update(payload)
    .digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt };
}

function verifyAdminToken(token: string): { valid: boolean; sub?: string; exp?: number } {
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false };
  const [payload, sig] = parts;
  if (!payload || !sig) return { valid: false };
  const expectedSig = crypto
    .createHmac('sha256', getAdminSigningSecret())
    .update(payload)
    .digest('base64url');
  if (!timingSafeEqualsText(sig, expectedSig)) return { valid: false };
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      role?: string;
      exp?: number;
    };
    if (parsed.role !== 'superadmin' || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return { valid: false };
    }
    return { valid: true, sub: parsed.sub, exp: parsed.exp };
  } catch {
    return { valid: false };
  }
}

interface ChatSocketClient {
  ws: WebSocket;
  user: ChatUserIdentity | null;
  isAlive: boolean;
}

function sendChatRouteError(res: Response, err: unknown, fallbackError: string) {
  if (isSqlUnavailableError(err)) {
    res.status(503).json({
      code: 'CHAT_BACKEND_UNAVAILABLE',
      error: 'Server chat SQL sedang tidak tersedia.',
    });
    return;
  }
  res.status(500).json({ error: fallbackError });
}

async function ensureChatSqlReady(res: Response): Promise<boolean> {
  if (isChatSqlAvailable()) return true;
  const ready = await ensureChatSchema();
  if (!ready) {
    res.status(503).json({
      code: 'CHAT_BACKEND_UNAVAILABLE',
      error: 'Server chat SQL sedang tidak tersedia.',
    });
    return false;
  }
  return true;
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.set('trust proxy', 1);
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=()');
    next();
  });
  app.use(express.json({ limit: '5mb' }));

  const initialSqlReady = await ensureChatSchema();
  if (!initialSqlReady) {
    console.warn('[Server] Cloud SQL chat schema not initialized at startup; chat clients will auto-fallback to Firestore if SQL remains unavailable.');
  }

  const wsClients = new Set<ChatSocketClient>();

  function broadcastToConversationParticipants(
    conv: Pick<ChatConversation, 'buyerId' | 'sellerId' | 'storeName' | 'product'>,
    event: Record<string, unknown>
  ) {
    const serialized = JSON.stringify(event);
    for (const client of wsClients) {
      if (client.ws.readyState !== WebSocket.OPEN || !client.user) continue;
      if (canUserAccessConversation(conv, client.user)) {
        try {
          client.ws.send(serialized);
        } catch {}
      }
    }
  }

  // Superadmin status & first-run claim endpoints (no hardcoded default password)
  app.get('/api/admin/status', (_req: Request, res: Response) => {
    const envManaged = Boolean(getEnvAdminPassword());
    res.json({
      configured: isAdminConfigured(),
      envManaged,
    });
  });

  app.post('/api/admin/claim', adminAuthLimiter, (req: Request, res: Response) => {
    if (getEnvAdminPassword()) {
      res.status(403).json({ error: 'Kata sandi Superadmin sudah dikelola melalui variabel lingkungan server.' });
      return;
    }
    if (claimedAdminCredentials) {
      res.status(409).json({ error: 'Kata sandi Superadmin sudah pernah diatur pada sesi server ini.' });
      return;
    }
    const body = (req.body || {}) as { password?: unknown };
    const password = typeof body.password === 'string' ? body.password.trim() : '';
    const weakAdminPasswords = new Set([
      'admin123',
      'admin1234',
      'admin12345',
      '12345678',
      '123456789',
      '1234567890',
      'password',
      'password123',
      'qwerty123',
      'aroos123',
    ]);
    const hasLetterAndDigit = /[a-zA-Z]/.test(password) && /[0-9]/.test(password);
    if (
      password.length < 8 ||
      weakAdminPasswords.has(password.toLowerCase()) ||
      (password.length < 12 && !hasLetterAndDigit)
    ) {
      res.status(400).json({
        error: 'Gunakan minimal 8 karakter dengan kombinasi huruf & angka (tidak boleh sandi umum).',
      });
      return;
    }
    const saltHex = crypto.randomBytes(16).toString('hex');
    const hashHex = hashSecretScrypt(password, saltHex);
    claimedAdminCredentials = { saltHex, hashHex };

    const { token, expiresAt } = signAdminToken('admin');
    res.json({
      token,
      expiresAt,
      admin: {
        id: 'superadmin-root',
        name: 'Superadmin AROOS',
        username: 'admin',
      },
    });
  });

  // Superadmin authentication endpoint (server-verified, no client secrets)
  app.post('/api/admin/login', adminAuthLimiter, (req: Request, res: Response) => {
    const body = (req.body || {}) as { identifier?: unknown; password?: unknown };
    const identifier = typeof body.identifier === 'string' ? body.identifier.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!identifier || !password) {
      res.status(400).json({ error: 'Username dan kata sandi wajib diisi.' });
      return;
    }

    if (!isAdminConfigured()) {
      res.status(403).json({ error: 'Superadmin belum dikonfigurasi. Atur kata sandi Superadmin terlebih dahulu.' });
      return;
    }

    const envPass = getEnvAdminPassword();
    const isPasswordValid = envPass
      ? timingSafeEqualsText(password, envPass)
      : verifyClaimedAdminPassword(password);

    if (identifier !== 'admin' || !isPasswordValid) {
      res.status(401).json({ error: 'Kredensial Superadmin tidak valid.' });
      return;
    }

    const { token, expiresAt } = signAdminToken('admin');
    res.json({
      token,
      expiresAt,
      admin: {
        id: 'superadmin-root',
        name: 'Superadmin AROOS',
        username: 'admin',
      },
    });
  });

  app.get('/api/admin/verify', (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ valid: false, error: 'Token tidak ditemukan.' });
      return;
    }
    const result = verifyAdminToken(token);
    if (!result.valid) {
      res.status(401).json({ valid: false, error: 'Sesi Superadmin tidak valid atau kedaluwarsa.' });
      return;
    }
    res.json({ valid: true, username: result.sub, expiresAt: result.exp });
  });

  // ── Cloud SQL Chat Auth Session Routes ──────────────────────────────────
  app.get('/api/chat/session', async (req: Request, res: Response) => {
    const sqlReady = isChatSqlAvailable() || (await ensureChatSchema());
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const user = await resolveChatUserFromTokenOrCookie(bearer, req.headers.cookie);
    if (!user) {
      res.status(401).json({
        authenticated: false,
        backend: sqlReady ? 'cloudsql' : 'firestore',
      });
      return;
    }
    res.json({
      authenticated: true,
      user,
      backend: sqlReady ? 'cloudsql' : 'firestore',
    });
  });

  app.post('/api/chat/session/firebase', chatAuthLimiter, async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const body = (req.body || {}) as { idToken?: unknown; name?: unknown; brandName?: unknown };
    const idToken =
      bearer || (typeof body.idToken === 'string' ? body.idToken.trim() : '');

    if (!idToken) {
      res.status(400).json({ error: 'Token Firebase tidak ditemukan.' });
      return;
    }

    try {
      const user = await verifyFirebaseIdTokenToChatUser(idToken, {
        name: typeof body.name === 'string' ? body.name.trim() : undefined,
        brandName: typeof body.brandName === 'string' ? body.brandName.trim() : undefined,
      });
      const { token, expiresAt } = signChatSessionToken(user);
      setChatSessionCookie(req, res, token);
      res.json({ token, expiresAt, user });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'ACCOUNT_RESTRICTED') {
        res.status(403).json({ error: 'Akun Anda sedang dibatasi oleh admin.' });
        return;
      }
      res.status(401).json({ error: 'Token Firebase tidak valid atau kedaluwarsa.' });
    }
  });

  app.post('/api/chat/session/password', chatAuthLimiter, async (req: Request, res: Response) => {
    const body = (req.body || {}) as { identifier?: unknown; password?: unknown };
    const identifier = typeof body.identifier === 'string' ? body.identifier : '';
    const password = typeof body.password === 'string' ? body.password : '';

    const result = await verifyPasswordAgainstFirestoreUser(identifier, password);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    const { token, expiresAt } = signChatSessionToken(result.user);
    setChatSessionCookie(req, res, token);
    res.json({ token, expiresAt, user: result.user });
  });

  app.post('/api/chat/logout', (req: Request, res: Response) => {
    clearChatSessionCookie(req, res);
    res.json({ ok: true });
  });

  // ── Official Firebase Auth Password Reset & Legacy Migration Routes ─────
  app.post('/api/auth/request-password-reset', passwordResetIpLimiter, async (req: Request, res: Response) => {
    const body = (req.body || {}) as { email?: unknown };
    const cleanEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Masukkan alamat email yang valid.' });
      return;
    }

    const now = Date.now();
    const cutoff = now - PASSWORD_RESET_EMAIL_WINDOW_MS;
    const recent = (passwordResetEmailBuckets.get(cleanEmail) || []).filter((ts) => ts > cutoff);

    const lastSentAt = recent.length > 0 ? recent[recent.length - 1] : 0;
    if (lastSentAt > 0 && now - lastSentAt < PASSWORD_RESET_COOLDOWN_MS) {
      const waitSeconds = Math.max(
        1,
        Math.ceil((PASSWORD_RESET_COOLDOWN_MS - (now - lastSentAt)) / 1000)
      );
      res.status(429).json({
        error: `Tunggu ${waitSeconds} detik sebelum mengirim ulang link reset.`,
        cooldownSeconds: waitSeconds,
      });
      return;
    }

    if (recent.length >= PASSWORD_RESET_EMAIL_MAX_REQUESTS) {
      res.status(429).json({
        error: 'Batas percobaan reset untuk email ini tercapai (maks. 3x dalam 15 menit). Silakan coba lagi nanti.',
      });
      return;
    }

    const result = await sendOfficialFirebasePasswordReset(cleanEmail);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }

    recent.push(now);
    passwordResetEmailBuckets.set(cleanEmail, recent);
    if (passwordResetEmailBuckets.size > 500) {
      for (const [key, timestamps] of passwordResetEmailBuckets.entries()) {
        if (timestamps.every((t) => t <= cutoff)) {
          passwordResetEmailBuckets.delete(key);
        }
      }
    }

    res.json({
      ok: true,
      cooldownSeconds: Math.floor(PASSWORD_RESET_COOLDOWN_MS / 1000),
      message: 'Link reset dikirim. Periksa kotak masuk atau folder spam email Anda.',
    });
  });

  app.post('/api/auth/verify-legacy-login', legacyLoginLimiter, async (req: Request, res: Response) => {
    const body = (req.body || {}) as { identifier?: unknown; password?: unknown };
    const identifier = typeof body.identifier === 'string' ? body.identifier : '';
    const password = typeof body.password === 'string' ? body.password : '';

    const result = await verifyLegacyAccountCredentials(identifier, password);
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }

    res.json({
      ok: true,
      userId: result.userId,
      email: result.email,
      name: result.name,
      brandName: result.brandName,
      alreadyAuthLinked: result.alreadyAuthLinked,
    });
  });

  // ── Cloud SQL Chat REST API (PostgreSQL + Real-Time WebSocket Broadcast) ─
  app.get('/api/chat/conversations', requireChatAuth, async (req: AuthenticatedChatRequest, res: Response) => {
    if (!(await ensureChatSqlReady(res))) return;
    try {
      const conversations = await listConversationsForUser(req.chatUser!);
      res.json({ conversations });
    } catch (err) {
      console.error('GET /api/chat/conversations failed:', err);
      sendChatRouteError(res, err, 'Gagal memuat daftar percakapan dari server.');
    }
  });

  const isUserSellerInConv = (
    conv: Pick<ChatConversation, 'buyerId' | 'sellerId' | 'storeName' | 'product'>,
    user: ChatUserIdentity
  ): boolean => {
    if (conv.sellerId && conv.sellerId === user.uid) return true;
    if (conv.product?.sellerId && conv.product.sellerId === user.uid) return true;
    if (conv.buyerId && conv.buyerId === user.uid) return false;
    const storeKey = conv.storeName.trim().toLowerCase();
    const userBrandKeys = new Set(
      [(user.brandName || '').trim().toLowerCase(), (user.name || '').trim().toLowerCase()].filter(Boolean)
    );
    return Boolean(storeKey && userBrandKeys.has(storeKey));
  };

  const sanitizeChatUpdates = (
    updates: Partial<ChatConversation> | undefined,
    isSeller: boolean
  ): Partial<ChatConversation> => {
    if (!updates || typeof updates !== 'object') return {};
    const out: Partial<ChatConversation> = {};
    if (updates.offerStatus !== undefined) out.offerStatus = updates.offerStatus;
    if (updates.offeredPrice !== undefined) out.offeredPrice = Math.max(0, Number(updates.offeredPrice) || 0);
    if (updates.counterPrice !== undefined) out.counterPrice = Math.max(0, Number(updates.counterPrice) || 0);
    if (updates.offerUpdatedBy === 'buyer' || updates.offerUpdatedBy === 'seller') {
      out.offerUpdatedBy = isSeller ? 'seller' : 'buyer';
    }
    if (updates.itemStatus === 'Tersedia' || updates.itemStatus === 'Sold Out' || updates.itemStatus === 'Pending') {
      out.itemStatus = updates.itemStatus;
    }
    if (typeof updates.dealOrderId === 'string') out.dealOrderId = updates.dealOrderId.slice(0, 128);
    if (typeof updates.lastMessage === 'string') out.lastMessage = updates.lastMessage.slice(0, 1000);
    if (typeof updates.lastTimestamp === 'string') out.lastTimestamp = updates.lastTimestamp.slice(0, 64);
    if (updates.unreadCount !== undefined) out.unreadCount = Math.max(0, Number(updates.unreadCount) || 0);
    if (updates.buyerUnreadCount !== undefined) out.buyerUnreadCount = Math.max(0, Number(updates.buyerUnreadCount) || 0);
    if (updates.sellerUnreadCount !== undefined) out.sellerUnreadCount = Math.max(0, Number(updates.sellerUnreadCount) || 0);
    if (updates.isPinned !== undefined) out.isPinned = Boolean(updates.isPinned);
    if (updates.pinnedAt !== undefined) out.pinnedAt = Math.max(0, Number(updates.pinnedAt) || 0);
    if (Array.isArray(updates.hiddenBy)) {
      out.hiddenBy = updates.hiddenBy.map((id) => String(id).slice(0, 128)).slice(0, 20);
    }
    if (typeof updates.buyerPhone === 'string' && !isSeller) out.buyerPhone = updates.buyerPhone.slice(0, 30);
    if (typeof updates.buyerCity === 'string' && !isSeller) out.buyerCity = updates.buyerCity.slice(0, 80);
    if (typeof updates.buyerAddress === 'string' && !isSeller) out.buyerAddress = updates.buyerAddress.slice(0, 400);
    if (updates.buyerTypingAt !== undefined && !isSeller) out.buyerTypingAt = Math.max(0, Number(updates.buyerTypingAt) || 0);
    if (updates.sellerTypingAt !== undefined && isSeller) out.sellerTypingAt = Math.max(0, Number(updates.sellerTypingAt) || 0);
    if (typeof updates.storeName === 'string' && isSeller) out.storeName = updates.storeName.slice(0, 100);
    if (typeof updates.storeAvatar === 'string' && isSeller) out.storeAvatar = updates.storeAvatar;
    if (typeof updates.updatedAtIso === 'string') out.updatedAtIso = updates.updatedAtIso.slice(0, 64);
    return out;
  };

  app.post('/api/chat/conversations', requireChatAuth, async (req: AuthenticatedChatRequest, res: Response) => {
    const body = (req.body || {}) as { conversation?: ChatConversation };
    const conv = body.conversation;
    if (!conv || typeof conv.id !== 'string' || !conv.id.trim() || !conv.product?.id) {
      res.status(400).json({ error: 'Data percakapan tidak valid.' });
      return;
    }

    if (!canUserAccessConversation(conv, req.chatUser!)) {
      res.status(403).json({ error: 'Anda tidak memiliki akses ke percakapan ini.' });
      return;
    }

    if (!(await ensureChatSqlReady(res))) return;
    try {
      const existing = await getConversationById(conv.id.trim());
      if (existing && !canUserAccessConversation(existing, req.chatUser!)) {
        res.status(403).json({ error: 'Anda tidak memiliki akses ke percakapan ini.' });
        return;
      }

      const safeConv: ChatConversation = existing
        ? {
            ...conv,
            id: existing.id,
            storeId: existing.storeId,
            buyerId: existing.buyerId,
            sellerId: existing.sellerId,
            createdAtIso: existing.createdAtIso,
          }
        : {
            ...conv,
            buyerId: conv.buyerId || req.chatUser!.uid,
          };

      const saved = await upsertConversation(safeConv);
      broadcastToConversationParticipants(saved, {
        type: 'conversation:upsert',
        conversation: saved,
      });
      res.json({ conversation: saved });
    } catch (err) {
      console.error('POST /api/chat/conversations failed:', err);
      sendChatRouteError(res, err, 'Gagal menyimpan percakapan ke server.');
    }
  });

  app.patch('/api/chat/conversations/:convId', requireChatAuth, async (req: AuthenticatedChatRequest, res: Response) => {
    const convId = String(req.params.convId || '').trim();
    if (!convId) {
      res.status(400).json({ error: 'ID percakapan tidak valid.' });
      return;
    }

    const body = (req.body || {}) as {
      updates?: Partial<ChatConversation>;
      fallbackConv?: ChatConversation;
    };
    const updates = body.updates || {};

    if (!(await ensureChatSqlReady(res))) return;
    try {
      const existing = await getConversationById(convId);
      const targetForAuth = existing || body.fallbackConv;
      if (!targetForAuth) {
        res.status(404).json({ error: 'Percakapan tidak ditemukan.' });
        return;
      }
      if (!canUserAccessConversation(targetForAuth, req.chatUser!)) {
        res.status(403).json({ error: 'Anda tidak memiliki akses ke percakapan ini.' });
        return;
      }

      const isSeller = isUserSellerInConv(targetForAuth, req.chatUser!);
      const safeUpdates = sanitizeChatUpdates(updates, isSeller);
      const saved = await patchConversation(convId, safeUpdates, existing ? undefined : body.fallbackConv);
      if (!saved) {
        res.status(404).json({ error: 'Percakapan tidak ditemukan.' });
        return;
      }
      broadcastToConversationParticipants(saved, {
        type: 'conversation:upsert',
        conversation: saved,
      });
      res.json({ conversation: saved });
    } catch (err) {
      console.error('PATCH /api/chat/conversations/:convId failed:', err);
      sendChatRouteError(res, err, 'Gagal memperbarui percakapan di server.');
    }
  });

  app.post('/api/chat/conversations/:convId/typing', requireChatAuth, async (req: AuthenticatedChatRequest, res: Response) => {
    const convId = String(req.params.convId || '').trim();
    const body = (req.body || {}) as { role?: unknown; typingAt?: unknown };
    const role = body.role === 'seller' ? 'seller' : body.role === 'buyer' ? 'buyer' : null;
    if (!convId || !role) {
      res.status(400).json({ error: 'Parameter status mengetik tidak valid.' });
      return;
    }

    if (!(await ensureChatSqlReady(res))) return;
    try {
      const existing = await getConversationById(convId);
      if (!existing) {
        res.json({ ok: true });
        return;
      }
      if (!canUserAccessConversation(existing, req.chatUser!)) {
        res.status(403).json({ error: 'Anda tidak memiliki akses ke percakapan ini.' });
        return;
      }
      const typingAt = Math.max(0, Number(body.typingAt) || 0);
      const updated = await updateTypingStatus(convId, role, typingAt);
      if (updated) {
        broadcastToConversationParticipants(updated, {
          type: 'typing:updated',
          convId,
          role,
          typingAt,
        });
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('POST /api/chat/conversations/:convId/typing failed:', err);
      sendChatRouteError(res, err, 'Gagal memperbarui status mengetik.');
    }
  });

  app.get('/api/chat/conversations/:convId/messages', requireChatAuth, async (req: AuthenticatedChatRequest, res: Response) => {
    const convId = String(req.params.convId || '').trim();
    if (!convId) {
      res.status(400).json({ error: 'ID percakapan tidak valid.' });
      return;
    }

    if (!(await ensureChatSqlReady(res))) return;
    try {
      const existing = await getConversationById(convId);
      if (!existing) {
        res.json({ messages: [] });
        return;
      }
      if (!canUserAccessConversation(existing, req.chatUser!)) {
        res.status(403).json({ error: 'Anda tidak memiliki akses ke percakapan ini.' });
        return;
      }
      const messages = await listMessagesForConversation(convId);
      res.json({ messages });
    } catch (err) {
      console.error('GET /api/chat/conversations/:convId/messages failed:', err);
      sendChatRouteError(res, err, 'Gagal memuat pesan dari server.');
    }
  });

  app.post('/api/chat/conversations/:convId/messages', requireChatAuth, async (req: AuthenticatedChatRequest, res: Response) => {
    const convId = String(req.params.convId || '').trim();
    const body = (req.body || {}) as {
      convUpdates?: Partial<ChatConversation>;
      message?: ChatMessage;
      fullConversation?: ChatConversation;
    };

    const msg = body.message;
    if (!convId || !msg || typeof msg.id !== 'string' || !msg.id.trim()) {
      res.status(400).json({ error: 'Data pesan tidak valid.' });
      return;
    }

    if (!(await ensureChatSqlReady(res))) return;
    try {
      const existing = await getConversationById(convId);
      const targetConv = existing || body.fullConversation;
      if (!targetConv) {
        res.status(404).json({ error: 'Percakapan belum tersedia.' });
        return;
      }
      if (!canUserAccessConversation(targetConv, req.chatUser!)) {
        res.status(403).json({ error: 'Anda tidak memiliki akses ke percakapan ini.' });
        return;
      }

      const isSeller = isUserSellerInConv(targetConv, req.chatUser!);
      const cleanText = String(msg.text || '')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .slice(0, 2000);
      const normalizedMsg: ChatMessage = {
        ...msg,
        conversationId: convId,
        sender: msg.sender === 'system' ? 'system' : isSeller ? 'store' : 'user',
        senderId: req.chatUser!.uid,
        senderName: String(msg.senderName || req.chatUser!.name || 'Pengguna AROOS').slice(0, 100),
        text: cleanText,
      };

      const safeUpdates = sanitizeChatUpdates(body.convUpdates, isSeller);
      const result = await sendConversationMessageBatch(
        convId,
        safeUpdates,
        normalizedMsg,
        existing ? undefined : body.fullConversation
      );

      broadcastToConversationParticipants(result.conversation, {
        type: 'conversation:upsert',
        conversation: result.conversation,
      });
      broadcastToConversationParticipants(result.conversation, {
        type: 'message:created',
        convId,
        message: result.message,
      });

      res.json({
        conversation: result.conversation,
        message: result.message,
      });
    } catch (err) {
      const msgText = err instanceof Error ? err.message : '';
      if (msgText.includes('Ukuran foto terlalu besar')) {
        res.status(413).json({ error: msgText });
        return;
      }
      console.error('POST /api/chat/conversations/:convId/messages failed:', err);
      sendChatRouteError(res, err, 'Gagal mengirim pesan ke server.');
    }
  });

  app.patch('/api/chat/conversations/:convId/messages/:messageId', requireChatAuth, async (req: AuthenticatedChatRequest, res: Response) => {
    const convId = String(req.params.convId || '').trim();
    const messageId = String(req.params.messageId || '').trim();
    const body = (req.body || {}) as { offerStatus?: unknown };
    const offerStatus =
      typeof body.offerStatus === 'string' && VALID_OFFER_STATUSES.has(body.offerStatus as OfferStatus)
        ? (body.offerStatus as OfferStatus)
        : null;

    if (!convId || !messageId || !offerStatus) {
      res.status(400).json({ error: 'Status tawaran tidak valid.' });
      return;
    }

    if (!(await ensureChatSqlReady(res))) return;
    try {
      const existing = await getConversationById(convId);
      if (!existing) {
        res.status(404).json({ error: 'Percakapan tidak ditemukan.' });
        return;
      }
      if (!canUserAccessConversation(existing, req.chatUser!)) {
        res.status(403).json({ error: 'Anda tidak memiliki akses ke percakapan ini.' });
        return;
      }

      const updatedMsg = await updateMessageOfferStatus(convId, messageId, offerStatus);
      if (updatedMsg) {
        broadcastToConversationParticipants(existing, {
          type: 'message:updated',
          convId,
          message: updatedMsg,
        });
      }
      res.json({ message: updatedMsg });
    } catch (err) {
      console.error('PATCH /api/chat/conversations/:convId/messages/:messageId failed:', err);
      sendChatRouteError(res, err, 'Gagal memperbarui status tawaran.');
    }
  });

  app.post('/api/chat/conversations/:convId/read', requireChatAuth, async (req: AuthenticatedChatRequest, res: Response) => {
    const convId = String(req.params.convId || '').trim();
    const body = (req.body || {}) as { messageIds?: unknown };
    const messageIds = Array.isArray(body.messageIds)
      ? body.messageIds.filter((id): id is string => typeof id === 'string')
      : [];

    if (!convId || messageIds.length === 0) {
      res.json({ updatedIds: [] });
      return;
    }

    if (!(await ensureChatSqlReady(res))) return;
    try {
      const existing = await getConversationById(convId);
      if (!existing) {
        res.json({ updatedIds: [] });
        return;
      }
      if (!canUserAccessConversation(existing, req.chatUser!)) {
        res.status(403).json({ error: 'Anda tidak memiliki akses ke percakapan ini.' });
        return;
      }

      const updatedIds = await markMessagesAsRead(convId, messageIds);
      if (updatedIds.length > 0) {
        broadcastToConversationParticipants(existing, {
          type: 'messages:read',
          convId,
          messageIds: updatedIds,
        });
      }
      res.json({ updatedIds });
    } catch (err) {
      console.error('POST /api/chat/conversations/:convId/read failed:', err);
      sendChatRouteError(res, err, 'Gagal menandai pesan sudah dibaca.');
    }
  });

  app.post('/api/chat/seller-sync', requireChatAuth, async (req: AuthenticatedChatRequest, res: Response) => {
    const body = (req.body || {}) as { brandName?: unknown; avatarUrl?: unknown };
    const brandName = typeof body.brandName === 'string' ? body.brandName.trim() : '';
    const avatarUrl = typeof body.avatarUrl === 'string' ? body.avatarUrl : undefined;

    if (!(await ensureChatSqlReady(res))) return;
    try {
      const updatedConvs = await syncSellerProfileToConversations(req.chatUser!.uid, {
        brandName,
        avatarUrl,
      });
      for (const conv of updatedConvs) {
        broadcastToConversationParticipants(conv, {
          type: 'conversation:upsert',
          conversation: conv,
        });
      }
      res.json({ updatedCount: updatedConvs.length });
    } catch (err) {
      console.error('POST /api/chat/seller-sync failed:', err);
      sendChatRouteError(res, err, 'Gagal menyinkronkan profil toko ke chat.');
    }
  });

  // Never let unknown /api/* routes fall through to SPA HTML fallback
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  // Ensure Express body-parser / middleware errors on /api/* always emit JSON instead of HTML
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const errObj = err as { status?: number; statusCode?: number; message?: string };
    const status = errObj?.statusCode || errObj?.status || 500;
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: errObj?.message || 'Terjadi kesalahan pada server API.',
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });

  const wss = new WebSocketServer({ noServer: true });

  const heartbeatTimer = setInterval(() => {
    for (const client of wsClients) {
      if (!client.isAlive) {
        wsClients.delete(client);
        client.ws.terminate();
        continue;
      }
      client.isAlive = false;
      try {
        client.ws.ping();
      } catch {}
    }
  }, 30_000);

  server.on('close', () => {
    clearInterval(heartbeatTimer);
  });

  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    if (reqUrl.pathname !== '/ws/chat') {
      return;
    }

    wss.handleUpgrade(req, socket, head, async (ws) => {
      const client: ChatSocketClient = {
        ws,
        user: null,
        isAlive: true,
      };
      wsClients.add(client);

      ws.on('pong', () => {
        client.isAlive = true;
      });

      ws.on('close', () => {
        wsClients.delete(client);
      });

      ws.on('error', () => {
        wsClients.delete(client);
      });

      const cookieUser = await resolveChatUserFromTokenOrCookie(undefined, req.headers.cookie);
      if (cookieUser) {
        client.user = cookieUser;
        try {
          ws.send(JSON.stringify({ type: 'auth:ok', uid: cookieUser.uid }));
        } catch {}
      }

      const authTimeout = setTimeout(() => {
        if (!client.user && ws.readyState === WebSocket.OPEN) {
          ws.close(4001, 'Authentication required');
        }
      }, 6000);

      ws.on('message', async (raw) => {
        try {
          const parsed = JSON.parse(raw.toString()) as { type?: string; token?: string };
          if (parsed?.type === 'auth' && typeof parsed.token === 'string') {
            const resolved = await resolveChatUserFromTokenOrCookie(parsed.token, req.headers.cookie);
            if (resolved) {
              client.user = resolved;
              clearTimeout(authTimeout);
              ws.send(JSON.stringify({ type: 'auth:ok', uid: resolved.uid }));
            } else {
              ws.close(4001, 'Invalid token');
            }
          } else if (parsed?.type === 'ping' && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'pong' }));
          }
        } catch {}
      });
    });
  });
}

startServer();
