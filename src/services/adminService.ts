import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  where,
  getDocs,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { AccountStatus, UserAccount, UserRole } from '../types';
import {
  getAllUsersFromDb,
  getCurrentUserAccount,
  normalizeEmail,
  saveUserToDb,
  setCurrentUserAccount,
} from '../utils/userDb';
import {
  hashEmailKey,
  sanitizeBuyerProfile,
  sanitizeSellerProfile,
  saveUserToFirestore,
  syncPublicProfileToFirestore,
} from './phoneAuthService';
import { deleteProductFromFirestore, getLocalProducts } from './productService';
import { hashPassword } from '../utils/passwordHash';
import {
  firestoreDeleteDoc,
  firestoreSetDoc,
  firestoreUpdateDoc,
  handleFirestoreQuotaError,
  isFirestoreQuotaExhausted,
} from '../utils/firestoreGuard';
import { safeReadStorageArray, safeWriteStorageJson } from '../utils/safeStorage';
import { readIndexedDbCache, writeIndexedDbCache } from '../utils/indexedDbCache';

const PUBLIC_PROFILES_STORAGE_KEY = 'aroos_public_profiles_v1';
const IDB_PUBLIC_PROFILES_KEY = 'aroos_public_profiles_idb_v1';
const PUBLIC_PROFILES_TTL_KEY = 'aroos_public_profiles_last_fetch_v1';
const PUBLIC_PROFILES_SYNC_EVENT = 'aroos:public-profiles-sync';
const PUBLIC_PROFILES_CACHE_TTL_MS = 5 * 60 * 1000;
const PUBLIC_PROFILES_QUERY_LIMIT = 60;

let inMemoryPublicProfiles: UserAccount[] | null = null;
let inFlightPublicProfilesFetch: Promise<UserAccount[]> | null = null;
let lastPublicProfilesFetchAt = 0;

try {
  if (typeof sessionStorage !== 'undefined') {
    const rawTs = Number(sessionStorage.getItem(PUBLIC_PROFILES_TTL_KEY) || '0');
    if (Number.isFinite(rawTs) && rawTs > 0) {
      lastPublicProfilesFetchAt = rawTs;
    }
  }
} catch {}

export interface AdminLoginResponse {
  token: string;
  expiresAt: number;
  admin: {
    id: string;
    name: string;
    username: string;
  };
}

export interface AdminStatusResponse {
  configured: boolean;
  envManaged: boolean;
}

export async function getSuperadminStatus(): Promise<AdminStatusResponse> {
  const res = await fetch('/api/admin/status', {
    headers: { Accept: 'application/json' },
  });
  const contentType = res.headers.get('content-type') || '';
  if (!res.ok || contentType.includes('text/html')) {
    throw new Error('Server autentikasi Superadmin tidak tersedia.');
  }
  return (await res.json()) as AdminStatusResponse;
}

function formatApiError(errVal: unknown, fallback: string): string {
  if (!errVal) return fallback;
  if (typeof errVal === 'string') return errVal;
  if (typeof errVal === 'object') {
    const obj = errVal as Record<string, unknown>;
    if (typeof obj.error === 'string') return obj.error;
    if (typeof obj.message === 'string') return obj.message;
    try {
      return JSON.stringify(obj);
    } catch {}
  }
  return String(errVal) || fallback;
}

export async function claimSuperadminPassword(password: string): Promise<AdminLoginResponse> {
  const trimmed = password.trim();
  if (trimmed.length < 8) {
    throw new Error('Kata sandi Superadmin minimal 8 karakter.');
  }
  const res = await fetch('/api/admin/claim', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ password: trimmed }),
  });
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    throw new Error('Server autentikasi Superadmin tidak tersedia.');
  }
  const data = (await res.json().catch(() => ({}))) as Partial<AdminLoginResponse> & { error?: unknown };
  if (!res.ok || !data.token) {
    throw new Error(formatApiError(data.error, 'Gagal mengatur kata sandi Superadmin.'));
  }
  return data as AdminLoginResponse;
}

export async function loginSuperadmin(
  identifier: string,
  password: string
): Promise<AdminLoginResponse> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ identifier, password }),
  });
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    throw new Error('Server autentikasi Superadmin tidak tersedia.');
  }
  const data = (await res.json().catch(() => ({}))) as Partial<AdminLoginResponse> & { error?: unknown };
  if (!res.ok || !data.token) {
    throw new Error(formatApiError(data.error, 'Kredensial Superadmin tidak valid.'));
  }
  return data as AdminLoginResponse;
}

export async function verifySuperadminToken(token: string): Promise<boolean> {
  if (!token || token.startsWith('client_admin_token_')) return false;
  try {
    const res = await fetch('/api/admin/verify', {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || contentType.includes('text/html')) return false;
    const data = (await res.json().catch(() => ({}))) as { valid?: boolean };
    return Boolean(data.valid);
  } catch {
    return false;
  }
}

const DELETED_USERS_KEY = 'nura_deleted_users';

function getDeletedUserIds(): Set<string> {
  const ids = safeReadStorageArray<string>(
    DELETED_USERS_KEY,
    (v): v is string => typeof v === 'string' && v.trim().length > 0
  );
  return new Set(ids);
}

function markUserDeleted(userId: string): void {
  const ids = getDeletedUserIds();
  ids.add(userId);
  safeWriteStorageJson(DELETED_USERS_KEY, Array.from(ids).slice(-100));
}

function sanitizeUserForClient(
  raw: UserAccount & { city?: string; followingStores?: string[] },
  includePrivatePii: boolean
): UserAccount {
  const baseCity =
    raw.buyerProfile?.city || raw.city || raw.sellerProfile?.brandCity || 'Jakarta';
  const followingStores =
    raw.buyerProfile?.followingStores || raw.followingStores || [];

  if (includePrivatePii) {
    return {
      ...raw,
      password: '',
    };
  }

  return {
    id: raw.id,
    name: raw.name || 'Pengguna AROOS',
    avatarUrl: raw.avatarUrl || '',
    email: '',
    phone: '',
    password: '',
    roles: raw.roles || ['buyer', 'seller'],
    activeRole: raw.activeRole || 'buyer',
    accountStatus: raw.accountStatus || 'active',
    buyerProfile: {
      city: baseCity,
      followingStores,
    },
    sellerProfile: raw.sellerProfile,
    createdAt: raw.createdAt || '',
    updatedAt: raw.updatedAt,
  };
}

function getCachedPublicProfiles(): UserAccount[] {
  if (inMemoryPublicProfiles && inMemoryPublicProfiles.length > 0) {
    return inMemoryPublicProfiles;
  }
  const fromDedicated = safeReadStorageArray<UserAccount>(
    PUBLIC_PROFILES_STORAGE_KEY,
    (u): u is UserAccount => Boolean(u && typeof u === 'object' && typeof (u as UserAccount).id === 'string')
  );
  if (fromDedicated.length > 0) {
    const cleaned = fromDedicated.map((u) => sanitizeUserForClient(u, false));
    inMemoryPublicProfiles = cleaned;
    return cleaned;
  }
  const legacyFallback = getAllUsersFromDb().map((u) => sanitizeUserForClient(u, false));
  if (legacyFallback.length > 0) {
    inMemoryPublicProfiles = legacyFallback;
  }
  return legacyFallback;
}

function saveCachedPublicProfiles(profiles: UserAccount[]): void {
  const sanitized = profiles.map((u) => sanitizeUserForClient(u, false));
  inMemoryPublicProfiles = sanitized;
  void writeIndexedDbCache(IDB_PUBLIC_PROFILES_KEY, sanitized);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PUBLIC_PROFILES_SYNC_EVENT, { detail: sanitized }));
  }

  if (safeWriteStorageJson(PUBLIC_PROFILES_STORAGE_KEY, sanitized.slice(0, 120))) {
    return;
  }
  const compact = sanitized.slice(0, 60).map((u) => ({
    ...u,
    avatarUrl: u.avatarUrl?.startsWith('data:') ? '' : u.avatarUrl,
  }));
  safeWriteStorageJson(PUBLIC_PROFILES_STORAGE_KEY, compact);
}

export function invalidatePublicProfilesCache(): void {
  lastPublicProfilesFetchAt = 0;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(PUBLIC_PROFILES_TTL_KEY);
    }
  } catch {}
}

export function subscribeToAllUsers(
  onUpdate: (users: UserAccount[]) => void,
  options?: { includePrivatePii?: boolean }
): () => void {
  const includePrivatePii = Boolean(options?.includePrivatePii);
  const sortUsers = (list: UserAccount[]) =>
    [...list].sort((a, b) => (b.createdAt || b.id).localeCompare(a.createdAt || a.id));

  if (includePrivatePii) {
    try {
      return onSnapshot(
        query(collection(db, 'users'), limit(200)),
        (snapshot) => {
          const list: UserAccount[] = [];
          snapshot.forEach((docSnap) => {
            const data = docSnap.data() as UserAccount;
            if (data && docSnap.id) {
              list.push(sanitizeUserForClient({ ...data, id: docSnap.id }, true));
            }
          });
          onUpdate(sortUsers(list));
        },
        (err) => {
          handleFirestoreQuotaError(err);
          onUpdate(
            sortUsers(getAllUsersFromDb().map((u) => sanitizeUserForClient(u, true)))
          );
        }
      );
    } catch {
      onUpdate(
        sortUsers(getAllUsersFromDb().map((u) => sanitizeUserForClient(u, true)))
      );
      return () => {};
    }
  }

  let active = true;
  const cachedNow = getCachedPublicProfiles();
  if (cachedNow.length > 0) {
    onUpdate(sortUsers(cachedNow));
  }

  const handleLocalSync = (evt: Event) => {
    if (!active) return;
    const detail = (evt as CustomEvent<UserAccount[]>).detail;
    onUpdate(sortUsers(Array.isArray(detail) ? detail : getCachedPublicProfiles()));
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(PUBLIC_PROFILES_SYNC_EVENT, handleLocalSync);
  }

  void (async () => {
    let baseList = cachedNow;
    if (baseList.length === 0) {
      const idb = await readIndexedDbCache<UserAccount[]>(IDB_PUBLIC_PROFILES_KEY);
      if (Array.isArray(idb) && idb.length > 0) {
        baseList = idb.map((u) => sanitizeUserForClient(u, false));
        inMemoryPublicProfiles = baseList;
        if (active) onUpdate(sortUsers(baseList));
      }
    }

    const isFresh =
      baseList.length > 0 &&
      lastPublicProfilesFetchAt > 0 &&
      Date.now() - lastPublicProfilesFetchAt < PUBLIC_PROFILES_CACHE_TTL_MS;
    if (isFresh || isFirestoreQuotaExhausted()) {
      return;
    }

    try {
      if (!inFlightPublicProfilesFetch) {
        inFlightPublicProfilesFetch = (async () => {
          try {
            const snapshot = await getDocs(
              query(collection(db, 'public_profiles'), limit(PUBLIC_PROFILES_QUERY_LIMIT))
            );
            const list: UserAccount[] = [];
            snapshot.forEach((docSnap) => {
              const data = docSnap.data() as UserAccount & { city?: string; followingStores?: string[] };
              if (data && docSnap.id) {
                list.push(sanitizeUserForClient({ ...data, id: docSnap.id }, false));
              }
            });
            const sorted = sortUsers(list);
            lastPublicProfilesFetchAt = Date.now();
            try {
              if (typeof sessionStorage !== 'undefined') {
                sessionStorage.setItem(PUBLIC_PROFILES_TTL_KEY, String(lastPublicProfilesFetchAt));
              }
            } catch {}
            saveCachedPublicProfiles(sorted);
            return sorted;
          } catch (err) {
            handleFirestoreQuotaError(err);
            return sortUsers(baseList.length > 0 ? baseList : getCachedPublicProfiles());
          } finally {
            inFlightPublicProfilesFetch = null;
          }
        })();
      }
      const resolved = await inFlightPublicProfilesFetch;
      if (active) {
        onUpdate(resolved);
      }
    } catch {
      if (active) {
        onUpdate(sortUsers(baseList.length > 0 ? baseList : getCachedPublicProfiles()));
      }
    }
  })();

  return () => {
    active = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener(PUBLIC_PROFILES_SYNC_EVENT, handleLocalSync);
    }
  };
}

export async function adminCreateUser(params: {
  name: string;
  email: string;
  phone: string;
  city: string;
  address?: string;
  postalCode?: string;
  password: string;
  brandName?: string;
  roles?: UserRole[];
  accountStatus?: AccountStatus;
}): Promise<UserAccount> {
  const cleanEmail = normalizeEmail(params.email);
  const nowDate = new Date().toISOString().split('T')[0];
  const nowIso = new Date().toISOString();
  const id = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const cleanCity = (params.city || 'Jakarta Selatan').trim().slice(0, 80);
  const cleanName = params.name.trim().slice(0, 80);

  const hashedPassword = params.password
    ? (await hashPassword(params.password)).slice(0, 200)
    : '';

  const safeBuyerProfile = sanitizeBuyerProfile({
    city: cleanCity,
    address: (params.address || '').trim(),
    postalCode: (params.postalCode || '').trim(),
    totalOrdersCount: 0,
  });

  const safeSellerProfile = sanitizeSellerProfile({
    brandName: (params.brandName || cleanName).trim().slice(0, 80),
    brandCity: cleanCity,
    planId: 'starter',
    registeredAt: nowDate,
    verifiedBrand: true,
  });

  const account: UserAccount = {
    id,
    name: cleanName,
    email: cleanEmail.slice(0, 120),
    phone: (params.phone || '').trim().slice(0, 30),
    password: hashedPassword,
    roles: params.roles && params.roles.length > 0 ? params.roles : ['buyer', 'seller'],
    activeRole: 'buyer',
    accountStatus: params.accountStatus || 'active',
    statusReason: '',
    statusUpdatedAt: nowIso,
    buyerProfile: safeBuyerProfile,
    sellerProfile: safeSellerProfile,
    createdAt: nowDate,
    updatedAt: nowIso,
  };

  if (cleanEmail) {
    try {
      const emailKey = await hashEmailKey(cleanEmail);
      await firestoreSetDoc(doc(db, 'email_registry', emailKey), {
        emailKey,
        userId: id,
        createdAt: nowIso,
      });
    } catch {}
  }

  await firestoreSetDoc(
    doc(db, 'users', id),
    {
      id: account.id,
      name: account.name,
      avatarUrl: '',
      phone: account.phone || '',
      password: account.password || '',
      email: account.email,
      city: cleanCity,
      roles: account.roles,
      activeRole: account.activeRole,
      phoneVerified: Boolean(account.phone),
      buyerProfile: account.buyerProfile || null,
      sellerProfile: account.sellerProfile || null,
      accountStatus: account.accountStatus || 'active',
      statusReason: '',
      statusUpdatedAt: nowIso,
      createdAt: account.createdAt,
      updatedAt: nowIso,
    },
    { merge: true }
  );

  void syncPublicProfileToFirestore(account);
  saveUserToDb(sanitizeUserForClient(account, false));

  return account;
}

export async function adminUpdateUser(
  user: UserAccount,
  updates: {
    name?: string;
    email?: string;
    phone?: string;
    city?: string;
    address?: string;
    brandName?: string;
    accountStatus?: AccountStatus;
    statusReason?: string;
    password?: string;
  }
): Promise<UserAccount> {
  const nowIso = new Date().toISOString();
  const nextCity = (
    updates.city ??
    user.buyerProfile?.city ??
    user.sellerProfile?.brandCity ??
    'Jakarta'
  )
    .trim()
    .slice(0, 80);
  const nextName = (updates.name ?? user.name).trim().slice(0, 80);
  const nextEmail = normalizeEmail(updates.email ?? user.email ?? '');

  const nextPassword =
    updates.password !== undefined
      ? updates.password
        ? (await hashPassword(updates.password)).slice(0, 200)
        : ''
      : user.password || '';

  const safeBuyerProfile = sanitizeBuyerProfile({
    ...(user.buyerProfile || {}),
    city: nextCity,
    ...(updates.address !== undefined ? { address: updates.address.trim() } : {}),
  });

  const safeSellerProfile = sanitizeSellerProfile({
    brandName: (updates.brandName ?? user.sellerProfile?.brandName ?? nextName).trim(),
    brandCity: nextCity,
    planId: user.sellerProfile?.planId || 'starter',
    registeredAt: user.sellerProfile?.registeredAt || user.createdAt || nowIso.split('T')[0],
    verifiedBrand: user.sellerProfile?.verifiedBrand ?? true,
    ...(user.sellerProfile?.brandDescription
      ? { brandDescription: user.sellerProfile.brandDescription }
      : {}),
  });

  const updated: UserAccount = {
    ...user,
    name: nextName,
    email: nextEmail,
    phone: (updates.phone ?? user.phone ?? '').trim().slice(0, 30),
    password: nextPassword,
    accountStatus: updates.accountStatus ?? user.accountStatus ?? 'active',
    statusReason:
      updates.statusReason !== undefined
        ? updates.statusReason.slice(0, 300)
        : user.statusReason || '',
    statusUpdatedAt: updates.accountStatus ? nowIso : user.statusUpdatedAt || nowIso,
    buyerProfile: safeBuyerProfile,
    sellerProfile: safeSellerProfile,
    updatedAt: nowIso,
  };

  const saved = await saveUserToFirestore(updated);
  saveUserToDb(sanitizeUserForClient(saved, false));

  return saved;
}

export async function adminResetUserPassword(
  user: UserAccount,
  newPassword: string
): Promise<UserAccount> {
  return adminUpdateUser(user, { password: newPassword });
}

export async function adminSetUserStatus(
  user: UserAccount,
  status: AccountStatus,
  reason?: string
): Promise<UserAccount> {
  const updated = await adminUpdateUser(user, {
    accountStatus: status,
    statusReason: reason || '',
  });

  if (status === 'banned') {
    try {
      const q = query(collection(db, 'products'), where('sellerId', '==', user.id));
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        if (isFirestoreQuotaExhausted()) break;
        await firestoreUpdateDoc(doc(db, 'products', d.id), {
          isActive: false,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
    } catch {}
  }

  return updated;
}

export async function adminDeleteUser(
  userId: string,
  email?: string,
  options?: { brandName?: string; productIds?: string[] }
): Promise<{ deletedCatalogCount: number }> {
  markUserDeleted(userId);

  let resolvedEmail = normalizeEmail(email || '');
  let resolvedBrandName = (options?.brandName || '').trim();

  if (!resolvedEmail || !resolvedBrandName) {
    try {
      const userSnap = await getDoc(doc(db, 'users', userId));
      if (userSnap.exists()) {
        const uData = userSnap.data() as Partial<UserAccount>;
        if (!resolvedEmail && uData.email) {
          resolvedEmail = normalizeEmail(uData.email);
        }
        if (!resolvedBrandName) {
          resolvedBrandName = (uData.sellerProfile?.brandName || uData.name || '').trim();
        }
      }
    } catch {}
  }

  // Collect all catalog products owned by this user (Firestore + local + caller list)
  const productIdsToDelete = new Set<string>(options?.productIds || []);
  const lowerBrand = resolvedBrandName.toLowerCase();

  getLocalProducts().forEach((p) => {
    if (
      p.sellerId === userId ||
      (!p.sellerId &&
        Boolean(lowerBrand) &&
        (p.sellerBrandName || p.brand || '').trim().toLowerCase() === lowerBrand)
    ) {
      productIdsToDelete.add(p.id);
    }
  });

  if (!isFirestoreQuotaExhausted()) {
    try {
      const qBySeller = query(collection(db, 'products'), where('sellerId', '==', userId));
      const snap = await getDocs(qBySeller);
      snap.forEach((d) => {
        productIdsToDelete.add(d.id);
      });
    } catch (err) {
      console.warn('Firestore seller catalog query warning during user delete:', err);
    }
  }

  let deletedCatalogCount = 0;
  for (const pid of productIdsToDelete) {
    try {
      await deleteProductFromFirestore(pid);
      deletedCatalogCount += 1;
    } catch (err) {
      console.warn(`Failed deleting user catalog item ${pid}:`, err);
    }
  }

  // Clear local user caches (and active local user session if matching)
  try {
    const localList = getAllUsersFromDb().filter((u) => u.id !== userId);
    localStorage.setItem('nura_users_database', JSON.stringify(localList));
  } catch {}
  try {
    if (getCurrentUserAccount()?.id === userId) {
      setCurrentUserAccount(null);
    }
  } catch {}

  if (resolvedEmail) {
    try {
      const emailKey = await hashEmailKey(resolvedEmail);
      await firestoreDeleteDoc(doc(db, 'email_registry', emailKey));
    } catch {}
  }

  try {
    await firestoreDeleteDoc(doc(db, 'users', userId));
  } catch (err) {
    console.warn('Firestore user delete warning:', err);
  }

  try {
    await firestoreDeleteDoc(doc(db, 'public_profiles', userId));
  } catch {}

  return { deletedCatalogCount };
}
