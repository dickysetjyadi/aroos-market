const MAX_MARKETPLACE_URL_LENGTH = 500;

const SHOPEE_DOMAINS = ['shopee.co.id', 'shp.ee', 'shopee.com'];
const TOKOPEDIA_DOMAINS = ['tokopedia.com', 'tokopedia.link'];

function matchesAllowedDomain(hostname: string, domains: string[]): boolean {
  const host = hostname.toLowerCase();
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * Safely parses and normalizes an external URL.
 * Strictly permits only http: and https: protocols to block javascript:, data:, etc.
 */
export function sanitizeExternalUrl(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_MARKETPLACE_URL_LENGTH) return null;

  // Reject whitespace/control chars inside URL
  if (/[\s\u0000-\u001F\u007F]/.test(trimmed)) return null;

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  const candidate = hasScheme
    ? trimmed
    : trimmed.startsWith('//')
      ? `https:${trimmed}`
      : `https://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return null;
    }
    const normalized = parsed.toString();
    if (normalized.length > MAX_MARKETPLACE_URL_LENGTH) {
      return null;
    }
    return normalized;
  } catch {
    return null;
  }
}

export function validateMarketplaceUrl(
  raw: string,
  platform: 'shopee' | 'tokopedia'
): { valid: boolean; normalized: string; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true, normalized: '' };
  }

  const normalized = sanitizeExternalUrl(trimmed);
  if (!normalized) {
    return {
      valid: false,
      normalized: '',
      error:
        platform === 'shopee'
          ? 'Link Shopee tidak valid. Contoh: https://shopee.co.id/...'
          : 'Link Tokopedia tidak valid. Contoh: https://www.tokopedia.com/...',
    };
  }

  try {
    const parsed = new URL(normalized);
    const allowedDomains = platform === 'shopee' ? SHOPEE_DOMAINS : TOKOPEDIA_DOMAINS;
    if (!matchesAllowedDomain(parsed.hostname, allowedDomains)) {
      return {
        valid: false,
        normalized: '',
        error:
          platform === 'shopee'
            ? 'Gunakan link domain Shopee (shopee.co.id atau shp.ee).'
            : 'Gunakan link domain Tokopedia (tokopedia.com atau tokopedia.link).',
      };
    }
    return { valid: true, normalized };
  } catch {
    return {
      valid: false,
      normalized: '',
      error: 'Format link tidak valid.',
    };
  }
}
