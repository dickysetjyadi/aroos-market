/**
 * Generates a clean URL-friendly slug from product name or text.
 */
export function generateProductSlug(name?: string | null): string {
  if (!name || typeof name !== 'string') return 'produk';
  const slug = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  return slug || 'produk';
}

interface SlugProductCandidate {
  id: string;
  name?: string | null;
  slug?: string | null;
}

function getShortProductSuffix(id: string): string {
  const clean = id.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return clean.slice(-4) || 'item';
}

export function buildProductPath(
  product: SlugProductCandidate,
  allProducts?: SlugProductCandidate[]
): string {
  const baseSlug = generateProductSlug(product.slug || product.name);
  const hasSlugCollision =
    Array.isArray(allProducts) &&
    allProducts.some(
      (p) => p.id !== product.id && generateProductSlug(p.slug || p.name) === baseSlug
    );
  if (hasSlugCollision) {
    return `/p/${baseSlug}-${getShortProductSuffix(product.id)}`;
  }
  return `/p/${baseSlug}`;
}

export function extractProductSlugFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/p\/([^/?#]+)\/?$/i);
  if (!match || !match[1]) return null;
  try {
    return decodeURIComponent(match[1]).trim().toLowerCase() || null;
  } catch {
    return match[1].trim().toLowerCase() || null;
  }
}

export function findProductByPathSlug<T extends SlugProductCandidate>(
  pathSlug: string,
  products: T[]
): T | undefined {
  const normalized = pathSlug.trim().toLowerCase();
  if (!normalized) return undefined;

  const byId = products.find((p) => p.id.toLowerCase() === normalized);
  if (byId) return byId;

  const byUniquePath = products.find(
    (p) => buildProductPath(p, products).toLowerCase() === `/p/${normalized}`
  );
  if (byUniquePath) return byUniquePath;

  const byBaseSlug = products.find(
    (p) => generateProductSlug(p.slug || p.name) === normalized
  );
  if (byBaseSlug) return byBaseSlug;

  return products.find((p) => {
    const base = generateProductSlug(p.slug || p.name);
    const suffix = getShortProductSuffix(p.id);
    return normalized === `${base}-${suffix}`;
  });
}
