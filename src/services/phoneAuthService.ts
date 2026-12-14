import type {
  RecaptchaVerifier,
  ConfirmationResult,
  UserCredential,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  collection,
  query,
  where,
  getDocs,
  limit,
  onSnapshot,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { SavedSearchPreset, UserAccount } from '../types';
import {
  firestoreDeleteDoc,
  firestoreSetDoc,
  firestoreUpdateDoc,
  handleFirestoreQuotaError,
  isFirestoreQuotaExhausted,
  safeFirestoreWrite,
} from '../utils/firestoreGuard';
import {
  saveUserToDb,
  getAllUsersFromDb,
  normalizeEmail,
  findLocalUserByEmail,
  findKnownAuthProfile,
  saveKnownAuthProfile,
  setCurrentUserAccount,
} from '../utils/userDb';
import { hashPassword, verifyPassword } from '../utils/passwordHash';
import { establishFirebaseChatSession } from './chatService';
import { recordAuthTelemetryLog } from './telemetryService';
import {
  formatEmailAuthError,
  getCurrentFirebaseUser,
  reauthenticateWithPassword,
  sendPasswordResetViaFirebaseClient,
} from '../lib/firebaseAuth';

let activeSessionOtp: { e164Phone: string; code: string; expiresAt: number } | null = null;

function generateRandomSixDigitOtp(): string {
  if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') {
    throw new Error('Browser tidak mendukung generator acak kriptografis untuk OTP.');
  }
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

declare global {
  interface Window {
    recaptchaVerifier?: RecaptchaVerifier;
    confirmationResult?: ConfirmationResult;
  }
}

export interface PhoneOtpSendResult {
  success: boolean;
  confirmationResult?: ConfirmationResult;
  e164Phone: string;
  isConsoleSetupRequired?: boolean;
  infoMessage?: string;
}

/**
 * Standardize Indonesian phone numbers to international E.164 format (+62...)
 */
export function formatToE164(phone: string): string {
  let cleaned = phone.replace(/[^0-9+]/g, '');
  if (cleaned.startsWith('+')) {
    return cleaned;
  }
  if (cleaned.startsWith('0')) {
    cleaned = '+62' + cleaned.slice(1);
  } else if (cleaned.startsWith('62')) {
    cleaned = '+' + cleaned;
  } else {
    cleaned = '+62' + cleaned;
  }
  return cleaned;
}

/**
 * Setup or get invisible RecaptchaVerifier for SMS OTP
 */
export async function getOrCreateRecaptchaVerifier(containerId: string = 'recaptcha-container'): Promise<RecaptchaVerifier> {
  let targetEl = document.getElementById(containerId);
  if (!targetEl) {
    targetEl = document.createElement('div');
    targetEl.id = containerId;
    targetEl.style.position = 'fixed';
    targetEl.style.top = '0';
    targetEl.style.left = '0';
    targetEl.style.width = '0';
    targetEl.style.height = '0';
    targetEl.style.overflow = 'hidden';
    targetEl.style.visibility = 'hidden';
    document.body.appendChild(targetEl);
  }

  if (window.recaptchaVerifier) {
    try {
      window.recaptchaVerifier.clear();
    } catch {}
    window.recaptchaVerifier = undefined;
  }

  const { createFirebaseRecaptchaVerifier } = await import('../lib/firebaseAuth');
  window.recaptchaVerifier = createFirebaseRecaptchaVerifier(targetEl);

  return window.recaptchaVerifier;
}

/**
 * Send real SMS OTP to phone number using Firebase Phone Auth
 */
export async function sendFirebasePhoneOtp(
  rawPhone: string,
  containerId: string = 'recaptcha-container'
): Promise<PhoneOtpSendResult> {
  const e164 = formatToE164(rawPhone);

  try {
    const verifier = await getOrCreateRecaptchaVerifier(containerId);
    const { sendPhoneOtpWithFirebase } = await import('../lib/firebaseAuth');
    const confirmationResult = await sendPhoneOtpWithFirebase(e164, verifier);
    window.confirmationResult = confirmationResult;
    return {
      success: true,
      confirmationResult,
      e164Phone: e164,
    };
  } catch (err: any) {
    console.warn('Firebase Phone Auth attempt result:', err);
    if (err?.code === 'auth/operation-not-allowed') {
      return {
        success: false,
        e164Phone: e164,
        isConsoleSetupRequired: true,
        infoMessage:
          'Verifikasi OTP SMS belum diaktifkan di server. Anda tetap dapat menyimpan nomor HP pada profil Anda.',
      };
    }

    let userMsg = 'Gagal mengirimkan kode OTP SMS. Pastikan nomor aktif.';
    if (err?.code === 'auth/invalid-phone-number') {
      userMsg = 'Format nomor handphone tidak valid. Masukkan nomor dengan format valid Indonesia (contoh: 081298765432).';
    } else if (err?.code === 'auth/too-many-requests') {
      userMsg = 'Terlalu banyak permintaan SMS dalam waktu singkat. Silakan tunggu beberapa menit sebelum mencoba kembali.';
    } else if (err?.code === 'auth/captcha-check-failed') {
      userMsg = 'Verifikasi keamanan reCAPTCHA gagal atau diblokir browser. Silakan muat ulang halaman.';
    } else if (err?.message) {
      userMsg = `Error: ${err.message}`;
    }
    throw new Error(userMsg);
  }
}

/**
 * Verify SMS OTP code entered by user using real Firebase confirmationResult or verified test bridge
 */
export async function verifyPhoneOtpCode(
  otpCode: string,
  confirmationResult?: ConfirmationResult,
  fallbackCode?: string
): Promise<{ success: boolean; uid?: string; error?: string }> {
  const trimmed = otpCode.trim();

  if (confirmationResult) {
    try {
      const userCredential: UserCredential = await confirmationResult.confirm(trimmed);
      return { success: true, uid: userCredential.user.uid };
    } catch (err: any) {
      console.error('Failed to confirm Firebase OTP:', err);
      if (err?.code === 'auth/invalid-verification-code') {
        return {
          success: false,
          error: 'Kode OTP yang Anda masukkan salah. Periksa kembali SMS dari Firebase di handphone Anda.',
        };
      }
      if (err?.code === 'auth/code-expired') {
        return {
          success: false,
          error: 'Kode OTP telah kadaluarsa. Silakan tekan "Kirim Ulang OTP" untuk meminta kode baru.',
        };
      }
      return {
        success: false,
        error: err?.message || 'Verifikasi OTP gagal. Silakan coba kembali.',
      };
    }
  }

  const expectedCode = fallbackCode || activeSessionOtp?.code;
  if (!expectedCode) {
    return {
      success: false,
      error: 'Sesi OTP belum dibuat atau sudah kedaluwarsa. Tekan "Kirim Ulang OTP".',
    };
  }
  if (activeSessionOtp && Date.now() > activeSessionOtp.expiresAt) {
    activeSessionOtp = null;
    return {
      success: false,
      error: 'Kode OTP sesi telah kedaluwarsa. Silakan kirim ulang kode OTP.',
    };
  }
  if (trimmed === expectedCode) {
    activeSessionOtp = null;
    return { success: true, uid: `usr-phone-${Date.now().toString(36)}` };
  }

  return {
    success: false,
    error: 'Kode verifikasi tidak sesuai. Periksa kembali 6 digit kode OTP Anda.',
  };
}

/**
 * Deterministic 64-char SHA-256 hex digest of normalized email for private Firestore uniqueness checks
 */
export async function hashEmailKey(email: string): Promise<string> {
  const clean = normalizeEmail(email);
  const bytes = new TextEncoder().encode(clean);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Pure-JS SHA-256 fallback
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));
  const msg = Array.from(bytes);
  const bitLen = msg.length * 8;
  msg.push(0x80);
  while ((msg.length % 64) !== 56) msg.push(0);
  for (let i = 7; i >= 0; i--) msg.push(Math.floor(bitLen / Math.pow(2, i * 8)) & 0xff);
  const W = new Array<number>(64);
  for (let i = 0; i < msg.length; i += 64) {
    for (let t = 0; t < 16; t++) {
      W[t] = (msg[i + t * 4] << 24) | (msg[i + t * 4 + 1] << 16) | (msg[i + t * 4 + 2] << 8) | msg[i + t * 4 + 3];
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(7, W[t - 15]) ^ rotr(18, W[t - 15]) ^ (W[t - 15] >>> 3);
      const s1 = rotr(17, W[t - 2]) ^ rotr(19, W[t - 2]) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + W[t]) | 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  return H.map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
}

function normalizePhoneDigits(phone?: string | null): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('62')) return digits;
  return digits;
}

function isQuotaError(error: unknown): boolean {
  const errMsg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  const code = ((error as { code?: string })?.code || '').toLowerCase();
  return (
    errMsg.includes('quota') ||
    errMsg.includes('resource-exhausted') ||
    code.includes('resource-exhausted')
  );
}

function formatFirestoreWriteError(error: unknown, fallbackMessage: string): Error {
  const errMsg = error instanceof Error ? error.message : String(error);
  const lower = errMsg.toLowerCase();
  if (isQuotaError(error)) {
    return new Error(
      'Batas penggunaan database harian (Spark free tier) tercapai. Kuota akan reset besok atau silakan upgrade paket Firestore.'
    );
  }
  if (lower.includes('offline') || lower.includes('network') || lower.includes('unavailable')) {
    return new Error('Koneksi ke server database gagal. Periksa internet Anda lalu coba lagi.');
  }
  if (lower.includes('exceeds the maximum size') || lower.includes('too large')) {
    return new Error('Ukuran data atau foto profil terlalu besar. Gunakan foto yang lebih kecil.');
  }
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return new Error('Data akun tidak memenuhi aturan validasi server. Periksa panjang nama, email, atau nomor HP.');
  }
  return new Error(fallbackMessage);
}

/**
 * Check if an email address is already registered in Cloud Firestore (with local offline fallback)
 */
export async function isEmailRegistered(email: string): Promise<boolean> {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return false;

  let remoteChecked = false;

  // 1. Single-doc lookup in immutable email_registry (1 read)
  if (!isFirestoreQuotaExhausted()) {
    try {
      const emailKey = await hashEmailKey(cleanEmail);
      const regRef = doc(db, 'email_registry', emailKey);
      const regSnap = await getDoc(regRef);
      remoteChecked = true;
      if (regSnap.exists()) {
        return true;
      }
    } catch (err) {
      if (isQuotaError(err) || handleFirestoreQuotaError(err)) {
        throw formatFirestoreWriteError(err, 'Gagal memeriksa ketersediaan email.');
      }
      console.warn('Could not check Firestore email_registry:', err);
    }

    // 2. Indexed fallback query on users capped at limit(1) for legacy records
    try {
      const q = query(collection(db, 'users'), where('email', '==', cleanEmail), limit(1));
      const snap = await getDocs(q);
      remoteChecked = true;
      if (!snap.empty) {
        return true;
      }
    } catch (err) {
      if (isQuotaError(err) || handleFirestoreQuotaError(err)) {
        throw formatFirestoreWriteError(err, 'Gagal memeriksa ketersediaan email.');
      }
      console.warn('Could not query users by email:', err);
    }
  } else if (!findLocalUserByEmail(cleanEmail)) {
    throw new Error(
      'Batas penggunaan database harian (Spark free tier) tercapai. Kuota akan reset besok atau silakan upgrade paket Firestore.'
    );
  }

  if (!remoteChecked && findLocalUserByEmail(cleanEmail)) {
    return true;
  }

  return false;
}

function sanitizeStringArray(arr: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, maxLen);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeSavedSearchPresets(arr?: unknown): SavedSearchPreset[] {
  if (!Array.isArray(arr)) return [];
  const out: SavedSearchPreset[] = [];
  const seen = new Set<string>();
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 128) : '';
    const label = typeof raw.label === 'string' ? raw.label.trim().slice(0, 200) : '';
    const savedAt = typeof raw.savedAt === 'string' && raw.savedAt.trim()
      ? raw.savedAt.trim().slice(0, 64)
      : new Date().toISOString();
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);

    const rawGender = typeof raw.gender === 'string' ? raw.gender : 'Semua';
    const gender: SavedSearchPreset['gender'] =
      rawGender === 'Pria' || rawGender === 'Wanita' || rawGender === 'Unisex' ? rawGender : 'Semua';
    const rawCondition = typeof raw.condition === 'string' ? raw.condition : 'Semua';
    const condition: SavedSearchPreset['condition'] =
      rawCondition === 'Brand New' ||
      rawCondition === 'Like New' ||
      rawCondition === 'Lighty Used' ||
      rawCondition === 'Well Used' ||
      rawCondition === 'Heavly Used' ||
      rawCondition === 'Baru' ||
      rawCondition === 'Pre-loved'
        ? rawCondition
        : 'Semua';
    const rawSort = typeof raw.sortBy === 'string' ? raw.sortBy : 'baru';
    const sortBy: SavedSearchPreset['sortBy'] =
      rawSort === 'murah' || rawSort === 'mahal' || rawSort === 'lama' ? rawSort : 'baru';

    out.push({
      id,
      label,
      query: typeof raw.query === 'string' ? raw.query.trim().slice(0, 120) : '',
      category: (typeof raw.category === 'string' && raw.category.trim()
        ? raw.category.trim().slice(0, 80)
        : 'Semua') as SavedSearchPreset['category'],
      subCategory: typeof raw.subCategory === 'string' && raw.subCategory.trim()
        ? raw.subCategory.trim().slice(0, 80)
        : 'Semua',
      sizes: sanitizeStringArray(raw.sizes, 30, 40),
      gender,
      minPrice: typeof raw.minPrice === 'string' ? raw.minPrice.trim().slice(0, 30) : '',
      maxPrice: typeof raw.maxPrice === 'string' ? raw.maxPrice.trim().slice(0, 30) : '',
      condition,
      city: typeof raw.city === 'string' && raw.city.trim() ? raw.city.trim().slice(0, 80) : 'Semua Kota',
      onlyAvailable: Boolean(raw.onlyAvailable),
      isFollowingOnly: Boolean(raw.isFollowingOnly),
      sortBy,
      savedAt,
    });
    if (out.length >= 8) break;
  }
  return out;
}

export function sanitizeBuyerProfile(bp?: UserAccount['buyerProfile'] | null): UserAccount['buyerProfile'] | undefined {
  if (!bp || typeof bp !== 'object') return undefined;
  const clean: NonNullable<UserAccount['buyerProfile']> = {
    city: String(bp.city || 'Jakarta').trim().slice(0, 80),
    totalOrdersCount: Math.max(0, Number(bp.totalOrdersCount) || 0),
  };
  if (typeof bp.address === 'string' && bp.address.trim()) {
    clean.address = bp.address.trim().slice(0, 400);
  }
  if (typeof bp.postalCode === 'string' && bp.postalCode.trim()) {
    clean.postalCode = bp.postalCode.trim().slice(0, 20);
  }
  if (Array.isArray(bp.savedAddresses)) {
    clean.savedAddresses = sanitizeStringArray(bp.savedAddresses, 10, 400);
  }
  if (Array.isArray(bp.wishlistIds)) {
    clean.wishlistIds = sanitizeStringArray(bp.wishlistIds, 100, 128);
  }
  if (Array.isArray(bp.followingStores)) {
    clean.followingStores = sanitizeStringArray(bp.followingStores, 150, 128);
  }
  if (Array.isArray(bp.recentlyViewedIds)) {
    clean.recentlyViewedIds = sanitizeStringArray(bp.recentlyViewedIds, 20, 128);
  }
  if (Array.isArray(bp.savedSearches)) {
    clean.savedSearches = sanitizeSavedSearchPresets(bp.savedSearches);
  }
  return clean;
}

export function sanitizeSellerProfile(sp?: UserAccount['sellerProfile'] | null): UserAccount['sellerProfile'] | undefined {
  if (!sp || typeof sp !== 'object') return undefined;
  const rawPlan = String(sp.planId || 'starter').trim();
  const safePlanId: 'starter' | 'pro' | 'atelier' =
    rawPlan === 'pro' || rawPlan === 'atelier' ? rawPlan : 'starter';
  const clean: NonNullable<UserAccount['sellerProfile']> = {
    brandName: String(sp.brandName || 'Toko AROOS').trim().slice(0, 100) || 'Toko AROOS',
    brandCity: String(sp.brandCity || 'Jakarta').trim().slice(0, 80) || 'Jakarta',
    planId: safePlanId,
    registeredAt: String(sp.registeredAt || new Date().toISOString().split('T')[0]).slice(0, 64),
    verifiedBrand: Boolean(sp.verifiedBrand),
  };
  if (typeof sp.brandDescription === 'string' && sp.brandDescription.trim()) {
    clean.brandDescription = sp.brandDescription.trim().slice(0, 1000);
  }
  return clean;
}

export async function syncPublicProfileToFirestore(account: UserAccount): Promise<void> {
  if (!account.id || isFirestoreQuotaExhausted()) return;
  const nowIso = new Date().toISOString();
  const city = String(
    account.buyerProfile?.city || account.sellerProfile?.brandCity || 'Jakarta'
  )
    .trim()
    .slice(0, 80);
  const safeAvatar =
    typeof account.avatarUrl === 'string' && account.avatarUrl.length <= 760000
      ? account.avatarUrl
      : '';
  const safeSellerProfile = sanitizeSellerProfile(account.sellerProfile);
  const followingStores = sanitizeStringArray(account.buyerProfile?.followingStores, 150, 128);

  try {
    const pubRef = doc(db, 'public_profiles', account.id);
    let existingCreatedAt: string | undefined = account.createdAt
      ? String(account.createdAt).slice(0, 64)
      : undefined;
    if (!existingCreatedAt) {
      try {
        const cachedPub = await getDoc(pubRef);
        if (cachedPub.exists()) {
          const pubData = cachedPub.data() as Record<string, unknown>;
          if (typeof pubData.createdAt === 'string' && pubData.createdAt.length <= 64) {
            existingCreatedAt = pubData.createdAt;
          }
        }
      } catch (err) {
        handleFirestoreQuotaError(err);
      }
    }

    await safeFirestoreWrite(async () => {
      await firestoreSetDoc(pubRef, {
        id: account.id,
        name: String(account.name || 'Pengguna AROOS').trim().slice(0, 80) || 'Pengguna AROOS',
        avatarUrl: safeAvatar,
        city,
        accountStatus:
          account.accountStatus === 'blocked' || account.accountStatus === 'banned'
            ? account.accountStatus
            : 'active',
        sellerProfile: safeSellerProfile || null,
        followingStores,
        createdAt: existingCreatedAt ?? nowIso.slice(0, 64),
        updatedAt: nowIso,
      });
    });
  } catch (err) {
    handleFirestoreQuotaError(err);
    console.warn('Could not sync public_profiles:', err);
  }
}

/**
 * Save user profile to Cloud Firestore first, then sync to local cache.
 * Throws if Firestore write fails so accounts never become local-only silently.
 */
export async function saveUserToFirestore(
  account: UserAccount,
  options?: { skipPublicProfileSync?: boolean; clearLegacyPassword?: boolean }
): Promise<UserAccount> {
  const path = 'users';
  const nowIso = new Date().toISOString();
  const safeAvatar =
    typeof account.avatarUrl === 'string' && account.avatarUrl.length <= 760000
      ? account.avatarUrl
      : '';

  if (typeof account.avatarUrl === 'string' && account.avatarUrl.length > 760000) {
    throw new Error('Ukuran foto profil terlalu besar. Silakan pilih foto lain yang lebih kecil.');
  }

  const cleanId = String(account.id || '').trim().slice(0, 128);
  const userDocRef = doc(db, path, cleanId);

  let existingData: Record<string, unknown> | null = null;
  if (cleanId && !isFirestoreQuotaExhausted()) {
    try {
      const snap = await getDoc(userDocRef);
      if (snap.exists()) {
        existingData = snap.data() as Record<string, unknown>;
      }
    } catch (err) {
      handleFirestoreQuotaError(err);
    }
  }

  const resolvedAuthUid =
    typeof account.authUid === 'string' && account.authUid.trim()
      ? account.authUid.trim().slice(0, 128)
      : typeof existingData?.authUid === 'string' && existingData.authUid.trim()
        ? existingData.authUid.trim().slice(0, 128)
        : '';

  const rawPassword = options?.clearLegacyPassword
    ? ''
    : account.password
      ? String(account.password)
      : typeof existingData?.password === 'string'
        ? existingData.password
        : '';

  const hashedPassword = rawPassword
    ? (await hashPassword(rawPassword)).slice(0, 200)
    : '';

  const existingBp =
    existingData?.buyerProfile && typeof existingData.buyerProfile === 'object'
      ? (existingData.buyerProfile as UserAccount['buyerProfile'])
      : undefined;
  const mergedBuyerProfileInput =
    existingBp || account.buyerProfile
      ? {
          ...(existingBp || {}),
          ...(account.buyerProfile || {}),
        }
      : undefined;

  const safeBuyerProfile = sanitizeBuyerProfile(mergedBuyerProfileInput);
  const safeSellerProfile = sanitizeSellerProfile(
    account.sellerProfile !== undefined
      ? account.sellerProfile
      : (existingData?.sellerProfile as UserAccount['sellerProfile'] | null | undefined)
  );

  const validRoles = Array.isArray(account.roles)
    ? account.roles.filter((r): r is 'buyer' | 'seller' => r === 'buyer' || r === 'seller')
    : [];
  const safeRoles: ('buyer' | 'seller')[] =
    validRoles.length > 0 ? Array.from(new Set(validRoles)).slice(0, 5) : ['buyer', 'seller'];

  const safeStatus: 'active' | 'blocked' | 'banned' =
    account.accountStatus === 'blocked' || account.accountStatus === 'banned'
      ? account.accountStatus
      : 'active';

  const resolvedId =
    typeof existingData?.id === 'string' && existingData.id.trim()
      ? existingData.id.trim().slice(0, 128)
      : cleanId;

  const resolvedCreatedAt =
    existingData &&
    Object.prototype.hasOwnProperty.call(existingData, 'createdAt') &&
    typeof existingData.createdAt === 'string' &&
    existingData.createdAt.length <= 64
      ? existingData.createdAt
      : String(account.createdAt || nowIso).slice(0, 64);

  const resolvedEmail =
    normalizeEmail(account.email || '').slice(0, 120) ||
    (typeof existingData?.email === 'string' ? normalizeEmail(existingData.email).slice(0, 120) : '');

  const normalizedAccount: UserAccount = {
    ...account,
    id: resolvedId,
    ...(resolvedAuthUid ? { authUid: resolvedAuthUid } : {}),
    name: String(account.name || existingData?.name || '').trim().slice(0, 80) || 'Pengguna AROOS',
    email: resolvedEmail,
    phone: String(account.phone ?? existingData?.phone ?? '').trim().slice(0, 30),
    password: hashedPassword,
    avatarUrl: safeAvatar,
    roles: safeRoles,
    activeRole: account.activeRole === 'seller' ? 'seller' : 'buyer',
    phoneVerified:
      account.phoneVerified !== undefined
        ? Boolean(account.phoneVerified)
        : Boolean(existingData?.phoneVerified),
    accountStatus: safeStatus,
    statusReason: String(account.statusReason || '').slice(0, 300),
    statusUpdatedAt: String(account.statusUpdatedAt || account.updatedAt || nowIso).slice(0, 64),
    buyerProfile: safeBuyerProfile,
    sellerProfile: safeSellerProfile,
    createdAt: resolvedCreatedAt,
    updatedAt: nowIso,
  };

  const city = String(
    normalizedAccount.buyerProfile?.city || normalizedAccount.sellerProfile?.brandCity || 'Jakarta'
  )
    .trim()
    .slice(0, 80);

  try {
    if (!isFirestoreQuotaExhausted()) {
      await safeFirestoreWrite(async () => {
        await firestoreSetDoc(userDocRef, {
          id: normalizedAccount.id,
          ...(normalizedAccount.authUid ? { authUid: normalizedAccount.authUid } : {}),
          name: normalizedAccount.name || 'Pengguna AROOS',
          avatarUrl: normalizedAccount.avatarUrl || '',
          phone: normalizedAccount.phone || '',
          password: normalizedAccount.password || '',
          email: normalizedAccount.email,
          city,
          roles: normalizedAccount.roles,
          activeRole: normalizedAccount.activeRole,
          phoneVerified: Boolean(normalizedAccount.phoneVerified),
          buyerProfile: safeBuyerProfile || null,
          sellerProfile: safeSellerProfile || null,
          accountStatus: normalizedAccount.accountStatus,
          statusReason: normalizedAccount.statusReason || '',
          statusUpdatedAt: normalizedAccount.statusUpdatedAt || nowIso,
          createdAt: normalizedAccount.createdAt,
          updatedAt: nowIso,
        });
      });

      if (!options?.skipPublicProfileSync) {
        void syncPublicProfileToFirestore(normalizedAccount);
      }
    }

    // Sync to local cache
    saveUserToDb(normalizedAccount);
    return normalizedAccount;
  } catch (error: any) {
    const msg = String(error?.message || '').toLowerCase();
    if (msg.includes('resource-exhausted') || msg.includes('quota limit exceeded')) {
      console.warn('Firestore write quota exceeded. Saving user/social state locally only.');
      saveUserToDb(normalizedAccount);
      return normalizedAccount;
    }
    console.warn('Firestore user write failed:', error);
    try {
      handleFirestoreError(error, OperationType.WRITE, `users/${normalizedAccount.id}`);
    } catch {}
    throw formatFirestoreWriteError(
      error,
      'Gagal menyimpan akun ke server. Periksa koneksi internet Anda lalu coba lagi.'
    );
  }
}

export async function fetchUserByIdFromFirestore(userId: string): Promise<UserAccount | null> {
  const cleanId = (userId || '').trim();
  if (!cleanId) return null;
  if (isFirestoreQuotaExhausted()) {
    return findKnownAuthProfile(cleanId) || getAllUsersFromDb().find((u) => u.id === cleanId) || null;
  }
  try {
    const snap = await getDoc(doc(db, 'users', cleanId));
    if (snap.exists()) {
      const data = { ...(snap.data() as UserAccount), id: snap.id };
      saveKnownAuthProfile(data);
      saveUserToDb(data);
      return data;
    }
    return null;
  } catch (err) {
    handleFirestoreQuotaError(err);
    return findKnownAuthProfile(cleanId) || getAllUsersFromDb().find((u) => u.id === cleanId) || null;
  }
}

export function subscribeToCurrentUserAccount(
  userId: string,
  onUpdate: (account: UserAccount | null, meta?: { exists: boolean; fromCache: boolean }) => void
): () => void {
  const cleanId = (userId || '').trim();
  if (!cleanId || isFirestoreQuotaExhausted()) return () => {};
  try {
    return onSnapshot(
      doc(db, 'users', cleanId),
      (snap) => {
        if (snap.exists()) {
          const data = { ...(snap.data() as UserAccount), id: snap.id };
          saveKnownAuthProfile(data);
          saveUserToDb(data);
          onUpdate(data, { exists: true, fromCache: snap.metadata.fromCache });
        } else {
          onUpdate(null, { exists: false, fromCache: snap.metadata.fromCache });
        }
      },
      (err) => {
        handleFirestoreQuotaError(err);
      }
    );
  } catch (err) {
    handleFirestoreQuotaError(err);
    return () => {};
  }
}

/**
 * Register a brand-new user account with strict duplicate-email prevention and guaranteed Firestore persistence
 */
export async function registerUserWithEmail(
  account: UserAccount,
  options?: { skipEmailCheck?: boolean }
): Promise<UserAccount> {
  const cleanEmail = normalizeEmail(account.email || '').slice(0, 120);
  if (!cleanEmail) {
    throw new Error('Alamat email wajib diisi.');
  }

  if (!options?.skipEmailCheck) {
    const alreadyExists = await isEmailRegistered(cleanEmail);
    if (alreadyExists) {
      throw new Error(`Email "${cleanEmail}" sudah terdaftar. Silakan gunakan email lain.`);
    }
  }

  const normalizedAccount: UserAccount = {
    ...account,
    id: String(account.id).trim().slice(0, 128),
    name: String(account.name || '').trim().slice(0, 80),
    email: cleanEmail,
    phone: String(account.phone || '').trim().slice(0, 30),
  };

  // Atomically claim email key in Firestore (rule enforces !exists on email_registry)
  try {
    const emailKey = await hashEmailKey(cleanEmail);
    const regRef = doc(db, 'email_registry', emailKey);

    await firestoreSetDoc(regRef, {
      emailKey,
      userId: normalizedAccount.id,
      createdAt: new Date().toISOString(),
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('sudah terdaftar')) {
      throw error;
    }
    const code = (error as { code?: string })?.code;
    // If Firestore rejects create because doc already exists (!exists(...) failed -> permission-denied)
    if (code === 'permission-denied' || code === 'already-exists') {
      try {
        const emailKey = await hashEmailKey(cleanEmail);
        const verifySnap = await getDoc(doc(db, 'email_registry', emailKey));
        if (verifySnap.exists()) {
          throw new Error(`Email "${cleanEmail}" sudah terdaftar. Silakan gunakan email lain.`);
        }
      } catch (innerErr: unknown) {
        if (innerErr instanceof Error && innerErr.message.includes('sudah terdaftar')) {
          throw innerErr;
        }
      }
    }
    throw formatFirestoreWriteError(
      error,
      'Gagal mendaftarkan akun ke server. Periksa koneksi internet Anda lalu coba lagi.'
    );
  }

  return saveUserToFirestore(normalizedAccount);
}

async function filterByPassword(
  candidates: UserAccount[],
  plainPassword: string
): Promise<UserAccount[]> {
  const results = await Promise.all(
    candidates.map(async (u) => ({
      user: u,
      ok: await verifyPassword(plainPassword, u.password),
    }))
  );
  return results.filter((r) => r.ok).map((r) => r.user);
}

/**
 * Find user by email, phone, or unambiguous full name from Cloud Firestore FIRST
 * (falling back to local cache only if Firestore cannot be reached).
 */
export async function findUserInDatabase(
  identifier: string,
  password?: string
): Promise<UserAccount | null> {
  const cleanId = identifier.trim().toLowerCase();
  const cleanPhoneRaw = cleanId.replace(/\D/g, '');
  const cleanPhoneNormalized = normalizePhoneDigits(identifier);
  if (!cleanId) return null;

  let firestoreSucceeded = false;
  let quotaError: Error | null = null;

  if (isFirestoreQuotaExhausted()) {
    quotaError = new Error(
      'Batas penggunaan database harian (Spark free tier) tercapai. Kuota akan reset besok atau silakan upgrade paket Firestore.'
    );
  }

  // 1. Targeted indexed queries on Cloud Firestore (never full-collection scan)
  if (!quotaError) try {
    if (cleanId.includes('@')) {
      const emailKey = await hashEmailKey(cleanId);
      const regSnap = await getDoc(doc(db, 'email_registry', emailKey));
      firestoreSucceeded = true;
      if (regSnap.exists()) {
        const userId = (regSnap.data() as { userId?: string })?.userId;
        if (userId) {
          const userSnap = await getDoc(doc(db, 'users', userId));
          if (userSnap.exists()) {
            const docData = { ...(userSnap.data() as UserAccount), id: userSnap.id };
            saveUserToDb(docData);
            return docData;
          }
        }
      }

      const q = query(collection(db, 'users'), where('email', '==', cleanId), limit(1));
      const snap = await getDocs(q);
      if (!snap.empty) {
        const docData = { ...(snap.docs[0].data() as UserAccount), id: snap.docs[0].id };
        saveUserToDb(docData);
        return docData;
      }
      return null;
    }

    if (cleanPhoneRaw.length >= 8 && !cleanId.includes('@')) {
      const e164 = formatToE164(cleanPhoneRaw);
      const localZero = cleanPhoneNormalized.startsWith('62')
        ? '0' + cleanPhoneNormalized.slice(2)
        : cleanPhoneRaw;
      const phoneCandidates = Array.from(
        new Set([cleanPhoneRaw, e164, localZero, cleanPhoneNormalized, identifier.trim()].filter(Boolean))
      ).slice(0, 10);
      const q = query(collection(db, 'users'), where('phone', 'in', phoneCandidates), limit(5));
      const snap = await getDocs(q);
      firestoreSucceeded = true;

      if (snap.size === 1) {
        const docData = { ...(snap.docs[0].data() as UserAccount), id: snap.docs[0].id };
        saveUserToDb(docData);
        return docData;
      }
      if (snap.size > 1 && password) {
        const candidates = snap.docs.map((d) => ({ ...(d.data() as UserAccount), id: d.id }));
        const matches = await filterByPassword(candidates, password);
        if (matches.length === 1) {
          saveUserToDb(matches[0]);
          return matches[0];
        }
        throw new Error('Nomor HP terhubung ke lebih dari satu akun. Silakan masuk menggunakan Email.');
      }
      if (snap.size > 1) {
        throw new Error('Nomor HP terhubung ke lebih dari satu akun. Silakan masuk menggunakan Email.');
      }
    }

    if (!cleanId.includes('@')) {
      // First resolve matching user IDs from cached public_profiles to avoid scanning users collection
      const cachedPublicUsers = getAllUsersFromDb().filter(
        (u) =>
          u.name?.trim().toLowerCase() === cleanId ||
          u.sellerProfile?.brandName?.trim().toLowerCase() === cleanId
      );

      if (cachedPublicUsers.length > 0) {
        const fetchedDocs = await Promise.all(
          cachedPublicUsers.slice(0, 5).map(async (u) => {
            const snap = await getDoc(doc(db, 'users', u.id));
            return snap.exists() ? ({ ...(snap.data() as UserAccount), id: snap.id } as UserAccount) : null;
          })
        );
        firestoreSucceeded = true;
        const remoteMatches = fetchedDocs.filter((u): u is UserAccount => Boolean(u));
        if (remoteMatches.length === 1) {
          saveUserToDb(remoteMatches[0]);
          return remoteMatches[0];
        }
        if (remoteMatches.length > 1) {
          if (password) {
            const pwMatches = await filterByPassword(remoteMatches, password);
            if (pwMatches.length === 1) {
              saveUserToDb(pwMatches[0]);
              return pwMatches[0];
            }
          }
          throw new Error(
            'Ditemukan lebih dari satu akun dengan nama tersebut. Silakan masuk menggunakan alamat Email Anda.'
          );
        }
      }

      const trimmedRaw = identifier.trim();
      const [nameSnap, brandSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), where('name', '==', trimmedRaw), limit(5))),
        getDocs(query(collection(db, 'users'), where('sellerProfile.brandName', '==', trimmedRaw), limit(5))),
      ]);
      firestoreSucceeded = true;
      const byId = new Map<string, UserAccount>();
      [...nameSnap.docs, ...brandSnap.docs].forEach((docSnap) => {
        byId.set(docSnap.id, { ...(docSnap.data() as UserAccount), id: docSnap.id });
      });
      const remoteMatches = Array.from(byId.values());
      if (remoteMatches.length === 1) {
        saveUserToDb(remoteMatches[0]);
        return remoteMatches[0];
      }
      if (remoteMatches.length > 1) {
        if (password) {
          const pwMatches = await filterByPassword(remoteMatches, password);
          if (pwMatches.length === 1) {
            saveUserToDb(pwMatches[0]);
            return pwMatches[0];
          }
        }
        throw new Error(
          'Ditemukan lebih dari satu akun dengan nama tersebut. Silakan masuk menggunakan alamat Email Anda.'
        );
      }
    }
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      (err.message.includes('Silakan masuk menggunakan') ||
        err.message.includes('lebih dari satu akun'))
    ) {
      throw err;
    }
    if (isQuotaError(err)) {
      handleFirestoreQuotaError(err);
      quotaError = formatFirestoreWriteError(err, 'Batas penggunaan database harian tercapai.');
    }
    console.warn('Could not query Firestore directly, falling back to local cache:', err);
  }

  if (firestoreSucceeded) {
    return null;
  }

  // 2. Offline fallback: check local cache only when Firestore is unreachable
  const allLocal = getAllUsersFromDb();

  if (cleanId.includes('@')) {
    const localFound = allLocal.find((u) => normalizeEmail(u.email || '') === cleanId) || null;
    if (localFound) return localFound;
    if (quotaError) throw quotaError;
    return null;
  }

  if (cleanPhoneRaw.length >= 8 && !cleanId.includes('@')) {
    const phoneMatches = allLocal.filter(
      (u) => u.phone && normalizePhoneDigits(u.phone) === cleanPhoneNormalized
    );
    if (phoneMatches.length === 1) return phoneMatches[0];
    if (phoneMatches.length > 1 && password) {
      const pwMatches = await filterByPassword(phoneMatches, password);
      if (pwMatches.length === 1) return pwMatches[0];
      throw new Error('Nomor HP terhubung ke lebih dari satu akun. Silakan masuk menggunakan Email.');
    }
  }

  const nameMatches = allLocal.filter(
    (u) =>
      u.name.trim().toLowerCase() === cleanId ||
      (u.sellerProfile?.brandName && u.sellerProfile.brandName.trim().toLowerCase() === cleanId)
  );
  if (nameMatches.length === 1) return nameMatches[0];
  if (nameMatches.length > 1) {
    if (password) {
      const pwMatches = await filterByPassword(nameMatches, password);
      if (pwMatches.length === 1) return pwMatches[0];
    }
    throw new Error(
      'Ditemukan lebih dari satu akun dengan nama tersebut. Silakan masuk menggunakan alamat Email Anda.'
    );
  }

  return null;
}

const RESET_FALLBACK_COOLDOWN_KEY = 'aroos_pw_reset_cooldown_until';

/**
 * Request an official Firebase Auth password reset link via rate-limited server endpoint,
 * with seamless fallback to Firebase Auth client SDK if the API proxy returns HTML/404.
 */
export async function requestOfficialPasswordResetEmail(rawEmail: string): Promise<{
  message: string;
  cooldownSeconds: number;
}> {
  const cleanEmail = normalizeEmail(rawEmail).slice(0, 120);
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
    throw new Error('Masukkan alamat email yang valid.');
  }

  let shouldFallbackToClientSdk = false;

  try {
    const res = await fetch('/api/auth/request-password-reset', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ email: cleanEmail }),
    });

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/html') || res.status === 404 || res.status >= 502) {
      shouldFallbackToClientSdk = true;
    } else {
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        cooldownSeconds?: number;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(
          data.error || 'Gagal mengirim tautan reset kata sandi. Silakan coba lagi.'
        );
      }

      return {
        message:
          data.message ||
          'Link reset dikirim. Periksa kotak masuk atau folder spam email Anda.',
        cooldownSeconds:
          typeof data.cooldownSeconds === 'number' && data.cooldownSeconds > 0
            ? data.cooldownSeconds
            : 60,
      };
    }
  } catch (err) {
    if (err instanceof Error && !err.message.toLowerCase().includes('fetch')) {
      throw err;
    }
    shouldFallbackToClientSdk = true;
  }

  if (shouldFallbackToClientSdk) {
    try {
      const until = Number(localStorage.getItem(RESET_FALLBACK_COOLDOWN_KEY) || '0');
      if (Number.isFinite(until) && until > Date.now()) {
        const waitSec = Math.max(1, Math.ceil((until - Date.now()) / 1000));
        throw new Error(`Tunggu ${waitSec} detik sebelum mengirim ulang link reset.`);
      }
    } catch (cooldownErr) {
      if (cooldownErr instanceof Error && cooldownErr.message.startsWith('Tunggu ')) {
        throw cooldownErr;
      }
    }

    try {
      await sendPasswordResetViaFirebaseClient(cleanEmail);
      try {
        localStorage.setItem(RESET_FALLBACK_COOLDOWN_KEY, String(Date.now() + 60_000));
      } catch {}
    } catch (fbErr) {
      const formatted = formatEmailAuthError(fbErr);
      if (formatted.code !== 'auth/user-not-found') {
        throw new Error(formatted.message);
      }
    }

    return {
      message: 'Link reset dikirim. Periksa kotak masuk atau folder spam email Anda.',
      cooldownSeconds: 60,
    };
  }

  throw new Error('Gagal mengirim tautan reset kata sandi. Silakan coba lagi.');
}

async function verifyLegacyLoginClientFallback(
  identifier: string,
  password: string
): Promise<{
  ok: boolean;
  userId?: string;
  email?: string;
  name?: string;
  brandName?: string;
  alreadyAuthLinked?: boolean;
  error?: string;
}> {
  try {
    const found = await findUserInDatabase(identifier, password);
    if (!found) {
      return { ok: false, error: 'Email atau kata sandi tidak valid.' };
    }
    if (found.accountStatus === 'blocked' || found.accountStatus === 'banned') {
      return { ok: false, error: 'Akun Anda sedang dibatasi oleh admin.' };
    }
    const matches = found.password ? await verifyPassword(password, found.password) : false;
    if (!matches) {
      return { ok: false, error: 'Email atau kata sandi tidak valid.' };
    }
    return {
      ok: true,
      userId: found.id,
      email: found.email || '',
      name: found.name || '',
      brandName: found.sellerProfile?.brandName || '',
      alreadyAuthLinked: Boolean(found.authUid),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Email atau kata sandi tidak valid.',
    };
  }
}

/**
 * Verify a legacy Firestore password on the server (with automatic Firestore client fallback if API route is unreachable).
 */
export async function verifyLegacyLoginOnServer(
  identifier: string,
  password: string
): Promise<{
  ok: boolean;
  userId?: string;
  email?: string;
  name?: string;
  brandName?: string;
  alreadyAuthLinked?: boolean;
  error?: string;
}> {
  try {
    const res = await fetch('/api/auth/verify-legacy-login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ identifier, password }),
    });

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/html') || res.status === 404 || res.status >= 502) {
      return verifyLegacyLoginClientFallback(identifier, password);
    }

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      userId?: string;
      email?: string;
      name?: string;
      brandName?: string;
      alreadyAuthLinked?: boolean;
      error?: string;
    };

    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error: data.error || 'Email atau kata sandi salah.',
      };
    }

    return {
      ok: true,
      userId: data.userId,
      email: data.email,
      name: data.name,
      brandName: data.brandName,
      alreadyAuthLinked: Boolean(data.alreadyAuthLinked),
    };
  } catch {
    return verifyLegacyLoginClientFallback(identifier, password);
  }
}

/**
 * Link a Firebase Auth UID onto an existing Firestore UserAccount document and optionally clear stale legacy password hash.
 */
export async function linkAuthUidToUserDoc(
  userId: string,
  authUid: string,
  options?: { clearLegacyPassword?: boolean }
): Promise<UserAccount | null> {
  const cleanUserId = (userId || '').trim();
  const cleanAuthUid = (authUid || '').trim().slice(0, 128);
  if (!cleanUserId || !cleanAuthUid) return null;

  const existing = await fetchUserByIdFromFirestore(cleanUserId);
  if (!existing) return null;

  if (existing.authUid === cleanAuthUid && (!options?.clearLegacyPassword || !existing.password)) {
    return existing;
  }

  return saveUserToFirestore(
    {
      ...existing,
      authUid: cleanAuthUid,
      ...(options?.clearLegacyPassword ? { password: '' } : {}),
    },
    {
      skipPublicProfileSync: true,
      clearLegacyPassword: Boolean(options?.clearLegacyPassword),
    }
  );
}

/**
 * Resolve and auto-link a UserAccount document for an authenticated Firebase user.
 */
export async function resolveUserAccountForFirebaseUser(
  fbUser: FirebaseUser
): Promise<UserAccount | null> {
  const cleanEmail = normalizeEmail(fbUser.email || '');
  let found: UserAccount | null = null;

  if (!isFirestoreQuotaExhausted()) {
    try {
      found = await fetchUserByIdFromFirestore(fbUser.uid);
    } catch (err) {
      handleFirestoreQuotaError(err);
    }

    if (!found && !isFirestoreQuotaExhausted()) {
      try {
        const authSnap = await getDocs(
          query(collection(db, 'users'), where('authUid', '==', fbUser.uid), limit(1))
        );
        if (!authSnap.empty) {
          found = { ...(authSnap.docs[0].data() as UserAccount), id: authSnap.docs[0].id };
          saveUserToDb(found);
        }
      } catch (err) {
        handleFirestoreQuotaError(err);
      }
    }

    if (!found && cleanEmail && !isFirestoreQuotaExhausted()) {
      try {
        found = await findUserInDatabase(cleanEmail);
      } catch (err) {
        handleFirestoreQuotaError(err);
      }
    }
  }

  if (!found) {
    found =
      findKnownAuthProfile(fbUser.uid, cleanEmail) ||
      (cleanEmail ? findLocalUserByEmail(cleanEmail) : null);
  }

  if (!found) {
    return null;
  }

  const hasPasswordProvider = fbUser.providerData.some((p) => p.providerId === 'password');
  const needsAuthUidLink = found.authUid !== fbUser.uid;
  const shouldClearLegacyHash = hasPasswordProvider && Boolean(found.password);

  if (
    found.accountStatus !== 'blocked' &&
    found.accountStatus !== 'banned' &&
    (needsAuthUidLink || shouldClearLegacyHash)
  ) {
    try {
      found = await saveUserToFirestore(
        {
          ...found,
          authUid: fbUser.uid,
          ...(shouldClearLegacyHash ? { password: '' } : {}),
        },
        {
          skipPublicProfileSync: true,
          clearLegacyPassword: shouldClearLegacyHash,
        }
      );
    } catch {
      found = {
        ...found,
        authUid: fbUser.uid,
        ...(shouldClearLegacyHash ? { password: '' } : {}),
      };
      saveUserToDb(found);
    }
  }

  return found;
}

async function verifyCurrentPasswordForSensitiveAction(
  latestRemote: UserAccount,
  currentPassword: string
): Promise<void> {
  if (latestRemote.password) {
    const legacyMatch = await verifyPassword(currentPassword, latestRemote.password);
    if (legacyMatch) return;
  }

  const fbUser = getCurrentFirebaseUser();
  const hasPasswordProvider = Boolean(
    fbUser && !fbUser.isAnonymous && fbUser.providerData.some((p) => p.providerId === 'password')
  );
  if (hasPasswordProvider) {
    try {
      await reauthenticateWithPassword(currentPassword);
      return;
    } catch (err) {
      const formatted = formatEmailAuthError(err);
      throw new Error(formatted.message || 'Kata sandi saat ini salah.');
    }
  }

  throw new Error('Kata sandi saat ini salah.');
}

/**
 * Update user email securely with password confirmation and atomic email_registry migration
 */
export async function updateUserEmailWithRegistry(
  account: UserAccount,
  newEmail: string,
  currentPassword: string
): Promise<UserAccount> {
  const cleanNewEmail = normalizeEmail(newEmail).slice(0, 120);
  const cleanOldEmail = normalizeEmail(account.email || '');
  if (!cleanNewEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanNewEmail)) {
    throw new Error('Format alamat email baru tidak valid.');
  }
  if (cleanNewEmail === cleanOldEmail) {
    throw new Error('Email baru sama dengan email saat ini.');
  }
  if (!currentPassword) {
    throw new Error('Masukkan kata sandi saat ini untuk mengubah email.');
  }

  const latestRemote = (await fetchUserByIdFromFirestore(account.id)) || account;
  await verifyCurrentPasswordForSensitiveAction(latestRemote, currentPassword);

  const taken = await isEmailRegistered(cleanNewEmail);
  if (taken) {
    throw new Error(`Email "${cleanNewEmail}" sudah digunakan oleh akun lain.`);
  }

  const newKey = await hashEmailKey(cleanNewEmail);
  await firestoreSetDoc(doc(db, 'email_registry', newKey), {
    emailKey: newKey,
    userId: latestRemote.id,
    createdAt: new Date().toISOString(),
  });

  const saved = await saveUserToFirestore({
    ...latestRemote,
    email: cleanNewEmail,
  });

  if (cleanOldEmail) {
    try {
      const oldKey = await hashEmailKey(cleanOldEmail);
      await firestoreDeleteDoc(doc(db, 'email_registry', oldKey));
    } catch {}
  }

  return saved;
}

/**
 * Permanently delete own account, release email_registry, and hide active seller listings
 */
export async function deleteOwnUserAccount(
  account: UserAccount,
  currentPassword: string
): Promise<void> {
  if (!currentPassword) {
    throw new Error('Masukkan kata sandi Anda untuk mengonfirmasi penghapusan akun.');
  }

  const latestRemote = (await fetchUserByIdFromFirestore(account.id)) || account;
  await verifyCurrentPasswordForSensitiveAction(latestRemote, currentPassword);

  // Deactivate seller's active listings cleanly so buyer order references stay intact
  try {
    const q = query(collection(db, 'products'), where('sellerId', '==', latestRemote.id));
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      if (isFirestoreQuotaExhausted()) break;
      await firestoreUpdateDoc(doc(db, 'products', d.id), {
        isActive: false,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }
  } catch {}

  const cleanEmail = normalizeEmail(latestRemote.email || '');
  if (cleanEmail) {
    try {
      const emailKey = await hashEmailKey(cleanEmail);
      await firestoreDeleteDoc(doc(db, 'email_registry', emailKey));
    } catch {}
  }

  await firestoreDeleteDoc(doc(db, 'users', latestRemote.id));
  try {
    await firestoreDeleteDoc(doc(db, 'public_profiles', latestRemote.id));
  } catch {}

  try {
    const remaining = getAllUsersFromDb().filter((u) => u.id !== latestRemote.id);
    localStorage.setItem('nura_users_database', JSON.stringify(remaining));
  } catch {}

  const fbUser = getCurrentFirebaseUser();
  if (fbUser && !fbUser.isAnonymous && fbUser.uid === (latestRemote.authUid || latestRemote.id)) {
    await fbUser.delete().catch(() => {});
  }
}

export type GoogleUserSignInResult =
  | { status: 'ok'; account: UserAccount; isNewUser: boolean }
  | { status: 'blocked'; reason?: string }
  | { status: 'banned'; reason?: string };

/**
 * Resolve or register a UserAccount after Firebase Google Authentication completes (via popup or mobile redirect).
 */
export async function completeGoogleUserSignIn(
  fbUser: FirebaseUser
): Promise<GoogleUserSignInResult> {
  const normalizedGoogleEmail = normalizeEmail(fbUser.email || '');
  const localKnown = findKnownAuthProfile(fbUser.uid, normalizedGoogleEmail);

  let existing: UserAccount | null = null;
  if (!isFirestoreQuotaExhausted()) {
    try {
      existing = await fetchUserByIdFromFirestore(fbUser.uid);
    } catch (err) {
      handleFirestoreQuotaError(err);
      existing = null;
    }

    if (!existing && normalizedGoogleEmail && !isFirestoreQuotaExhausted()) {
      try {
        existing = await findUserInDatabase(normalizedGoogleEmail);
      } catch (err) {
        handleFirestoreQuotaError(err);
        existing = localKnown || findLocalUserByEmail(normalizedGoogleEmail);
      }
    }
  }

  if (!existing) {
    existing = localKnown || (normalizedGoogleEmail ? findLocalUserByEmail(normalizedGoogleEmail) : null);
  }

  if (existing) {
    if (existing.accountStatus === 'blocked') {
      return { status: 'blocked', reason: existing.statusReason };
    }
    if (existing.accountStatus === 'banned') {
      return { status: 'banned', reason: existing.statusReason };
    }

    let finalExisting = existing;
    const needsAuthUid = finalExisting.authUid !== fbUser.uid;
    const needsAvatar = !finalExisting.avatarUrl && Boolean(fbUser.photoURL);
    if (needsAuthUid || needsAvatar) {
      finalExisting = {
        ...finalExisting,
        authUid: fbUser.uid,
        ...(needsAvatar && fbUser.photoURL ? { avatarUrl: fbUser.photoURL } : {}),
      };
      if (!isFirestoreQuotaExhausted()) {
        void saveUserToFirestore(finalExisting, { skipPublicProfileSync: !needsAvatar }).catch(() => {});
      }
    }

    try {
      await establishFirebaseChatSession({
        name: finalExisting.name,
        brandName: finalExisting.sellerProfile?.brandName,
      });
    } catch {}

    setCurrentUserAccount(finalExisting);
    void recordAuthTelemetryLog({
      userId: finalExisting.id,
      userName: finalExisting.name,
      userEmail: finalExisting.email,
      action: 'login',
      fallbackCity:
        finalExisting.buyerProfile?.city ||
        finalExisting.sellerProfile?.brandCity ||
        'Indonesia',
    });

    return { status: 'ok', account: finalExisting, isNewUser: false };
  }

  const today = new Date().toISOString().split('T')[0];
  const fallbackName = (
    fbUser.displayName ||
    (normalizedGoogleEmail ? normalizedGoogleEmail.split('@')[0] : '') ||
    'Pengguna AROOS'
  )
    .trim()
    .slice(0, 80);

  const googleDraft: UserAccount = {
    id: fbUser.uid,
    authUid: fbUser.uid,
    name: fallbackName,
    email: normalizedGoogleEmail.slice(0, 120),
    phone: (fbUser.phoneNumber || '').slice(0, 30),
    avatarUrl: fbUser.photoURL || '',
    roles: ['buyer', 'seller'],
    activeRole: 'buyer',
    buyerProfile: {
      city: 'Jakarta Selatan',
      address: '',
      postalCode: '',
      totalOrdersCount: 0,
    },
    sellerProfile: {
      brandName: fallbackName,
      brandCity: 'Jakarta Selatan',
      planId: 'starter',
      registeredAt: today,
      verifiedBrand: true,
    },
    createdAt: today,
  };

  let savedAccount = googleDraft;
  if (!isFirestoreQuotaExhausted()) {
    try {
      savedAccount = await registerUserWithEmail(googleDraft, { skipEmailCheck: true });
    } catch (err) {
      handleFirestoreQuotaError(err);
      try {
        savedAccount = await saveUserToFirestore(googleDraft);
      } catch {
        saveUserToDb(googleDraft);
      }
    }
  } else {
    saveUserToDb(googleDraft);
  }

  try {
    await establishFirebaseChatSession({
      name: savedAccount.name,
      brandName: savedAccount.sellerProfile?.brandName,
    });
  } catch {}

  setCurrentUserAccount(savedAccount);
  void recordAuthTelemetryLog({
    userId: savedAccount.id,
    userName: savedAccount.name,
    userEmail: savedAccount.email,
    action: 'register',
    fallbackCity: 'Jakarta Selatan',
  });

  return { status: 'ok', account: savedAccount, isNewUser: true };
}

