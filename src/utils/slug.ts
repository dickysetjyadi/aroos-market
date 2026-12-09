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
