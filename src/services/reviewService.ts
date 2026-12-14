import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { Review } from '../types';
import { resolveBundledAssetList } from '../assets/productAssets';
import {
  FIRESTORE_TX_TWO_ATTEMPTS,
  firestoreDeleteDoc,
  firestoreSetDoc,
  handleFirestoreQuotaError,
  handleFirestoreWriteError,
  isFirestoreQuotaExhausted,
} from '../utils/firestoreGuard';
import {
  safeReadStorageArray,
  safeWriteStorageJson,
} from '../utils/safeStorage';
import { readIndexedDbCache, writeIndexedDbCache } from '../utils/indexedDbCache';

const LOCAL_REVIEWS_KEY = 'nura_reviews';
const IDB_REVIEWS_KEY = 'aroos_reviews_idb_v1';
const REVIEWS_TTL_STORAGE_KEY = 'aroos_reviews_last_fetch_v1';
const REVIEWS_LOCAL_SYNC_EVENT = 'aroos:reviews-local-sync';
const REVIEWS_CACHE_TTL_MS = 5 * 60 * 1000;
const REVIEWS_QUERY_LIMIT = 80;

let inMemoryReviewsCache: Review[] | null = null;
let inFlightReviewsFetch: Promise<Review[]> | null = null;
let lastReviewsFetchAt = 0;

try {
  if (typeof sessionStorage !== 'undefined') {
    const rawTs = Number(sessionStorage.getItem(REVIEWS_TTL_STORAGE_KEY) || '0');
    if (Number.isFinite(rawTs) && rawTs > 0) {
      lastReviewsFetchAt = rawTs;
    }
  }
} catch {}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, value]) => value !== undefined)
  ) as Partial<T>;
}

function formatReviewFirestoreError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  if (
    lower.includes('resource-exhausted') ||
    lower.includes('quota') ||
    lower.includes('too many requests')
  ) {
    return new Error('Kuota tulis harian database penuh. Ulasan belum dapat tersinkron ke perangkat lain.');
  }
  if (
    lower.includes('unavailable') ||
    lower.includes('network') ||
    lower.includes('offline') ||
    lower.includes('failed to fetch')
  ) {
    return new Error('Koneksi ke server terputus. Ulasan belum tersimpan, silakan coba lagi.');
  }
  if (lower.includes('permission-denied')) {
    return new Error('Data ulasan tidak memenuhi aturan validasi server. Periksa panjang teks atau foto.');
  }
  if (lower.includes('exceeds the maximum') || lower.includes('too large')) {
    return new Error('Ukuran foto ulasan terlalu besar untuk dikirim ke server.');
  }
  return new Error(raw || 'Gagal menyimpan ulasan ke server. Silakan coba lagi.');
}

const LEGACY_MOCK_REVIEW_IDS = new Set([
  'rev-01',
  'rev-02',
  'rev-03',
  'rev-04',
  'rev-05',
  'rev-06',
  'rev-07',
]);

const LEGACY_MOCK_PRODUCT_IDS = new Set([
  'prod-001',
  'prod-002',
  'prod-003',
  'prod-004',
  'prod-005',
  'prod-006',
  'prod-007',
]);

function isLegacyMockReview(review: Review): boolean {
  if (!review || !review.id) return true;
  return (
    LEGACY_MOCK_REVIEW_IDS.has(review.id) ||
    LEGACY_MOCK_PRODUCT_IDS.has(review.productId)
  );
}

function normalizeReviewImages(review: Review): Review {
  if (!Array.isArray(review.images) || review.images.length === 0) return review;
  return {
    ...review,
    images: resolveBundledAssetList(review.images),
  };
}

function isValidReviewItem(r: unknown): r is Review {
  return Boolean(
    r &&
      typeof r === 'object' &&
      typeof (r as Review).id === 'string' &&
      typeof (r as Review).productId === 'string'
  );
}

export function getLocalReviews(): Review[] {
  if (inMemoryReviewsCache && inMemoryReviewsCache.length > 0) {
    return inMemoryReviewsCache;
  }
  const parsed = safeReadStorageArray<Review>(LOCAL_REVIEWS_KEY, isValidReviewItem);
  if (parsed.length === 0) return [];
  const filtered = parsed.filter((r) => !isLegacyMockReview(r)).map(normalizeReviewImages);
  inMemoryReviewsCache = filtered;
  if (filtered.length !== parsed.length) {
    saveLocalReviews(filtered);
  }
  return filtered;
}

export async function hydrateLocalReviewsFromIndexedDb(): Promise<Review[]> {
  const idbCached = await readIndexedDbCache<Review[]>(IDB_REVIEWS_KEY);
  if (!Array.isArray(idbCached) || idbCached.length === 0) {
    return getLocalReviews();
  }
  const filtered = idbCached
    .filter(isValidReviewItem)
    .filter((r) => !isLegacyMockReview(r))
    .map(normalizeReviewImages);
  if (filtered.length > 0) {
    inMemoryReviewsCache = filtered;
  }
  return filtered.length > 0 ? filtered : getLocalReviews();
}

function notifyLocalReviewsUpdated(reviews: Review[]): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REVIEWS_LOCAL_SYNC_EVENT, { detail: reviews }));
  }
}

export function saveLocalReviews(reviews: Review[]): void {
  const capped = reviews.slice(0, 200);
  inMemoryReviewsCache = capped;
  void writeIndexedDbCache(IDB_REVIEWS_KEY, capped);
  notifyLocalReviewsUpdated(capped);

  if (safeWriteStorageJson(LOCAL_REVIEWS_KEY, capped)) {
    return;
  }
  const compact = capped.slice(0, 60).map((r) => ({
    ...r,
    images: undefined,
    authorAvatar: r.authorAvatar?.startsWith('data:') ? undefined : r.authorAvatar,
  }));
  safeWriteStorageJson(LOCAL_REVIEWS_KEY, compact);
}

export async function createReviewInFirestore(review: Review): Promise<Review> {
  const safeImages = Array.isArray(review.images)
    ? (resolveBundledAssetList(review.images) || [])
        .filter((img): img is string => typeof img === 'string' && img.length > 0 && img.length <= 750000)
        .slice(0, 4)
    : undefined;

  const safeReview: Review = stripUndefined({
    id: String(review.id).slice(0, 128),
    productId: String(review.productId).slice(0, 128),
    buyerId: review.buyerId ? String(review.buyerId).slice(0, 128) : undefined,
    orderId: review.orderId ? String(review.orderId).slice(0, 128) : undefined,
    author: String(review.author || 'Pembeli').slice(0, 100),
    authorAvatar:
      typeof review.authorAvatar === 'string' && review.authorAvatar.length > 0 && review.authorAvatar.length <= 300000
        ? review.authorAvatar
        : undefined,
    city: String(review.city || 'Indonesia').slice(0, 80),
    rating: Math.min(5, Math.max(1, Number(review.rating) || 5)),
    comment: String(review.comment || '').slice(0, 1500),
    sizePurchased: String(review.sizePurchased || 'Standar').slice(0, 40),
    fitFeedback: review.fitFeedback || 'Pas',
    verifiedPurchase: Boolean(review.verifiedPurchase),
    date: String(review.date || 'Hari ini').slice(0, 64),
    helpfulCount: Math.max(0, Number(review.helpfulCount ?? 0) || 0),
    helpfulVoterIds: Array.isArray(review.helpfulVoterIds)
      ? review.helpfulVoterIds
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .map((v) => v.trim().slice(0, 128))
          .slice(0, 200)
      : undefined,
    helpfulVoterNames: Array.isArray(review.helpfulVoterNames)
      ? review.helpfulVoterNames
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .map((v) => v.trim().slice(0, 100))
          .slice(0, 200)
      : undefined,
    images: safeImages,
    userStats: review.userStats ? String(review.userStats).slice(0, 100) : undefined,
    createdAtIso: review.createdAtIso || new Date().toISOString(),
  }) as Review;

  try {
    await firestoreSetDoc(doc(db, 'reviews', safeReview.id), safeReview);
  } catch (err) {
    throw formatReviewFirestoreError(err);
  }

  const current = getLocalReviews();
  saveLocalReviews([safeReview, ...current.filter((r) => r.id !== safeReview.id)]);

  return safeReview;
}

export async function deleteReviewFromFirestore(reviewId: string): Promise<void> {
  try {
    await firestoreDeleteDoc(doc(db, 'reviews', reviewId));
  } catch (err) {
    throw formatReviewFirestoreError(err);
  }
  saveLocalReviews(getLocalReviews().filter((r) => r.id !== reviewId));
}

export async function incrementReviewHelpfulTransaction(
  reviewId: string,
  delta: 1 | -1 = 1,
  voter?: { userId: string; userName: string }
): Promise<{
  helpfulCount: number;
  helpfulVoterIds: string[];
  helpfulVoterNames: string[];
}> {
  const localItem = getLocalReviews().find((r) => r.id === reviewId);
  const existingLocalIds = Array.isArray(localItem?.helpfulVoterIds)
    ? localItem.helpfulVoterIds.filter((v): v is string => typeof v === 'string')
    : [];
  const existingLocalNames = Array.isArray(localItem?.helpfulVoterNames)
    ? localItem.helpfulVoterNames.filter((v): v is string => typeof v === 'string')
    : [];
  const voterId = voter?.userId?.trim().slice(0, 128) || '';
  const voterName = (voter?.userName || 'Pengguna AROOS').trim().slice(0, 100) || 'Pengguna AROOS';

  const computeNext = (
    currentCount: number,
    currentIds: string[],
    currentNames: string[]
  ) => {
    const cleanIds = currentIds.filter((v): v is string => typeof v === 'string' && v.length > 0);
    const cleanNames = currentNames.filter((v): v is string => typeof v === 'string' && v.length > 0);

    if (!voterId) {
      return {
        helpfulCount: Math.max(0, currentCount + delta),
        helpfulVoterIds: cleanIds.slice(0, 200),
        helpfulVoterNames: cleanNames.slice(0, 200),
      };
    }

    const idx = cleanIds.indexOf(voterId);
    if (delta === -1) {
      if (idx > -1) {
        const nextIds = cleanIds.filter((_, i) => i !== idx);
        const nextNames = cleanNames.filter((_, i) => i !== idx);
        return {
          helpfulCount: Math.max(nextIds.length, Math.max(0, currentCount - 1)),
          helpfulVoterIds: nextIds,
          helpfulVoterNames: nextNames,
        };
      }
      return {
        helpfulCount: Math.max(cleanIds.length, Math.max(0, currentCount - 1)),
        helpfulVoterIds: cleanIds,
        helpfulVoterNames: cleanNames,
      };
    }

    if (idx > -1) {
      const nextNames = cleanNames.map((n, i) => (i === idx ? voterName : n));
      return {
        helpfulCount: Math.max(cleanIds.length, currentCount),
        helpfulVoterIds: cleanIds,
        helpfulVoterNames: nextNames,
      };
    }

    const nextIds = [...cleanIds, voterId].slice(-200);
    const nextNames = [...cleanNames, voterName].slice(-200);
    return {
      helpfulCount: Math.max(nextIds.length, Math.max(0, currentCount) + 1),
      helpfulVoterIds: nextIds,
      helpfulVoterNames: nextNames,
    };
  };

  const optimistic = computeNext(
    Math.max(0, Number(localItem?.helpfulCount ?? 0) || 0),
    existingLocalIds,
    existingLocalNames
  );

  try {
    const docRef = doc(db, 'reviews', reviewId);
    const result = await runTransaction(
      db,
      async (tx) => {
        const snap = await tx.get(docRef);
        if (!snap.exists()) {
          return optimistic;
        }
        const data = snap.data() as Review;
        const current = Math.max(0, Number(data.helpfulCount) || 0);
        const currentIds = Array.isArray(data.helpfulVoterIds) ? data.helpfulVoterIds : [];
        const currentNames = Array.isArray(data.helpfulVoterNames) ? data.helpfulVoterNames : [];
        const nextState = computeNext(current, currentIds, currentNames);
        tx.update(docRef, {
          helpfulCount: nextState.helpfulCount,
          helpfulVoterIds: nextState.helpfulVoterIds,
          helpfulVoterNames: nextState.helpfulVoterNames,
        });
        return nextState;
      },
      FIRESTORE_TX_TWO_ATTEMPTS
    );

    const updatedLocal = getLocalReviews().map((r) =>
      r.id === reviewId
        ? {
            ...r,
            helpfulCount: result.helpfulCount,
            helpfulVoterIds: result.helpfulVoterIds,
            helpfulVoterNames: result.helpfulVoterNames,
          }
        : r
    );
    saveLocalReviews(updatedLocal);
    return result;
  } catch (err) {
    handleFirestoreWriteError(err);
    throw formatReviewFirestoreError(err);
  }
}

export function subscribeToLiveReviews(
  onUpdate: (reviews: Review[]) => void
): () => void {
  const sortReviews = (list: Review[]) =>
    [...list].sort((a, b) =>
      (b.createdAtIso || b.id).localeCompare(a.createdAtIso || a.id)
    );

  let active = true;
  const localNow = getLocalReviews();
  if (localNow.length > 0) {
    onUpdate(sortReviews(localNow));
  }

  const handleLocalSync = (evt: Event) => {
    if (!active) return;
    const detail = (evt as CustomEvent<Review[]>).detail;
    onUpdate(sortReviews(Array.isArray(detail) ? detail : getLocalReviews()));
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(REVIEWS_LOCAL_SYNC_EVENT, handleLocalSync);
  }

  void (async () => {
    const idbList = localNow.length > 0 ? localNow : await hydrateLocalReviewsFromIndexedDb();
    if (!active) return;
    if (idbList.length > 0) {
      onUpdate(sortReviews(idbList));
    }

    const isFresh =
      idbList.length > 0 &&
      lastReviewsFetchAt > 0 &&
      Date.now() - lastReviewsFetchAt < REVIEWS_CACHE_TTL_MS;
    if (isFresh || isFirestoreQuotaExhausted()) {
      return;
    }

    try {
      if (!inFlightReviewsFetch) {
        inFlightReviewsFetch = (async () => {
          try {
            const snapshot = await getDocs(query(collection(db, 'reviews'), limit(REVIEWS_QUERY_LIMIT)));
            const list: Review[] = [];
            snapshot.forEach((docSnap) => {
              const data = docSnap.data() as Review;
              const item = { ...data, id: docSnap.id };
              if (!isLegacyMockReview(item)) {
                list.push(normalizeReviewImages(item));
              }
            });
            const sorted = sortReviews(list);
            lastReviewsFetchAt = Date.now();
            try {
              if (typeof sessionStorage !== 'undefined') {
                sessionStorage.setItem(REVIEWS_TTL_STORAGE_KEY, String(lastReviewsFetchAt));
              }
            } catch {}
            saveLocalReviews(sorted);
            return sorted;
          } catch (err) {
            handleFirestoreQuotaError(err);
            return sortReviews(idbList.length > 0 ? idbList : getLocalReviews());
          } finally {
            inFlightReviewsFetch = null;
          }
        })();
      }
      const resolved = await inFlightReviewsFetch;
      if (active) {
        onUpdate(resolved);
      }
    } catch {
      if (active) {
        onUpdate(sortReviews(idbList.length > 0 ? idbList : getLocalReviews()));
      }
    }
  })();

  return () => {
    active = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener(REVIEWS_LOCAL_SYNC_EVENT, handleLocalSync);
    }
  };
}
