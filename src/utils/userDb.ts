import { UserAccount, UserProfile, UserRole } from '../types';
import {
  safeReadStorageArray,
  safeReadStorageJson,
  safeRemoveStorageKey,
  safeWriteStorageJson,
} from './safeStorage';

const USERS_DB_KEY = 'nura_users_database';
const CURRENT_USER_KEY = 'nura_current_user_account';

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

export const isValidEmailFormat = (email: string): boolean => {
  const clean = normalizeEmail(email);
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
};

function isValidStoredUser(val: unknown): val is UserAccount {
  return Boolean(
    val &&
      typeof val === 'object' &&
      typeof (val as UserAccount).id === 'string' &&
      (val as UserAccount).id.trim().length > 0
  );
}

/**
 * Strip credential hashes and private PII before caching directory entries locally.
 */
function toPublicDirectoryUser(user: UserAccount): UserAccount {
  return {
    id: user.id,
    name: user.name || 'Pengguna AROOS',
    avatarUrl: user.avatarUrl || '',
    email: '',
    phone: '',
    password: '',
    roles: Array.isArray(user.roles) && user.roles.length > 0 ? user.roles : ['buyer', 'seller'],
    activeRole: user.activeRole === 'seller' ? 'seller' : 'buyer',
    accountStatus: user.accountStatus || 'active',
    buyerProfile: user.buyerProfile
      ? {
          city: user.buyerProfile.city || user.sellerProfile?.brandCity || 'Indonesia',
          followingStores: Array.isArray(user.buyerProfile.followingStores)
            ? user.buyerProfile.followingStores
            : [],
        }
      : {
          city: user.sellerProfile?.brandCity || 'Indonesia',
          followingStores: [],
        },
    sellerProfile: user.sellerProfile,
    createdAt: user.createdAt || '',
    updatedAt: user.updatedAt,
  };
}

function stripPasswordFromAccount(user: UserAccount): UserAccount {
  return {
    ...user,
    password: '',
  };
}

export const getAllUsersFromDb = (): UserAccount[] => {
  const parsed = safeReadStorageArray<UserAccount>(USERS_DB_KEY, isValidStoredUser);
  const clean = parsed
    .filter((u) => u.id !== 'usr-buyer-001' && u.id !== 'usr-seller-001')
    .map(toPublicDirectoryUser);

  if (clean.length !== parsed.length || parsed.some((u) => Boolean(u.password || u.email || u.phone))) {
    safeWriteStorageJson(USERS_DB_KEY, clean);
  }
  return clean;
};

export const findLocalUserByEmail = (email: string): UserAccount | null => {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return null;
  const current = getCurrentUserAccount();
  if (current && normalizeEmail(current.email || '') === cleanEmail) {
    return current;
  }
  const users = getAllUsersFromDb();
  return users.find((u) => normalizeEmail(u.email || '') === cleanEmail) || null;
};

export const saveUserToDb = (user: UserAccount): UserAccount[] => {
  const users = getAllUsersFromDb();
  const sanitizedUser = toPublicDirectoryUser(user);
  const existingIndex = users.findIndex((u) => u.id === sanitizedUser.id);
  let updatedList: UserAccount[];

  if (existingIndex > -1) {
    updatedList = [...users];
    updatedList[existingIndex] = { ...updatedList[existingIndex], ...sanitizedUser };
  } else {
    updatedList = [sanitizedUser, ...users];
  }

  safeWriteStorageJson(USERS_DB_KEY, updatedList.slice(0, 300));
  return updatedList;
};

export const getCurrentUserAccount = (): UserAccount | null => {
  const user = safeReadStorageJson<UserAccount | null>(
    CURRENT_USER_KEY,
    (val): val is UserAccount | null => isValidStoredUser(val),
    null
  );
  if (!user) return null;
  if (user.id === 'usr-buyer-001' || user.id === 'usr-seller-001') {
    safeRemoveStorageKey(CURRENT_USER_KEY);
    return null;
  }
  if (user.password) {
    const cleaned = stripPasswordFromAccount(user);
    safeWriteStorageJson(CURRENT_USER_KEY, cleaned);
    return cleaned;
  }
  return user;
};

export const setCurrentUserAccount = (user: UserAccount | null) => {
  if (user) {
    const cleaned = stripPasswordFromAccount(user);
    safeWriteStorageJson(CURRENT_USER_KEY, cleaned);
    saveUserToDb(cleaned);
  } else {
    safeRemoveStorageKey(CURRENT_USER_KEY);
  }
};

// Convert UserAccount to UserProfile format for app legacy compatibility
export const userAccountToProfile = (account: UserAccount | null): UserProfile => {
  if (!account) {
    return {
      isRegistered: false,
      name: '',
      phone: '',
      email: '',
      isSeller: false,
      roles: ['buyer'],
      activeRole: 'buyer',
    };
  }

  // All registered users are universal users (can buy and sell!)
  return {
    id: account.id,
    isRegistered: true,
    name: account.name,
    avatarUrl: account.avatarUrl || '',
    phone: account.phone || '',
    phoneVerified: Boolean(account.phoneVerified),
    email: account.email,
    isSeller: true,
    brandName: account.sellerProfile?.brandName || account.name,
    brandCity: account.sellerProfile?.brandCity || 'Bandung',
    roles: Array.from(new Set([...(account.roles || ['buyer']), 'seller'])),
    activeRole: account.activeRole || 'buyer',
    buyerProfile: account.buyerProfile,
    sellerProfile: account.sellerProfile || {
      brandName: account.name,
      brandCity: 'Bandung',
      planId: 'starter',
      registeredAt: account.createdAt || new Date().toISOString().split('T')[0],
      verifiedBrand: true,
    },
  };
};
