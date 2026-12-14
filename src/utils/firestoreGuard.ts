import {
  runTransaction,
  type DocumentReference,
  type SetOptions,
  type DocumentData,
} from 'firebase/firestore';
import { db } from '../lib/firebase';

const QUOTA_BACKOFF_STORAGE_KEY = 'aroos_fs_quota_backoff_v1';
const QUOTA_COOLDOWN_MS = 30 * 60 * 1000;

export const FIRESTORE_TX_ONE_ATTEMPT = { maxAttempts: 1 } as const;
export const FIRESTORE_TX_TWO_ATTEMPTS = { maxAttempts: 2 } as const;

function getPacificDateKey(): string {
  try {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

let quotaHitAt = 0;
let quotaHitPstDay = '';

try {
  if (typeof localStorage !== 'undefined') {
    const raw = localStorage.getItem(QUOTA_BACKOFF_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { hitAt?: number; pstDay?: string };
      if (
        typeof parsed?.hitAt === 'number' &&
        typeof parsed?.pstDay === 'string' &&
        parsed.pstDay === getPacificDateKey() &&
        Date.now() - parsed.hitAt < QUOTA_COOLDOWN_MS
      ) {
        quotaHitAt = parsed.hitAt;
        quotaHitPstDay = parsed.pstDay;
      } else {
        localStorage.removeItem(QUOTA_BACKOFF_STORAGE_KEY);
      }
    }
  }
} catch {}

export function isQuotaError(err: unknown): boolean {
  if (!err) return false;
  const msg = String((err as { message?: unknown })?.message || err).toLowerCase();
  const code = String((err as { code?: unknown })?.code || '').toLowerCase();
  return (
    code.includes('resource-exhausted') ||
    msg.includes('resource-exhausted') ||
    msg.includes('quota limit exceeded') ||
    msg.includes('too many requests')
  );
}

export function isFirestoreQuotaExhausted(): boolean {
  if (!quotaHitAt) return false;
  const currentDay = getPacificDateKey();
  if (quotaHitPstDay !== currentDay || Date.now() - quotaHitAt >= QUOTA_COOLDOWN_MS) {
    clearFirestoreQuotaBackoff();
    return false;
  }
  return true;
}

export function clearFirestoreQuotaBackoff(): void {
  quotaHitAt = 0;
  quotaHitPstDay = '';
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(QUOTA_BACKOFF_STORAGE_KEY);
    }
  } catch {}
}

export function handleFirestoreQuotaError(err: unknown): boolean {
  if (!isQuotaError(err)) return false;
  const wasActive = isFirestoreQuotaExhausted();
  quotaHitAt = Date.now();
  quotaHitPstDay = getPacificDateKey();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        QUOTA_BACKOFF_STORAGE_KEY,
        JSON.stringify({ hitAt: quotaHitAt, pstDay: quotaHitPstDay })
      );
    }
  } catch {}
  if (!wasActive) {
    console.warn('Firestore daily quota exceeded. Switching to local/IndexedDB cache until reset.');
  }
  return true;
}

export function handleFirestoreWriteError(err: unknown): boolean {
  return handleFirestoreQuotaError(err);
}

/**
 * Direct unary-Commit write helpers (maxAttempts: 1) so Firestore fails fast on
 * `resource-exhausted` instead of queuing inside PersistentWriteStream and
 * emitting endless "Using maximum backoff delay" retry loops.
 */
export async function firestoreSetDoc(
  docRef: DocumentReference<DocumentData>,
  data: DocumentData,
  options?: SetOptions
): Promise<void> {
  try {
    await runTransaction(
      db,
      async (tx) => {
        if (options) {
          tx.set(docRef, data, options);
        } else {
          tx.set(docRef, data);
        }
      },
      FIRESTORE_TX_ONE_ATTEMPT
    );
    clearFirestoreQuotaBackoff();
  } catch (err) {
    handleFirestoreWriteError(err);
    throw err;
  }
}

export async function firestoreUpdateDoc(
  docRef: DocumentReference<DocumentData>,
  data: DocumentData
): Promise<void> {
  try {
    await runTransaction(
      db,
      async (tx) => {
        tx.update(docRef, data);
      },
      FIRESTORE_TX_ONE_ATTEMPT
    );
    clearFirestoreQuotaBackoff();
  } catch (err) {
    handleFirestoreWriteError(err);
    throw err;
  }
}

export async function firestoreDeleteDoc(
  docRef: DocumentReference<DocumentData>
): Promise<void> {
  try {
    await runTransaction(
      db,
      async (tx) => {
        tx.delete(docRef);
      },
      FIRESTORE_TX_ONE_ATTEMPT
    );
    clearFirestoreQuotaBackoff();
  } catch (err) {
    handleFirestoreWriteError(err);
    throw err;
  }
}

export async function safeFirestoreWrite<T>(writeFn: () => Promise<T>): Promise<T | null> {
  if (isFirestoreQuotaExhausted()) {
    return null;
  }
  try {
    const res = await writeFn();
    clearFirestoreQuotaBackoff();
    return res;
  } catch (err) {
    if (handleFirestoreWriteError(err)) {
      return null;
    }
    throw err;
  }
}
