import { app } from './firebase';
import {
  compressImageToWebPBlob,
  compressImageToWebPDataUrl,
} from '../utils/imageCompression';

export interface UploadedProductImageResult {
  downloadUrl: string;
  storagePath?: string;
  authUid?: string;
}

const USE_FIREBASE_STORAGE = import.meta.env.VITE_USE_FIREBASE_STORAGE === 'true';

function sanitizeStorageFileName(rawName: string): string {
  const withoutExt = rawName.replace(/\.[^/.]+$/, '');
  const clean = withoutExt
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return clean || 'product';
}

/**
 * Optimizes a product photo as WebP.
 * - On Firebase Starter Tier (default), compresses directly into an ultra-lightweight WebP data URL
 *   stored in Firestore so sellers can upload photos for $0 without a Blaze Storage plan.
 * - When VITE_USE_FIREBASE_STORAGE=true (Blaze plan), uploads WebP blobs to Firebase Storage
 *   and gracefully falls back to compact WebP if Storage is unavailable.
 */
export async function uploadProductImageWebP(
  file: File,
  options?: {
    maxWidth?: number;
    quality?: number;
  }
): Promise<UploadedProductImageResult> {
  if (!USE_FIREBASE_STORAGE) {
    const webpDataUrl = await compressImageToWebPDataUrl(file, {
      maxWidth: options?.maxWidth ?? 1080,
      quality: options?.quality ?? 0.86,
      maxDataUrlLength: 580_000,
    });
    return {
      downloadUrl: webpDataUrl,
    };
  }

  try {
    const [{ ensureFirebaseStorageAuthSession }, { getDownloadURL, getStorage, ref, uploadBytes }] =
      await Promise.all([import('./firebaseAuth'), import('firebase/storage')]);

    const authUser = await ensureFirebaseStorageAuthSession();
    const { blob } = await compressImageToWebPBlob(file, {
      maxWidth: options?.maxWidth ?? 1080,
      quality: options?.quality ?? 0.86,
      maxBytes: 1_900_000,
    });

    const safeBase = sanitizeStorageFileName(file.name || 'photo');
    const randomSuffix = Math.random().toString(36).slice(2, 7);
    const ext = blob.type === 'image/jpeg' ? 'jpg' : 'webp';
    const storagePath = `products/${authUser.uid}/${Date.now()}_${randomSuffix}_${safeBase}.${ext}`;

    const storage = getStorage(app);
    const storageRef = ref(storage, storagePath);

    await uploadBytes(storageRef, blob, {
      contentType: blob.type || 'image/webp',
      cacheControl: 'public,max-age=31536000,immutable',
    });

    const downloadUrl = await getDownloadURL(storageRef);
    return {
      downloadUrl,
      storagePath,
      authUid: authUser.uid,
    };
  } catch (err) {
    console.warn('Firebase Storage unavailable; falling back to HD WebP payload:', err);
    const webpDataUrl = await compressImageToWebPDataUrl(file, {
      maxWidth: options?.maxWidth ?? 1080,
      quality: options?.quality ?? 0.86,
      maxDataUrlLength: 580_000,
    });
    return {
      downloadUrl: webpDataUrl,
    };
  }
}

export async function deleteProductStorageObjects(storagePaths?: string[]): Promise<void> {
  if (!USE_FIREBASE_STORAGE || !Array.isArray(storagePaths) || storagePaths.length === 0) {
    return;
  }

  try {
    const [{ ensureFirebaseStorageAuthSession }, { deleteObject, getStorage, ref }] =
      await Promise.all([import('./firebaseAuth'), import('firebase/storage')]);

    await ensureFirebaseStorageAuthSession();
    const storage = getStorage(app);
    await Promise.all(
      storagePaths
        .filter((p): p is string => typeof p === 'string' && p.startsWith('products/'))
        .map(async (path) => {
          try {
            await deleteObject(ref(storage, path));
          } catch (err: unknown) {
            const code = (err as { code?: string })?.code || '';
            if (code !== 'storage/object-not-found') {
              console.warn('Gagal menghapus file lama dari Firebase Storage:', path, err);
            }
          }
        })
    );
  } catch {
    // Ignore cleanup errors when Storage is disabled on Starter Tier
  }
}
