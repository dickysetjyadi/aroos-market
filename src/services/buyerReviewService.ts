import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { BuyerReview, BuyerReviewOutcome } from '../types';
import {
  firestoreSetDoc,
  firestoreUpdateDoc,
  handleFirestoreQuotaError,
} from '../utils/firestoreGuard';
import {
  safeReadStorageArray,
  safeWriteStorageJson,
} from '../utils/safeStorage';

const LOCAL_BUYER_REVIEWS_KEY = 'aroos_buyer_reviews_v1';

const VALID_OUTCOMES: BuyerReviewOutcome[] = [
  'Deal Lancar',
  'Fast Response',
  'Slow Response',
  'No-Show / Hit & Run',
];

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

export function buildBuyerReviewId(conversationId: string): string {
  const safeConv = sanitizeId(conversationId).slice(0, 118);
  return `brev-${safeConv || 'deal'}`.slice(0, 128);
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, value]) => value !== undefined)
  ) as Partial<T>;
}

function formatBuyerReviewError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  if (
    lower.includes('resource-exhausted') ||
    lower.includes('quota') ||
    lower.includes('exceeded')
  ) {
    return new Error('Batas penggunaan database harian tercapai. Silakan coba beberapa saat lagi.');
  }
  if (
    lower.includes('unavailable') ||
    lower.includes('network') ||
    lower.includes('offline') ||
    lower.includes('failed to fetch')
  ) {
    return new Error('Koneksi ke server terputus. Rating pembeli belum tersimpan, silakan coba lagi.');
  }
  if (lower.includes('permission-denied')) {
    return new Error('Data rating pembeli tidak memenuhi validasi server.');
  }
  return new Error(raw || 'Gagal menyimpan rating pembeli.');
}

function readLocalBuyerReviews(): BuyerReview[] {
  return safeReadStorageArray<BuyerReview>(
    LOCAL_BUYER_REVIEWS_KEY,
    (r): r is BuyerReview =>
      Boolean(r && typeof r === 'object' && typeof (r as BuyerReview).id === 'string')
  );
}

function writeLocalBuyerReviews(items: BuyerReview[]) {
  safeWriteStorageJson(LOCAL_BUYER_REVIEWS_KEY, items.slice(0, 200));
}

function upsertLocalBuyerReview(item: BuyerReview) {
  const current = readLocalBuyerReviews();
  const next = [item, ...current.filter((r) => r.id !== item.id)];
  writeLocalBuyerReviews(next);
}

export function sortBuyerReviewsDesc(items: BuyerReview[]): BuyerReview[] {
  return [...items].sort((a, b) => {
    const aTime = Date.parse(a.updatedAtIso || a.createdAtIso || '');
    const bTime = Date.parse(b.updatedAtIso || b.createdAtIso || '');
    if (!Number.isNaN(bTime) && !Number.isNaN(aTime) && bTime !== aTime) {
      return bTime - aTime;
    }
    return b.id.localeCompare(a.id);
  });
}

function sanitizeBuyerReviewPayload(input: BuyerReview): BuyerReview {
  const safeRating = Math.min(5, Math.max(1, Math.round(Number(input.rating) || 5)));
  const safeOutcome: BuyerReviewOutcome = VALID_OUTCOMES.includes(input.outcomeTag)
    ? input.outcomeTag
    : 'Deal Lancar';
  const safeId = sanitizeId(input.id || buildBuyerReviewId(input.conversationId));
  const nowIso = new Date().toISOString();

  return stripUndefined({
    id: safeId,
    conversationId: String(input.conversationId || '').trim().slice(0, 128),
    buyerId: String(input.buyerId || '').trim().slice(0, 128),
    buyerName: String(input.buyerName || 'Pembeli').trim().slice(0, 100) || 'Pembeli',
    sellerId: String(input.sellerId || '').trim().slice(0, 128),
    sellerName: String(input.sellerName || 'Penjual').trim().slice(0, 100) || 'Penjual',
    productId: String(input.productId || '').trim().slice(0, 128),
    productName: String(input.productName || 'Produk').trim().slice(0, 200) || 'Produk',
    agreedPrice:
      typeof input.agreedPrice === 'number' && !Number.isNaN(input.agreedPrice) && input.agreedPrice >= 0
        ? Math.round(input.agreedPrice)
        : undefined,
    rating: safeRating,
    outcomeTag: safeOutcome,
    comment: String(input.comment || '').trim().slice(0, 1000) || safeOutcome,
    date: String(input.date || 'Baru saja').trim().slice(0, 64),
    createdAtIso: String(input.createdAtIso || nowIso).slice(0, 64),
    updatedAtIso: input.updatedAtIso ? String(input.updatedAtIso).slice(0, 64) : undefined,
  }) as BuyerReview;
}

export async function getBuyerReviewForConversation(
  conversationId: string
): Promise<BuyerReview | null> {
  if (!conversationId) return null;
  const reviewId = buildBuyerReviewId(conversationId);
  const localMatch = readLocalBuyerReviews().find(
    (r) => r.id === reviewId || r.conversationId === conversationId
  );

  try {
    const snap = await getDoc(doc(db, 'buyer_reviews', reviewId));
    if (snap.exists()) {
      const data = { ...(snap.data() as BuyerReview), id: snap.id };
      upsertLocalBuyerReview(data);
      return data;
    }
    return localMatch || null;
  } catch (err) {
    console.warn('getBuyerReviewForConversation fallback to local:', err);
    return localMatch || null;
  }
}

export async function saveBuyerReviewInFirestore(
  review: BuyerReview,
  existing?: BuyerReview | null
): Promise<BuyerReview> {
  const nowIso = new Date().toISOString();
  const formattedDate = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date());

  const sanitized = sanitizeBuyerReviewPayload({
    ...review,
    id: review.id || buildBuyerReviewId(review.conversationId),
    date: formattedDate,
    createdAtIso: existing?.createdAtIso || review.createdAtIso || nowIso,
    updatedAtIso: existing ? nowIso : review.updatedAtIso,
  });

  try {
    const docRef = doc(db, 'buyer_reviews', sanitized.id);
    if (existing) {
      await firestoreUpdateDoc(
        docRef,
        stripUndefined({
          rating: sanitized.rating,
          outcomeTag: sanitized.outcomeTag,
          comment: sanitized.comment,
          agreedPrice: sanitized.agreedPrice,
          date: sanitized.date,
          updatedAtIso: nowIso,
        })
      );
    } else {
      const existingSnap = await getDoc(docRef);
      if (existingSnap.exists()) {
        await firestoreUpdateDoc(
          docRef,
          stripUndefined({
            rating: sanitized.rating,
            outcomeTag: sanitized.outcomeTag,
            comment: sanitized.comment,
            agreedPrice: sanitized.agreedPrice,
            date: sanitized.date,
            updatedAtIso: nowIso,
          })
        );
      } else {
        await firestoreSetDoc(docRef, sanitized);
      }
    }
    upsertLocalBuyerReview(sanitized);
    return sanitized;
  } catch (err) {
    throw formatBuyerReviewError(err);
  }
}

export function subscribeToBuyerReviewsForBuyer(
  buyerId: string,
  onUpdate: (reviews: BuyerReview[]) => void
): () => void {
  const cleanBuyerId = String(buyerId || '').trim();
  if (!cleanBuyerId) {
    onUpdate([]);
    return () => {};
  }

  const localCached = sortBuyerReviewsDesc(
    readLocalBuyerReviews().filter((r) => r.buyerId === cleanBuyerId)
  );
  if (localCached.length > 0) {
    onUpdate(localCached);
  }

  const q = query(
    collection(db, 'buyer_reviews'),
    where('buyerId', '==', cleanBuyerId),
    limit(50)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const remoteList: BuyerReview[] = [];
      snapshot.forEach((docSnap) => {
        remoteList.push({ ...(docSnap.data() as BuyerReview), id: docSnap.id });
      });

      const allLocal = readLocalBuyerReviews().filter((r) => r.buyerId !== cleanBuyerId);
      writeLocalBuyerReviews([...remoteList, ...allLocal]);
      onUpdate(sortBuyerReviewsDesc(remoteList));
    },
    (error) => {
      handleFirestoreQuotaError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, `buyer_reviews?buyerId=${cleanBuyerId}`);
      } catch (err) {
        console.warn('Buyer reviews snapshot fallback to local cache:', err);
      }
      onUpdate(localCached);
    }
  );
}
