export interface ImageCompressionOptions {
  maxDimension?: number;
  quality?: number;
  maxDataUrlLength?: number;
}

function drawToCanvas(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxDimension: number,
  quality: number
): string {
  const safeW = Math.max(1, srcWidth);
  const safeH = Math.max(1, srcHeight);
  const ratio = Math.min(1, maxDimension / Math.max(safeW, safeH));
  const targetWidth = Math.max(1, Math.round(safeW * ratio));
  const targetHeight = Math.max(1, Math.round(safeH * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser gagal memproses gambar.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(source, 0, 0, targetWidth, targetHeight);
  return canvas.toDataURL('image/jpeg', quality);
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img);
      } else {
        reject(new Error('Dimensi gambar tidak valid.'));
      }
    };
    img.onerror = () => reject(new Error('Format gambar tidak didukung browser ini.'));
    img.src = src;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result) {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca file gambar.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });
}

async function decodeImageFile(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await loadImageElement(objectUrl);
      return {
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      };
    } catch {
      URL.revokeObjectURL(objectUrl);
    }
  }

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          try {
            bitmap.close();
          } catch {}
        },
      };
    } catch {
      // fallback to FileReader
    }
  }

  const dataUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(dataUrl);
  return {
    source: img,
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    cleanup: () => {},
  };
}

/**
 * Compresses camera / gallery photos (including high-res iPhone camera captures)
 * into a lightweight JPEG data URL safely under Firestore document byte limits.
 */
export async function compressImageForUpload(
  file: File,
  options?: ImageCompressionOptions
): Promise<string> {
  const initialDim = options?.maxDimension ?? 900;
  const initialQuality = options?.quality ?? 0.78;
  const maxDataUrlLength = options?.maxDataUrlLength ?? 480_000;

  const decoded = await decodeImageFile(file);
  try {
    const passes: Array<[number, number]> = [
      [initialDim, initialQuality],
      [Math.min(initialDim, 740), Math.min(initialQuality, 0.68)],
      [Math.min(initialDim, 580), Math.min(initialQuality, 0.56)],
      [Math.min(initialDim, 440), Math.min(initialQuality, 0.46)],
      [320, 0.38],
    ];

    let result = '';
    for (const [dim, q] of passes) {
      result = drawToCanvas(decoded.source, decoded.width, decoded.height, dim, q);
      if (result.length <= maxDataUrlLength) {
        return result;
      }
    }

    if (result) {
      return result;
    }

    throw new Error('Gagal memproses gambar. Coba pilih foto lain.');
  } finally {
    decoded.cleanup();
  }
}

export interface WebPCompressionOptions {
  maxWidth?: number;
  quality?: number;
  maxBytes?: number;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Resizes and converts a user-selected image to WebP (max 800px width, quality 0.8)
 * as a lightweight binary Blob suitable for Firebase Storage (< 2 MB).
 */
export async function compressImageToWebPBlob(
  file: File,
  options?: WebPCompressionOptions
): Promise<{ blob: Blob; width: number; height: number }> {
  const maxWidth = options?.maxWidth ?? 800;
  const initialQuality = options?.quality ?? 0.8;
  const maxBytes = options?.maxBytes ?? 1_900_000;

  const decoded = await decodeImageFile(file);
  try {
    const passes: Array<[number, number]> = [
      [maxWidth, initialQuality],
      [Math.min(maxWidth, 720), Math.min(initialQuality, 0.72)],
      [Math.min(maxWidth, 640), Math.min(initialQuality, 0.62)],
    ];

    for (const [targetMaxW, q] of passes) {
      const safeW = Math.max(1, decoded.width);
      const safeH = Math.max(1, decoded.height);
      const scale = Math.min(1, targetMaxW / safeW);
      const targetWidth = Math.max(1, Math.round(safeW * scale));
      const targetHeight = Math.max(1, Math.round(safeH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Browser gagal memproses gambar.');
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(decoded.source, 0, 0, targetWidth, targetHeight);

      let blob = await canvasToBlob(canvas, 'image/webp', q);
      if (!blob || blob.size === 0 || blob.type !== 'image/webp') {
        blob = await canvasToBlob(canvas, 'image/jpeg', q);
      }
      if (blob && blob.size <= maxBytes) {
        return { blob, width: targetWidth, height: targetHeight };
      }
    }

    throw new Error(
      'Ukuran foto melebihi batas 2MB setelah kompresi WebP. Pilih foto lain yang lebih ringan.'
    );
  } finally {
    decoded.cleanup();
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result) {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal mengonversi gambar WebP.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal mengonversi gambar WebP.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Compresses an image into a WebP data URL (or crisp JPEG fallback on Safari/iOS)
 * for Starter-Tier Firestore storage without requiring Firebase Blaze Storage.
 */
export async function compressImageToWebPDataUrl(
  file: File,
  options?: {
    maxWidth?: number;
    quality?: number;
    maxDataUrlLength?: number;
  }
): Promise<string> {
  const maxWidth = options?.maxWidth ?? 1080;
  const initialQuality = options?.quality ?? 0.86;
  const maxDataUrlLength = options?.maxDataUrlLength ?? 580_000;

  const decoded = await decodeImageFile(file);
  try {
    const passes: Array<[number, number]> = [
      [maxWidth, initialQuality],
      [Math.min(maxWidth, 920), Math.min(initialQuality, 0.8)],
      [Math.min(maxWidth, 760), Math.min(initialQuality, 0.72)],
      [Math.min(maxWidth, 600), Math.min(initialQuality, 0.62)],
      [480, 0.52],
      [360, 0.42],
      [280, 0.35],
    ];

    let lastValidDataUrl = '';

    for (const [targetMaxW, q] of passes) {
      const safeW = Math.max(1, decoded.width);
      const safeH = Math.max(1, decoded.height);
      const scale = Math.min(1, targetMaxW / safeW);
      const targetWidth = Math.max(1, Math.round(safeW * scale));
      const targetHeight = Math.max(1, Math.round(safeH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        continue;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(decoded.source, 0, 0, targetWidth, targetHeight);

      let blob = await canvasToBlob(canvas, 'image/webp', q);
      if (!blob || blob.size === 0 || blob.type !== 'image/webp') {
        blob = await canvasToBlob(canvas, 'image/jpeg', q);
      }
      if (!blob) continue;

      const dataUrl = await blobToDataUrl(blob);
      lastValidDataUrl = dataUrl;
      if (dataUrl.length <= maxDataUrlLength) {
        return dataUrl;
      }
    }

    if (lastValidDataUrl) {
      return lastValidDataUrl;
    }

    throw new Error('Gagal memproses gambar. Coba pilih foto lain.');
  } finally {
    decoded.cleanup();
  }
}

/**
 * Recompresses a Data URL image into crisp WebP (or JPEG fallback) with a maximum width & quality.
 * Non-data URLs (https://, /assets/...) are returned unchanged.
 */
export async function recompressImageDataUrlToWebP(
  rawUrl: string,
  maxWidth = 800,
  quality = 0.82
): Promise<string> {
  if (!rawUrl || !rawUrl.startsWith('data:image/')) {
    return rawUrl;
  }

  try {
    const img = await loadImageElement(rawUrl);
    const safeW = Math.max(1, img.naturalWidth || img.width);
    const safeH = Math.max(1, img.naturalHeight || img.height);
    const scale = Math.min(1, maxWidth / safeW);
    const targetWidth = Math.max(1, Math.round(safeW * scale));
    const targetHeight = Math.max(1, Math.round(safeH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return rawUrl;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    let blob = await canvasToBlob(canvas, 'image/webp', quality);
    if (!blob || blob.size === 0 || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', quality);
    }
    if (!blob) return rawUrl;
    const result = await blobToDataUrl(blob);
    return result.length < rawUrl.length || safeW > maxWidth ? result : rawUrl;
  } catch {
    return rawUrl;
  }
}

/**
 * Fits an array of data URLs within a byte ceiling while preserving maximum resolution.
 */
export async function fitHdGalleryImagesToBudget(
  images: string[],
  maxTotalBytes = 760_000,
  customPasses?: Array<[number, number]>
): Promise<string[]> {
  const estimateTotal = (arr: string[]) =>
    arr.reduce((sum, img) => sum + (img?.length || 0), 0);

  let current = [...images];
  if (estimateTotal(current) <= maxTotalBytes) {
    return current;
  }

  const passes: Array<[number, number]> = customPasses || [
    [960, 0.82],
    [840, 0.76],
    [720, 0.70],
    [600, 0.62],
    [520, 0.56],
  ];

  for (const [dim, q] of passes) {
    if (estimateTotal(current) <= maxTotalBytes) break;
    current = await Promise.all(
      current.map((img) =>
        img.startsWith('data:image/')
          ? recompressImageDataUrlToWebP(img, dim, q)
          : Promise.resolve(img)
      )
    );
  }

  return current;
}

