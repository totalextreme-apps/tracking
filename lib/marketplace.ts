export type TrustedMarketplacePlatform = 'ebay' | 'mercari' | 'vinted' | 'whatnot';

export type ListingMediaType = 'movie' | 'tv' | 'lot';

export type ListingStatus = 'active' | 'sold';

export interface MarketplaceListing {
  id: string;
  user_id: string;
  title: string;
  media_type: ListingMediaType;
  tmdb_id: number | null;
  poster_path: string | null;
  backdrop_path: string | null;
  release_year: string | null;
  genres: string[] | null;
  lot_titles?: string[] | null;
  format: string;
  edition: string | null;
  condition: string | null;
  description: string | null;
  image_urls: string[] | null;
  for_sale: boolean;
  for_trade: boolean;
  price: number | null;
  looking_for?: string[] | null;
  external_url: string | null;
  platform: TrustedMarketplacePlatform | null;
  status: ListingStatus;
  created_at: string;
  updated_at: string;
  profiles?: {
    id: string;
    username: string | null;
    avatar_url: string | null;
  } | null;
}

export const LISTING_FORMATS = ['VHS', 'DVD', 'BluRay', '4K', 'LaserDisc', 'Mixed', 'Other'] as const;

export const LISTING_CONDITIONS = [
  'Sealed / Mint',
  'Like New',
  'Very Good',
  'Good',
  'Acceptable',
  'Ex-Rental',
] as const;

export const FORMAT_COLORS: Record<string, string> = {
  '4K': '#eab308',
  'BluRay': '#3b82f6',
  'DVD': '#a855f7',
  'VHS': '#ef4444',
  'LaserDisc': '#ec4899',
  'Mixed': '#f59e0b',
  'Other': '#737373',
  'Digital': '#10b981',
};

export const PLATFORM_META: Record<
  TrustedMarketplacePlatform,
  { label: string; shortLabel: string; color: string; bg: string; border: string }
> = {
  ebay: {
    label: 'eBay',
    shortLabel: 'EBAY',
    color: '#3b82f6',
    bg: 'rgba(59, 130, 246, 0.16)',
    border: 'rgba(59, 130, 246, 0.45)',
  },
  mercari: {
    label: 'Mercari',
    shortLabel: 'MERCARI',
    color: '#a855f7',
    bg: 'rgba(168, 85, 247, 0.16)',
    border: 'rgba(168, 85, 247, 0.45)',
  },
  vinted: {
    label: 'Vinted',
    shortLabel: 'VINTED',
    color: '#14b8a6',
    bg: 'rgba(20, 184, 166, 0.16)',
    border: 'rgba(20, 184, 166, 0.45)',
  },
  whatnot: {
    label: 'Whatnot',
    shortLabel: 'WHATNOT',
    color: '#facc15',
    bg: 'rgba(250, 204, 21, 0.16)',
    border: 'rgba(250, 204, 21, 0.45)',
  },
};

const TRUSTED_HOST_PATTERNS: Array<{ platform: TrustedMarketplacePlatform; regex: RegExp }> = [
  {
    platform: 'ebay',
    regex: /^([a-z0-9-]+\.)*(ebay\.(com|co\.uk|ca|com\.au|de|fr|it|es|ie|nl|at|ch|be|pl|ph|com\.sg|com\.my|com\.hk)|ebay\.us)$/i,
  },
  {
    platform: 'mercari',
    regex: /^([a-z0-9-]+\.)*(mercari\.(com|jp)|merc\.li)$/i,
  },
  {
    platform: 'vinted',
    regex: /^([a-z0-9-]+\.)*vinted\.(com|co\.uk|fr|de|es|it|nl|pl|ca|be|at|cz|lt|lu|pt|se|sk|dk|fi|hu|ro|gr|hr)$/i,
  },
  {
    platform: 'whatnot',
    regex: /^([a-z0-9-]+\.)*whatnot\.com$/i,
  },
];

export type MarketplaceUrlValidation =
  | {
      valid: true;
      normalizedUrl: string | null;
      platform: TrustedMarketplacePlatform | null;
      hostname: string | null;
    }
  | {
      valid: false;
      error: string;
    };

export function validateMarketplaceUrl(rawUrl: string): MarketplaceUrlValidation {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: true, normalizedUrl: null, platform: null, hostname: null };
  }

  let candidate = trimmed;
  if (/^http:\/\//i.test(candidate)) {
    candidate = candidate.replace(/^http:\/\//i, 'https://');
  } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { valid: false, error: 'Please enter a valid URL (e.g. https://www.ebay.com/itm/...).' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'Only HTTPS links from eBay, Mercari, Vinted, or Whatnot are allowed.' };
  }

  const hostname = parsed.hostname.toLowerCase();
  for (const entry of TRUSTED_HOST_PATTERNS) {
    if (entry.regex.test(hostname)) {
      return {
        valid: true,
        normalizedUrl: parsed.toString(),
        platform: entry.platform,
        hostname,
      };
    }
  }

  return {
    valid: false,
    error: 'Only trusted marketplaces are allowed: eBay, Mercari, Vinted, or Whatnot.',
  };
}

export function getListingGroupKey(listing: Pick<MarketplaceListing, 'id' | 'media_type' | 'tmdb_id'>): string {
  if (listing.tmdb_id && (listing.media_type === 'movie' || listing.media_type === 'tv')) {
    return `${listing.media_type}_${listing.tmdb_id}`;
  }
  return `custom_${listing.id}`;
}

export function getOptimizedListingImageUrl(url: string | null | undefined, width: number = 400): string | null {
  if (!url) return null;
  // Inject Cloudinary on-the-fly WebP/AVIF & resize transform so feed cards never download full-res photos
  if (url.includes('res.cloudinary.com') && url.includes('/upload/') && !url.includes('/upload/f_auto')) {
    return url.replace('/upload/', `/upload/f_auto,q_auto,w_${width},c_limit/`);
  }
  return url;
}

export function getListingPrimaryImage(
  listing: Pick<MarketplaceListing, 'image_urls' | 'poster_path'>,
  tmdbSize: 'w200' | 'w300' | 'w500' = 'w500'
): string | null {
  if (listing.image_urls && listing.image_urls.length > 0 && listing.image_urls[0]) {
    const targetWidth = tmdbSize === 'w200' ? 240 : tmdbSize === 'w300' ? 400 : 800;
    return getOptimizedListingImageUrl(listing.image_urls[0], targetWidth);
  }
  if (listing.poster_path) {
    if (listing.poster_path.startsWith('http')) return listing.poster_path;
    return `https://image.tmdb.org/t/p/${tmdbSize}${listing.poster_path}`;
  }
  return null;
}

export function formatListingPrice(price: number | null | undefined): string {
  if (price === null || price === undefined || Number.isNaN(Number(price))) return '';
  const num = Number(price);
  return Number.isInteger(num) ? `$${num}` : `$${num.toFixed(2)}`;
}
