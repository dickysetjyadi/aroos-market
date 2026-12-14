import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { Product } from '../types';
import {
  FIRESTORE_TX_TWO_ATTEMPTS,
  firestoreDeleteDoc,
  firestoreSetDoc,
  firestoreUpdateDoc,
  handleFirestoreQuotaError,
  handleFirestoreWriteError,
  isFirestoreQuotaExhausted,
  safeFirestoreWrite,
} from '../utils/firestoreGuard';
import { INITIAL_PRODUCTS } from '../data/mockData';
import {
  PRODUCT_ASSETS,
  resolveBundledAssetList,
  resolveBundledAssetUrl,
} from '../assets/productAssets';
import { sanitizeExternalUrl } from '../utils/safeExternalUrl';
import { generateProductSlug } from '../utils/slug';
import {
  safeReadStorageArray,
  safeWriteStorageJson,
} from '../utils/safeStorage';
import {
  readIndexedDbCache,
  writeIndexedDbCache,
} from '../utils/indexedDbCache';
import {
  fitHdGalleryImagesToBudget,
} from '../utils/imageCompression';

const STORAGE_KEY = 'nura_products';
const IDB_PRODUCTS_KEY = 'aroos_products_idb_v1';
const PRODUCTS_TTL_STORAGE_KEY = 'aroos_products_last_fetch_v1';
const PRODUCTS_CACHE_TTL_MS = 3 * 60 * 1000;
const PRODUCTS_QUERY_LIMIT = 80;
const PRODUCTS_LOCAL_SYNC_EVENT = 'aroos:products-local-sync';
const DELETED_IDS_KEY = 'nura_deleted_products';
const DELETED_BASE_SKU = 'DELETED_BASE';
const MAX_FIRESTORE_DOC_BYTES = 820_000;
const HD_GALLERY_COLLECTION = 'product_galleries';
const MAX_HD_GALLERY_DOC_BYTES = 820_000;
const CATALOG_GALLERY_BUDGET_BYTES = 520_000;

const hdGalleryMemoryCache = new Map<string, string[]>();
let inMemoryProductsCache: Product[] | null = null;
let hasHydratedIndexedDb = false;
let lastProductsFetchAt = 0;
let inFlightProductsFetch: Promise<Product[]> | null = null;

try {
  if (typeof sessionStorage !== 'undefined') {
    const rawTs = Number(sessionStorage.getItem(PRODUCTS_TTL_STORAGE_KEY) || '0');
    if (Number.isFinite(rawTs) && rawTs > 0) {
      lastProductsFetchAt = rawTs;
    }
  }
} catch {}

export interface ProductHdGalleryDoc {
  productId: string;
  images: string[];
  sellerId?: string;
  sellerAuthUid?: string;
  updatedAt: string;
}

/**
 * Fetches on-demand full-resolution HD WebP gallery images for ProductDetailModal & Inventory edit.
 * Returns null if the product uses external URLs or has no separate HD gallery document yet.
 */
export async function getProductHdGallery(productId: string): Promise<string[] | null> {
  if (!productId) return null;
  const cached = hdGalleryMemoryCache.get(productId);
  if (cached && cached.length > 0) {
    return [...cached];
  }
  if (isFirestoreQuotaExhausted()) {
    return null;
  }

  try {
    const snap = await getDoc(doc(db, HD_GALLERY_COLLECTION, productId));
    if (!snap.exists()) return null;
    const data = snap.data() as Partial<ProductHdGalleryDoc> | undefined;
    const imgs = Array.isArray(data?.images)
      ? (resolveBundledAssetList(data.images) || []).filter(
          (img): img is string => typeof img === 'string' && img.length > 0
        )
      : [];
    if (imgs.length === 0) return null;
    hdGalleryMemoryCache.set(productId, imgs);
    return [...imgs];
  } catch {
    return null;
  }
}

export function getDeletedProductIds(): Set<string> {
  const ids = safeReadStorageArray<string>(
    DELETED_IDS_KEY,
    (id): id is string => typeof id === 'string' && id.trim().length > 0
  );
  return new Set(ids);
}

function markProductDeleted(productId: string): void {
  const ids = getDeletedProductIds();
  ids.add(productId);
  safeWriteStorageJson(DELETED_IDS_KEY, Array.from(ids).slice(-100));
}

function clearProductDeleted(productId: string): void {
  const ids = getDeletedProductIds();
  if (ids.delete(productId)) {
    safeWriteStorageJson(DELETED_IDS_KEY, Array.from(ids));
  }
}

/**
 * Curated preset product images for local Indonesian fashion atelier
 */
export const FASHION_IMAGE_PRESETS = [
  {
    name: 'Batik Outer Sogan Halus',
    url: PRODUCT_ASSETS.productBatikOuter,
    category: 'Batik & Etnik',
  },
  {
    name: 'Relaxed Workshirt Earth Linen',
    url: PRODUCT_ASSETS.productOversizedLinen,
    category: 'Atasan',
  },
  {
    name: 'Sneakers Kanvas Vulkanisir Raw Cream',
    url: PRODUCT_ASSETS.productCanvasSneakers,
    category: 'Sepatu',
  },
  {
    name: 'Tenun Ikat Oversized Blazer',
    url: PRODUCT_ASSETS.heroLocalFashion,
    category: 'Outerwear',
  },
  {
    name: 'Kemeja Katun Sogan Daun',
    url: PRODUCT_ASSETS.productDenimJacket,
    category: 'Atasan',
  },
  {
    name: 'Celana Kulot Linen Ivory',
    url: PRODUCT_ASSETS.studioPleatedTrouser,
    category: 'Bawahan',
  },
  {
    name: 'Tas Selempang Kanvas Lurik',
    url: PRODUCT_ASSETS.studioHeavyweightHoodie,
    category: 'Aksesoris',
  },
];

const LEGACY_MOCK_PRODUCT_IDS = new Set([
  'prod-001',
  'prod-002',
  'prod-003',
  'prod-004',
  'prod-005',
  'prod-006',
  'prod-007',
  'prod-sample-1',
  'prod-sample-2',
  'prod-sample-3',
  'prod-sample-4',
]);

function isTestOrDiagnosticProduct(product: Product): boolean {
  if (!product || !product.id) return true;
  if (LEGACY_MOCK_PRODUCT_IDS.has(product.id) || product.sku === DELETED_BASE_SKU) {
    return true;
  }
  const idLower = product.id.toLowerCase();
  const sellerIdLower = (product.sellerId || '').toLowerCase();
  const nameLower = (product.name || '').toLowerCase();
  const brandLower = (product.brand || '').toLowerCase();
  return (
    idLower.startsWith('prod-sample') ||
    sellerIdLower.startsWith('sample-seller') ||
    idLower.includes('test') ||
    idLower.includes('diag') ||
    idLower.includes('dummy') ||
    nameLower.includes('test item') ||
    nameLower.includes('product testing') ||
    brandLower.includes('lapak test')
  );
}

/**
 * Get locally cached products for initial optimistic paint or offline fallback
 */
export function getLocalProducts(): Product[] {
  if (inMemoryProductsCache && inMemoryProductsCache.length > 0) {
    return inMemoryProductsCache;
  }
  const parsed = safeReadStorageArray<Product>(
    STORAGE_KEY,
    (p): p is Product =>
      Boolean(p && typeof p === 'object' && typeof (p as Product).id === 'string' && typeof (p as Product).name === 'string')
  );
  if (parsed.length > 0) {
    const merged = mergeWithBaseCatalog(parsed);
    inMemoryProductsCache = merged;
    return merged;
  }
  return [];
}

/**
 * Restore full catalog from IndexedDB if localStorage was empty or exceeded 5MB quota
 */
export async function hydrateLocalProductsFromIndexedDb(): Promise<Product[]> {
  hasHydratedIndexedDb = true;
  const idbCached = await readIndexedDbCache<Product[]>(IDB_PRODUCTS_KEY);
  if (!Array.isArray(idbCached) || idbCached.length === 0) {
    return getLocalProducts();
  }
  const valid = idbCached.filter(
    (p): p is Product =>
      Boolean(p && typeof p === 'object' && typeof p.id === 'string' && typeof p.name === 'string')
  );
  if (valid.length === 0) return getLocalProducts();
  const merged = mergeWithBaseCatalog(valid);
  inMemoryProductsCache = merged;
  return merged;
}

function notifyLocalProductsUpdated(products: Product[]): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PRODUCTS_LOCAL_SYNC_EVENT, { detail: products }));
  }
}

/**
 * Save products to IndexedDB (full) and localStorage (with compact fallback if >5MB)
 */
export function saveLocalProducts(products: Product[]): void {
  inMemoryProductsCache = products;
  void writeIndexedDbCache(IDB_PRODUCTS_KEY, products);
  notifyLocalProductsUpdated(products);

  if (safeWriteStorageJson(STORAGE_KEY, products)) {
    return;
  }

  // Fallback for 5MB localStorage limit: keep primary thumbnail & omit secondary gallery arrays
  const compact = products.slice(0, 60).map((p) => ({
    ...p,
    images: p.image ? [p.image] : undefined,
    sellerAvatar: undefined,
  }));
  if (!safeWriteStorageJson(STORAGE_KEY, compact)) {
    // Ultra-compact fallback without inline base64 strings
    const metaOnly = compact.slice(0, 30).map((p) => ({
      ...p,
      image: p.image?.startsWith('data:') ? '' : p.image,
      images: undefined,
    }));
    safeWriteStorageJson(STORAGE_KEY, metaOnly);
  }
}

function getUtf8ByteLength(value: unknown): number {
  const json = JSON.stringify(value);
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(json).length;
  }
  return json.length * 2;
}

function formatProductFirestoreError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  if (
    lower.includes('resource-exhausted') ||
    lower.includes('quota') ||
    lower.includes('too many requests')
  ) {
    return new Error(
      'Kuota tulis harian database penuh. Perubahan produk belum dapat tersinkron ke perangkat lain.'
    );
  }
  if (
    lower.includes('longer than') ||
    lower.includes('exceeds the maximum allowed size') ||
    lower.includes('payload') ||
    lower.includes('1048576')
  ) {
    return new Error(
      'Ukuran foto produk terlalu besar untuk disinkronkan ke server. Gunakan foto lebih kecil atau kurangi jumlah foto.'
    );
  }
  if (lower.includes('permission-denied')) {
    return new Error(
      'Data produk tidak memenuhi validasi server. Periksa judul, harga, atau ukuran foto.'
    );
  }
  if (
    lower.includes('unavailable') ||
    lower.includes('network') ||
    lower.includes('offline') ||
    lower.includes('failed to fetch')
  ) {
    return new Error(
      'Koneksi ke server terputus. Produk belum tersimpan lintas perangkat, coba lagi saat jaringan stabil.'
    );
  }
  return new Error(raw || 'Gagal menyimpan produk ke server. Silakan coba lagi.');
}

/**
 * Merge authoritative Firestore products and exclude legacy mock/testing items
 * so all devices see only real live seller listings.
 */
function mergeWithBaseCatalog(firestoreProducts: Product[]): Product[] {
  const mergedMap = new Map<string, Product>();

  firestoreProducts.forEach((fp) => {
    if (!fp || !fp.id || isTestOrDiagnosticProduct(fp)) return;
    clearProductDeleted(fp.id);
    const resolvedImage = resolveBundledAssetUrl(fp.image) || fp.image;
    const resolvedImages = fp.images ? resolveBundledAssetList(fp.images) : fp.images;
    mergedMap.set(fp.id, {
      ...fp,
      image: resolvedImage,
      images: resolvedImages,
      isActive: fp.isActive !== false,
    });
  });

  const allItems = Array.from(mergedMap.values());
  allItems.sort((a, b) => (b.createdAt || b.id).localeCompare(a.createdAt || a.id));
  return allItems;
}

function markProductsFetchedNow(): void {
  lastProductsFetchAt = Date.now();
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(PRODUCTS_TTL_STORAGE_KEY, String(lastProductsFetchAt));
    }
  } catch {}
}

/**
 * Fetch bounded catalog products from Cloud Firestore (with single-flight dedup & IndexedDB fallback).
 */
export async function refreshLiveProducts(force: boolean = false): Promise<Product[]> {
  const localNow = hasHydratedIndexedDb
    ? getLocalProducts()
    : await hydrateLocalProductsFromIndexedDb();
  const isFresh =
    !force &&
    localNow.length > 0 &&
    lastProductsFetchAt > 0 &&
    Date.now() - lastProductsFetchAt < PRODUCTS_CACHE_TTL_MS;

  if (isFresh || isFirestoreQuotaExhausted()) {
    return localNow;
  }

  if (inFlightProductsFetch) {
    return inFlightProductsFetch;
  }

  inFlightProductsFetch = (async () => {
    try {
      const productsQuery = query(collection(db, 'products'), limit(PRODUCTS_QUERY_LIMIT));
      const snapshot = await getDocs(productsQuery);
      const firestoreList: Product[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as Product;
        firestoreList.push({
          ...data,
          id: docSnap.id,
        });
      });

      const merged = mergeWithBaseCatalog(firestoreList);
      saveLocalProducts(merged);
      markProductsFetchedNow();
      notifyLocalProductsUpdated(merged);
      return merged;
    } catch (err) {
      handleFirestoreQuotaError(err);
      const idbFallback = await hydrateLocalProductsFromIndexedDb();
      if (idbFallback.length > 0) {
        notifyLocalProductsUpdated(idbFallback);
        return idbFallback;
      }
      throw err;
    } finally {
      inFlightProductsFetch = null;
    }
  })();

  return inFlightProductsFetch;
}

/**
 * Subscribe to catalog products using cache-first bounded Firestore reads + IndexedDB persistence
 * so reloads do not re-download every listing from scratch or burn daily read units.
 */
export function subscribeToLiveProducts(
  onUpdate: (products: Product[]) => void,
  onError?: (err: Error) => void
): () => void {
  let active = true;

  const initialLocal = getLocalProducts();
  if (initialLocal.length > 0) {
    onUpdate(initialLocal);
  }

  const handleLocalSync = (evt: Event) => {
    if (!active) return;
    const detail = (evt as CustomEvent<Product[]>).detail;
    if (Array.isArray(detail)) {
      onUpdate(detail);
    } else {
      onUpdate(getLocalProducts());
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(PRODUCTS_LOCAL_SYNC_EVENT, handleLocalSync);
  }

  void (async () => {
    const idbList = hasHydratedIndexedDb
      ? initialLocal
      : await hydrateLocalProductsFromIndexedDb();
    if (!active) return;
    if (idbList.length > 0) {
      onUpdate(idbList);
    }

    try {
      const freshList = await refreshLiveProducts(false);
      if (active) {
        onUpdate(freshList);
      }
    } catch (err) {
      if (!active) return;
      console.warn('Firestore products fetch fallback to local/IndexedDB:', err);
      const fallback = idbList.length > 0 ? idbList : getLocalProducts();
      onUpdate(fallback);
      if (onError) {
        onError(err instanceof Error ? err : new Error(String(err || 'Gagal memuat katalog')));
      }
    }
  })();

  return () => {
    active = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener(PRODUCTS_LOCAL_SYNC_EVENT, handleLocalSync);
    }
  };
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, value]) => value !== undefined)
  ) as Partial<T>;
}

const VALID_GENDERS = new Set(['Pria', 'Wanita', 'Unisex']);
const VALID_CONDITIONS = new Set(['Brand New', 'Like New', 'Lighty Used', 'Well Used', 'Heavly Used', 'Baru', 'Pre-loved']);
const VALID_LISTING_STATUSES = new Set(['available', 'reserved', 'sold']);

function sanitizeProductForFirestore(product: Product): Product {
  const safeGender = product.gender && VALID_GENDERS.has(product.gender) ? product.gender : undefined;
  const safeCondition =
    product.condition && VALID_CONDITIONS.has(product.condition) ? product.condition : undefined;
  const safeStatus =
    product.listingStatus && VALID_LISTING_STATUSES.has(product.listingStatus)
      ? product.listingStatus
      : undefined;

  let safeImages = Array.isArray(product.images)
    ? (resolveBundledAssetList(product.images) || [])
        .filter((img): img is string => typeof img === 'string' && img.length > 0 && img.length <= 750000)
        .slice(0, 12)
    : undefined;

  const resolvedPrimaryCandidate = resolveBundledAssetUrl(product.image);
  let safePrimaryImage =
    typeof resolvedPrimaryCandidate === 'string' && resolvedPrimaryCandidate.length <= 750000
      ? resolvedPrimaryCandidate
      : safeImages && safeImages[0]
        ? safeImages[0]
        : '';

  let safeSellerAvatar =
    typeof product.sellerAvatar === 'string' && product.sellerAvatar.length <= 295000
      ? product.sellerAvatar
      : undefined;

  const buildPayload = (): Product =>
    stripUndefined({
      id: String(product.id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128),
      slug: generateProductSlug(product.slug || product.name),
      name: String(product.name || 'Produk').trim().slice(0, 200) || 'Produk',
      brand: String(product.brand || 'AROOS').trim().slice(0, 100) || 'AROOS',
      itemBrand: product.itemBrand ? String(product.itemBrand).slice(0, 100) : undefined,
      brandCity: product.brandCity ? String(product.brandCity).slice(0, 80) : undefined,
      category: String(product.category || 'Atasan').trim().slice(0, 80) || 'Atasan',
      subCategory: product.subCategory ? String(product.subCategory).slice(0, 80) : undefined,
      gender: safeGender,
      fit: product.fit ? String(product.fit).slice(0, 80) : undefined,
      measurements:
        product.measurements && typeof product.measurements === 'object'
          ? (() => {
              const m = product.measurements;
              const clampM = (v?: number) =>
                typeof v === 'number' && Number.isFinite(v) && v >= 0
                  ? Math.min(500, Math.round(v * 10) / 10)
                  : undefined;
              const sanitizedM = stripUndefined({
                panjangBaju: clampM(m.panjangBaju),
                lebarDada: clampM(m.lebarDada),
                lebarBahu: clampM(m.lebarBahu),
                panjangCelana: clampM(m.panjangCelana),
                lebarPinggang: clampM(m.lebarPinggang),
                openLeg: clampM(m.openLeg),
              });
              return Object.keys(sanitizedM).length > 0 ? sanitizedM : undefined;
            })()
          : undefined,
      price: Math.max(0, Number(product.price) || 0),
      originalPrice:
        product.originalPrice !== undefined
          ? Math.max(0, Number(product.originalPrice) || 0)
          : undefined,
      stock: Math.max(0, Number(product.stock) || 0),
      sku: product.sku ? String(product.sku).slice(0, 80) : undefined,
      barcode: product.barcode ? String(product.barcode).slice(0, 80) : undefined,
      sizes: Array.isArray(product.sizes)
        ? product.sizes.map((s) => String(s).trim().slice(0, 40)).filter(Boolean).slice(0, 30)
        : undefined,
      colors: Array.isArray(product.colors)
        ? product.colors.map((c) => String(c).trim().slice(0, 50)).filter(Boolean).slice(0, 30)
        : undefined,
      material: product.material ? String(product.material).slice(0, 200) : undefined,
      image: safePrimaryImage,
      images: safeImages,
      imageStoragePaths: Array.isArray(product.imageStoragePaths)
        ? product.imageStoragePaths
            .filter((p): p is string => typeof p === 'string' && p.startsWith('products/') && p.length <= 300)
            .slice(0, 12)
        : undefined,
      condition: safeCondition,
      listingStatus: safeStatus,
      reservedByUserId:
        product.reservedByUserId !== undefined
          ? String(product.reservedByUserId).slice(0, 128)
          : undefined,
      reservedByUserName:
        product.reservedByUserName !== undefined
          ? String(product.reservedByUserName).slice(0, 100)
          : undefined,
      likesCount:
        product.likesCount !== undefined
          ? Math.max(0, Number(product.likesCount) || 0)
          : undefined,
      allowMeetup: product.allowMeetup !== undefined ? Boolean(product.allowMeetup) : undefined,
      meetupArea: product.meetupArea ? String(product.meetupArea).slice(0, 120) : undefined,
      shopeeLink:
        product.shopeeLink !== undefined
          ? product.shopeeLink.trim() === ''
            ? ''
            : sanitizeExternalUrl(product.shopeeLink) ?? ''
          : undefined,
      tokopediaLink:
        product.tokopediaLink !== undefined
          ? product.tokopediaLink.trim() === ''
            ? ''
            : sanitizeExternalUrl(product.tokopediaLink) ?? ''
          : undefined,
      description: product.description ? String(product.description).slice(0, 4000) : undefined,
      rating:
        product.rating !== undefined
          ? Math.min(5, Math.max(0, Number(product.rating) || 0))
          : undefined,
      reviewsCount:
        product.reviewsCount !== undefined
          ? Math.max(0, Number(product.reviewsCount) || 0)
          : undefined,
      verifiedBrand:
        product.verifiedBrand !== undefined ? Boolean(product.verifiedBrand) : undefined,
      isFeatured: product.isFeatured !== undefined ? Boolean(product.isFeatured) : undefined,
      sellerId: product.sellerId ? String(product.sellerId).slice(0, 128) : undefined,
      sellerAuthUid: product.sellerAuthUid ? String(product.sellerAuthUid).slice(0, 128) : undefined,
      sellerBrandName: product.sellerBrandName
        ? String(product.sellerBrandName).slice(0, 100)
        : undefined,
      sellerAvatar: safeSellerAvatar,
      isActive: product.isActive !== false,
      createdAt: String(product.createdAt || new Date().toISOString()).slice(0, 64),
      updatedAt: new Date().toISOString(),
    }) as Product;

  let payload = buildPayload();
  if (getUtf8ByteLength(payload) <= MAX_FIRESTORE_DOC_BYTES) {
    return payload;
  }

  // Budget 1: drop sellerAvatar if document is getting close to 1MB
  if (safeSellerAvatar) {
    safeSellerAvatar = undefined;
    payload = buildPayload();
    if (getUtf8ByteLength(payload) <= MAX_FIRESTORE_DOC_BYTES) {
      return payload;
    }
  }

  // Budget 2: trim extra gallery images while keeping primary photo
  if (safeImages && safeImages.length > 1) {
    while (safeImages.length > 1 && getUtf8ByteLength(payload) > MAX_FIRESTORE_DOC_BYTES) {
      safeImages = safeImages.slice(0, -1);
      payload = buildPayload();
    }
  }

  // Budget 3: if image + images[0] duplicate still exceeds limit, omit redundant images[0]
  if (getUtf8ByteLength(payload) > MAX_FIRESTORE_DOC_BYTES && safeImages && safeImages.length === 1) {
    if (safeImages[0] === safePrimaryImage) {
      safeImages = undefined;
      payload = buildPayload();
    }
  }

  if (getUtf8ByteLength(payload) > MAX_FIRESTORE_DOC_BYTES) {
    throw new Error(
      'Ukuran total foto terlalu besar (>1MB batas server). Silakan unggah foto beresolusi lebih kecil.'
    );
  }

  return payload;
}

async function prepareCatalogAndHdGallery(
  productId: string,
  primaryImageCandidate?: string,
  imagesCandidate?: string[]
): Promise<{
  catalogImage: string;
  catalogImages: string[] | undefined;
  hdImages: string[] | null;
}> {
  const combinedRaw = [
    ...(primaryImageCandidate ? [primaryImageCandidate] : []),
    ...(Array.isArray(imagesCandidate) ? imagesCandidate : []),
  ];
  const resolvedRaw = (resolveBundledAssetList(combinedRaw) || []).filter(
    (img): img is string => typeof img === 'string' && img.length > 0
  );
  const uniqueRaw = Array.from(new Set(resolvedRaw)).slice(0, 12);
  if (uniqueRaw.length === 0) {
    return {
      catalogImage: '',
      catalogImages: undefined,
      hdImages: null,
    };
  }

  const hasDataUrls = uniqueRaw.some((img) => img.startsWith('data:image/'));
  if (!hasDataUrls) {
    hdGalleryMemoryCache.delete(productId);
    return {
      catalogImage: uniqueRaw[0],
      catalogImages: uniqueRaw,
      hdImages: null,
    };
  }

  const fittedHdImages = await fitHdGalleryImagesToBudget(uniqueRaw, 760_000);
  const validHdImages = fittedHdImages.filter(
    (img): img is string => typeof img === 'string' && img.length > 0 && img.length <= 750_000
  );
  const hdImages = validHdImages.length > 0 ? validHdImages : [uniqueRaw[0]];

  // Keep ALL uploaded photos (up to 12) crisp inside the catalog document budget
  // (image field duplicates images[0], so reserve space for images[0] within 740KB).
  let catalogImages = await fitHdGalleryImagesToBudget(
    hdImages,
    CATALOG_GALLERY_BUDGET_BYTES,
    [
      [800, 0.82],
      [680, 0.76],
      [560, 0.68],
      [460, 0.6],
      [380, 0.54],
    ]
  );
  const totalWithPrimary =
    catalogImages.reduce((sum, img) => sum + (img?.length || 0), 0) +
    (catalogImages[0]?.length || 0);
  if (totalWithPrimary > 740_000) {
    catalogImages = await fitHdGalleryImagesToBudget(catalogImages, 420_000, [
      [640, 0.72],
      [520, 0.64],
      [420, 0.56],
      [340, 0.48],
    ]);
  }

  return {
    catalogImage: catalogImages[0] || hdImages[0] || '',
    catalogImages: catalogImages.length > 0 ? catalogImages : undefined,
    hdImages,
  };
}

async function saveProductHdGalleryDoc(
  productId: string,
  hdImages: string[],
  meta: { sellerId?: string; sellerAuthUid?: string }
): Promise<void> {
  if (!productId || hdImages.length === 0) return;

  let safeHdImages = hdImages
    .filter((img): img is string => typeof img === 'string' && img.length > 0 && img.length <= 750_000)
    .slice(0, 12);
  if (safeHdImages.length === 0) return;

  const buildGalleryDoc = (imgs: string[]): ProductHdGalleryDoc =>
    stripUndefined({
      productId: String(productId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128),
      images: imgs,
      sellerId: meta.sellerId ? String(meta.sellerId).slice(0, 128) : undefined,
      sellerAuthUid: meta.sellerAuthUid ? String(meta.sellerAuthUid).slice(0, 128) : undefined,
      updatedAt: new Date().toISOString(),
    }) as ProductHdGalleryDoc;

  let docPayload = buildGalleryDoc(safeHdImages);
  while (safeHdImages.length > 1 && getUtf8ByteLength(docPayload) > MAX_HD_GALLERY_DOC_BYTES) {
    safeHdImages = safeHdImages.slice(0, -1);
    docPayload = buildGalleryDoc(safeHdImages);
  }

  hdGalleryMemoryCache.set(productId, safeHdImages);

  if (isFirestoreQuotaExhausted() || getUtf8ByteLength(docPayload) > MAX_HD_GALLERY_DOC_BYTES) {
    return;
  }

  try {
    const galleryRef = doc(db, HD_GALLERY_COLLECTION, productId);
    await safeFirestoreWrite(async () => {
      await firestoreSetDoc(galleryRef, docPayload, { merge: true });
    });
  } catch (err) {
    handleFirestoreWriteError(err);
    console.warn('Gagal menyimpan galeri HD produk ke Firestore:', err);
  }
}

/**
 * Save new or edited seller product to Cloud Firestore first; throws on failure.
 */
export async function saveProductToFirestore(product: Product): Promise<Product> {
  clearProductDeleted(product.id);

  let authUid = product.sellerAuthUid;
  if (!isFirestoreQuotaExhausted() && !authUid) {
    try {
      const { waitForFirebaseAuthUser } = await import('../lib/firebaseAuth');
      const authUser = await waitForFirebaseAuthUser();
      if (authUser && !authUser.isAnonymous) {
        authUid = authUser.uid;
      }
    } catch {
      // Allow Email/Password Starter-Tier sellers without Firebase Auth session
    }
  }

  const splitMedia = await prepareCatalogAndHdGallery(
    product.id,
    product.image,
    product.images
  );

  const payload = sanitizeProductForFirestore({
    ...product,
    image: splitMedia.catalogImage || product.image,
    images: splitMedia.catalogImages,
    ...(authUid ? { sellerAuthUid: authUid } : {}),
  });

  if (!isFirestoreQuotaExhausted()) {
    try {
      const docRef = doc(db, 'products', payload.id);
      await safeFirestoreWrite(async () => {
        await firestoreSetDoc(docRef, payload, { merge: true });
      });
    } catch (err) {
      throw formatProductFirestoreError(err);
    }
  }

  if (splitMedia.hdImages && splitMedia.hdImages.length > 0) {
    await saveProductHdGalleryDoc(payload.id, splitMedia.hdImages, {
      sellerId: payload.sellerId,
      sellerAuthUid: payload.sellerAuthUid,
    });
  }

  const current = getLocalProducts();
  const exists = current.some((p) => p.id === payload.id);
  const updated = exists
    ? current.map((p) => (p.id === payload.id ? payload : p))
    : [payload, ...current];
  saveLocalProducts(updated);
  return payload;
}

/**
 * Toggle active/inactive status for a product.
 */
export async function toggleProductActiveStatus(
  productId: string,
  newActiveState: boolean
): Promise<boolean> {
  const nowIso = new Date().toISOString();
  if (!isFirestoreQuotaExhausted()) {
    try {
      const docRef = doc(db, 'products', productId);
      await safeFirestoreWrite(async () => {
        await firestoreUpdateDoc(docRef, {
          isActive: newActiveState,
          updatedAt: nowIso,
        });
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const fallbackItem =
        INITIAL_PRODUCTS.find((p) => p.id === productId) ||
        getLocalProducts().find((p) => p.id === productId);
      if (fallbackItem && (msg.includes('not-found') || msg.includes('no document to update'))) {
        await saveProductToFirestore({
          ...fallbackItem,
          isActive: newActiveState,
        });
      } else {
        throw formatProductFirestoreError(err);
      }
    }
  }

  const current = getLocalProducts();
  const updated = current.map((p) =>
    p.id === productId ? { ...p, isActive: newActiveState, updatedAt: nowIso } : p
  );
  saveLocalProducts(updated);

  return newActiveState;
}

/**
 * Update stock count in Firestore
 */
export async function updateProductStockInFirestore(
  productId: string,
  newStock: number
): Promise<void> {
  const safeStock = Math.max(0, Number(newStock) || 0);
  const nowIso = new Date().toISOString();
  if (!isFirestoreQuotaExhausted()) {
    try {
      const docRef = doc(db, 'products', productId);
      await safeFirestoreWrite(async () => {
        await firestoreUpdateDoc(docRef, {
          stock: safeStock,
          updatedAt: nowIso,
        });
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const fallbackItem =
        INITIAL_PRODUCTS.find((p) => p.id === productId) ||
        getLocalProducts().find((p) => p.id === productId);
      if (fallbackItem && (msg.includes('not-found') || msg.includes('no document to update'))) {
        await saveProductToFirestore({
          ...fallbackItem,
          stock: safeStock,
        });
      } else {
        throw formatProductFirestoreError(err);
      }
    }
  }

  const current = getLocalProducts();
  const updated = current.map((p) => (p.id === productId ? { ...p, stock: safeStock } : p));
  saveLocalProducts(updated);
}

/**
 * Update product listing fields (price, stock, listingStatus, images, etc.)
 */
export async function updateProductListingInFirestore(
  productId: string,
  updates: Partial<Product>
): Promise<void> {
  let authUid = updates.sellerAuthUid;
  if (!isFirestoreQuotaExhausted() && !authUid) {
    try {
      const { waitForFirebaseAuthUser } = await import('../lib/firebaseAuth');
      const authUser = await waitForFirebaseAuthUser();
      if (authUser && !authUser.isAnonymous) {
        authUid = authUser.uid;
      }
    } catch {
      // Proceed to Firestore call
    }
  }

  const existing =
    getLocalProducts().find((p) => p.id === productId) ||
    INITIAL_PRODUCTS.find((p) => p.id === productId);

  const hasImageUpdate = updates.image !== undefined || updates.images !== undefined;

  if (existing) {
    let imagePatch: Partial<Product> = {};
    let pendingHdImages: string[] | null = null;

    if (hasImageUpdate) {
      const splitMedia = await prepareCatalogAndHdGallery(
        productId,
        updates.image ?? existing.image,
        updates.images ?? existing.images
      );
      imagePatch = {
        image: splitMedia.catalogImage || updates.image || existing.image,
        images: splitMedia.catalogImages,
      };
      pendingHdImages = splitMedia.hdImages;
    }

    const mergedProduct = sanitizeProductForFirestore({
      ...existing,
      ...updates,
      ...imagePatch,
      ...(existing.sellerAuthUid
        ? {}
        : authUid
          ? { sellerAuthUid: authUid }
          : {}),
      id: productId,
    });
    if (!isFirestoreQuotaExhausted()) {
      try {
        const docRef = doc(db, 'products', productId);
        await safeFirestoreWrite(async () => {
          await firestoreSetDoc(docRef, mergedProduct, { merge: true });
        });
      } catch (err) {
        throw formatProductFirestoreError(err);
      }
    }

    if (pendingHdImages && pendingHdImages.length > 0) {
      await saveProductHdGalleryDoc(productId, pendingHdImages, {
        sellerId: mergedProduct.sellerId,
        sellerAuthUid: mergedProduct.sellerAuthUid,
      });
    }

    const current = getLocalProducts();
    const updated = current.map((p) => (p.id === productId ? mergedProduct : p));
    saveLocalProducts(updated);
    return;
  }

  let pendingHdImages: string[] | null = null;
  let splitUpdates = { ...updates };
  if (hasImageUpdate) {
    const splitMedia = await prepareCatalogAndHdGallery(
      productId,
      updates.image,
      updates.images
    );
    splitUpdates = {
      ...splitUpdates,
      image: splitMedia.catalogImage || updates.image,
      images: splitMedia.catalogImages,
    };
    pendingHdImages = splitMedia.hdImages;
  }

  const payload = stripUndefined({
    ...splitUpdates,
    updatedAt: new Date().toISOString(),
  });

  if (!isFirestoreQuotaExhausted()) {
    try {
      const docRef = doc(db, 'products', productId);
      await safeFirestoreWrite(async () => {
        await firestoreUpdateDoc(docRef, payload);
      });
    } catch (err) {
      throw formatProductFirestoreError(err);
    }
  }

  if (pendingHdImages && pendingHdImages.length > 0) {
    await saveProductHdGalleryDoc(productId, pendingHdImages, {
      sellerId: updates.sellerId,
      sellerAuthUid: authUid,
    });
  }

  const current = getLocalProducts();
  const updated = current.map((p) => (p.id === productId ? { ...p, ...payload } : p));
  saveLocalProducts(updated);
}

/**
 * Delete a product from Firestore (and mark base catalog items deleted in Firestore so all devices match)
 */
export async function deleteProductFromFirestore(productId: string): Promise<void> {
  const baseProd = INITIAL_PRODUCTS.find((bp) => bp.id === productId);
  const localProd = getLocalProducts().find((p) => p.id === productId);
  let storagePaths = localProd?.imageStoragePaths ? [...localProd.imageStoragePaths] : [];

  hdGalleryMemoryCache.delete(productId);

  if (!isFirestoreQuotaExhausted()) {
    try {
      const docRef = doc(db, 'products', productId);
      if (storagePaths.length === 0) {
        try {
          const snap = await getDoc(docRef);
          const remotePaths = (snap.data() as Partial<Product> | undefined)?.imageStoragePaths;
          if (Array.isArray(remotePaths)) {
            storagePaths = remotePaths;
          }
        } catch {
          // proceed with delete even if metadata read fails
        }
      }

      if (baseProd) {
        await safeFirestoreWrite(async () => {
          await firestoreSetDoc(
            docRef,
            sanitizeProductForFirestore({
              ...baseProd,
              isActive: false,
              listingStatus: 'sold',
              stock: 0,
              sku: DELETED_BASE_SKU,
            }),
            { merge: true }
          );
        });
      } else {
        await safeFirestoreWrite(async () => {
          await firestoreDeleteDoc(docRef);
        });
      }

      try {
        await safeFirestoreWrite(async () => {
          await firestoreDeleteDoc(doc(db, HD_GALLERY_COLLECTION, productId));
        });
      } catch {
        // Ignore if no separate HD gallery document exists
      }
    } catch (err) {
      throw formatProductFirestoreError(err);
    }
  }

  if (storagePaths.length > 0) {
    void import('../lib/firebaseStorage')
      .then(({ deleteProductStorageObjects }) => deleteProductStorageObjects(storagePaths))
      .catch(() => {});
  }

  markProductDeleted(productId);
  const current = getLocalProducts();
  const updated = current.filter((p) => p.id !== productId);
  saveLocalProducts(updated);
}

/**
 * Atomically increment or decrement likesCount using Firestore transaction
 */
export async function toggleProductLikesTransaction(
  productId: string,
  delta: 1 | -1,
  fallbackCount?: number
): Promise<number> {
  const localItem = getLocalProducts().find((p) => p.id === productId);
  const optimistic = Math.max(0, (fallbackCount ?? localItem?.likesCount ?? 0) + delta);

  if (isFirestoreQuotaExhausted()) {
    const updatedLocal = getLocalProducts().map((p) =>
      p.id === productId ? { ...p, likesCount: optimistic } : p
    );
    saveLocalProducts(updatedLocal);
    return optimistic;
  }

  try {
    const docRef = doc(db, 'products', productId);
    const nextLikes = await safeFirestoreWrite(() =>
      runTransaction(
        db,
        async (tx) => {
          const snap = await tx.get(docRef);
          if (!snap.exists()) {
            if (localItem) {
              tx.set(docRef, sanitizeProductForFirestore({ ...localItem, likesCount: optimistic }));
            }
            return optimistic;
          }
          const data = snap.data() as Product;
          const currentLikes = Math.max(0, Number(data.likesCount) || 0);
          const computed = Math.max(0, currentLikes + delta);
          tx.update(docRef, {
            likesCount: computed,
            updatedAt: new Date().toISOString(),
          });
          return computed;
        },
        FIRESTORE_TX_TWO_ATTEMPTS
      )
    );
    const resolvedLikes = nextLikes ?? optimistic;

    const updatedLocal = getLocalProducts().map((p) =>
      p.id === productId ? { ...p, likesCount: resolvedLikes } : p
    );
    saveLocalProducts(updatedLocal);
    return resolvedLikes;
  } catch (err) {
    handleFirestoreWriteError(err);
    console.warn('Atomic likes transaction fallback:', err);
    const updatedLocal = getLocalProducts().map((p) =>
      p.id === productId ? { ...p, likesCount: optimistic } : p
    );
    saveLocalProducts(updatedLocal);
    return optimistic;
  }
}

export async function updateProductRatingStatsInFirestore(
  productId: string,
  rating: number,
  reviewsCount: number
): Promise<void> {
  if (!productId) return;
  const safeRating = Math.min(5, Math.max(0, Math.round(rating * 10) / 10));
  const safeCount = Math.max(0, Math.round(reviewsCount));
  const nowIso = new Date().toISOString();

  const updatedLocal = getLocalProducts().map((p) =>
    p.id === productId ? { ...p, rating: safeRating, reviewsCount: safeCount } : p
  );
  saveLocalProducts(updatedLocal);

  if (isFirestoreQuotaExhausted()) return;

  try {
    await safeFirestoreWrite(async () => {
      await firestoreUpdateDoc(doc(db, 'products', productId), {
        rating: safeRating,
        reviewsCount: safeCount,
        updatedAt: nowIso,
      });
    });
  } catch (err) {
    handleFirestoreWriteError(err);
    console.warn('Gagal menyinkronkan rating produk ke Firestore:', err);
  }
}

export async function syncSellerProfileToProductsInFirestore(
  sellerId: string,
  updates: { brandName?: string; brandCity?: string; avatarUrl?: string }
): Promise<void> {
  if (!sellerId) return;
  const cleanBrand = updates.brandName?.trim().slice(0, 100);
  const cleanCity = updates.brandCity?.trim().slice(0, 80);
  const rawAvatar = updates.avatarUrl?.trim();
  const cleanAvatar =
    rawAvatar === undefined
      ? undefined
      : rawAvatar === ''
        ? ''
        : rawAvatar.length <= 295000
          ? rawAvatar
          : undefined;
  const nowIso = new Date().toISOString();

  const localUpdated = getLocalProducts().map((p) => {
    if (p.sellerId !== sellerId) return p;
    return {
      ...p,
      ...(cleanBrand ? { brand: cleanBrand, sellerBrandName: cleanBrand } : {}),
      ...(cleanCity ? { brandCity: cleanCity } : {}),
      ...(cleanAvatar !== undefined ? { sellerAvatar: cleanAvatar || undefined } : {}),
    };
  });
  saveLocalProducts(localUpdated);

  if (isFirestoreQuotaExhausted()) return;

  try {
    const snap = await getDocs(
      query(collection(db, 'products'), where('sellerId', '==', sellerId))
    );
    const payload: Record<string, unknown> = { updatedAt: nowIso };
    if (cleanBrand) {
      payload.brand = cleanBrand;
      payload.sellerBrandName = cleanBrand;
    }
    if (cleanCity) {
      payload.brandCity = cleanCity;
    }
    if (cleanAvatar !== undefined) {
      payload.sellerAvatar = cleanAvatar;
    }

    for (const d of snap.docs) {
      if (isFirestoreQuotaExhausted()) break;
      try {
        await firestoreUpdateDoc(doc(db, 'products', d.id), payload);
      } catch (err) {
        if (handleFirestoreWriteError(err)) break;
      }
    }
  } catch (err) {
    handleFirestoreWriteError(err);
    console.warn('Gagal menyinkronkan profil penjual ke listing produk:', err);
  }
}

