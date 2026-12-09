import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import path from 'path';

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

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '5mb' }));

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
    if (password.length < 8) {
      res.status(400).json({ error: 'Kata sandi Superadmin minimal 8 karakter.' });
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
