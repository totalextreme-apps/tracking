import { STALE_TIMES } from '@/lib/query-client';
import { supabase } from '@/lib/supabase';
import { deleteFromCloudinary, uploadToCloudinary } from '@/lib/cloudinary';
import { compressImage } from '@/lib/image-utils';
import type {
  ListingMediaType,
  ListingStatus,
  MarketplaceListing,
  TrustedMarketplacePlatform,
} from '@/lib/marketplace';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { decode } from 'base64-arraybuffer';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';

export const MARKETPLACE_QUERY_KEY = ['marketplace-listings'] as const;

const LISTING_SELECT_COLUMNS =
  'id, user_id, title, media_type, tmdb_id, poster_path, release_year, lot_titles, format, edition, condition, description, image_urls, for_sale, for_trade, price, looking_for, external_url, platform, status, created_at, updated_at';

export interface CreateMarketplaceListingInput {
  title: string;
  media_type: ListingMediaType;
  tmdb_id?: number | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_year?: string | null;
  genres?: string[];
  lot_titles?: string[];
  format: string;
  edition?: string | null;
  condition?: string | null;
  description?: string | null;
  image_urls?: string[];
  for_sale: boolean;
  for_trade: boolean;
  price?: number | null;
  looking_for?: string[];
  external_url?: string | null;
  platform?: TrustedMarketplacePlatform | null;
}

export interface UpdateMarketplaceListingInput extends Partial<CreateMarketplaceListingInput> {
  id: string;
  status?: ListingStatus;
}

async function attachProfiles(rows: any[]): Promise<MarketplaceListing[]> {
  if (!rows || rows.length === 0) return [];
  const ownerIds = Array.from(new Set(rows.map((r) => r.user_id).filter(Boolean)));
  if (ownerIds.length === 0) return rows as MarketplaceListing[];

  const { data: profiles, error } = await supabase
    .from('profiles')
    .select('id, username, avatar_url')
    .in('id', ownerIds);

  if (error) {
    console.warn('Failed to load seller profiles for marketplace listings:', error);
    return rows as MarketplaceListing[];
  }

  const profileMap = new Map((profiles || []).map((p: any) => [p.id, p]));
  return rows.map((row) => ({
    ...row,
    price: row.price !== null && row.price !== undefined ? Number(row.price) : null,
    profiles: profileMap.get(row.user_id) || null,
  })) as MarketplaceListing[];
}

export function useMarketplaceListings(options?: { userId?: string; includeSold?: boolean; enabled?: boolean }) {
  const targetUserId = options?.userId;
  const includeSold = options?.includeSold ?? false;
  const enabled = options?.enabled ?? true;

  return useQuery<MarketplaceListing[]>({
    queryKey: [...MARKETPLACE_QUERY_KEY, targetUserId ?? 'all', includeSold ? 'with-sold' : 'active'],
    staleTime: STALE_TIMES.DIRECTORY,
    enabled,
    queryFn: async () => {
      let query = (supabase as any)
        .from('marketplace_listings')
        .select(LISTING_SELECT_COLUMNS)
        .order('created_at', { ascending: false })
        .limit(60);

      if (targetUserId) {
        query = query.eq('user_id', targetUserId);
      }
      if (!includeSold) {
        query = query.eq('status', 'active');
      }

      const { data, error } = await query;
      if (error) throw error;
      return attachProfiles(data || []);
    },
  });
}

export function extractSupabaseListingStoragePath(imageUrl: string): string | null {
  if (!imageUrl) return null;
  const marker = '/storage/v1/object/public/listings/';
  const idx = imageUrl.indexOf(marker);
  if (idx === -1) return null;
  const rawPath = imageUrl.slice(idx + marker.length).split('?')[0].split('#')[0];
  return rawPath ? decodeURIComponent(rawPath) : null;
}

export function getPhotoStorageProvider(imageUrl: string): 'cloudinary' | 'supabase' | 'other' {
  if (!imageUrl) return 'other';
  if (imageUrl.includes('cloudinary.com')) return 'cloudinary';
  if (extractSupabaseListingStoragePath(imageUrl)) return 'supabase';
  return 'other';
}

export async function deleteListingPhoto(imageUrl: string): Promise<boolean> {
  if (!imageUrl) return false;

  if (imageUrl.includes('cloudinary.com')) {
    return deleteFromCloudinary(imageUrl);
  }

  const storagePath = extractSupabaseListingStoragePath(imageUrl);
  if (storagePath) {
    try {
      const { error } = await supabase.storage.from('listings').remove([storagePath]);
      if (error) {
        console.warn('Supabase listing photo deletion failed:', error);
        return false;
      }
      return true;
    } catch (e) {
      console.warn('Supabase listing photo deletion error:', e);
      return false;
    }
  }

  return false;
}

export async function deleteListingPhotos(imageUrls: string[] | null | undefined): Promise<void> {
  if (!imageUrls || imageUrls.length === 0) return;
  const uniqueUrls = Array.from(new Set(imageUrls.filter(Boolean)));
  await Promise.allSettled(uniqueUrls.map((url) => deleteListingPhoto(url)));
}

export async function uploadListingPhoto(
  userId: string,
  uri: string,
  base64?: string | null,
  webFile?: File | Blob | null
): Promise<string> {
  // Prefer Cloudinary (zero Supabase Storage egress + automatic WebP/AVIF & CDN resizing)
  if (process.env.EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME) {
    if (Platform.OS === 'web') {
      let rawBlob: Blob;
      if (webFile) {
        rawBlob = webFile;
      } else {
        const response = await fetch(uri);
        rawBlob = await response.blob();
      }
      let payload: Blob = rawBlob;
      try {
        // Compress on-device when possible, but gracefully fall back to the original camera file
        // (e.g. iOS Safari HEIC or very high-res camera shots where canvas decode may fail).
        payload = await compressImage(rawBlob, 1080, 0.8);
      } catch (compressErr) {
        console.warn('Client image compression failed, uploading original photo:', compressErr);
        payload = rawBlob;
      }
      const uploaded = await uploadToCloudinary(payload);
      return uploaded.url;
    } else {
      const uploaded = await uploadToCloudinary(uri);
      return uploaded.url;
    }
  }

  // Fallback to Supabase Storage with 1-year immutable CDN cacheControl
  const filePath = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const contentType = 'image/jpeg';

  let payload: ArrayBuffer | Blob;
  if (Platform.OS === 'web') {
    let rawBlob: Blob;
    if (webFile) {
      rawBlob = webFile;
    } else {
      const response = await fetch(uri);
      rawBlob = await response.blob();
    }
    try {
      payload = await compressImage(rawBlob, 1080, 0.8);
    } catch {
      payload = rawBlob;
    }
  } else if (base64) {
    payload = decode(base64);
  } else {
    const b64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
    payload = decode(b64);
  }

  const { error } = await supabase.storage
    .from('listings')
    .upload(filePath, payload, { contentType, cacheControl: '31536000', upsert: false });

  if (error) throw error;

  const {
    data: { publicUrl },
  } = supabase.storage.from('listings').getPublicUrl(filePath);

  return publicUrl;
}

export function useCreateMarketplaceListing(userId?: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: CreateMarketplaceListingInput) => {
      if (!userId) throw new Error('You must be signed in to post a listing.');
      const { data, error } = await (supabase as any)
        .from('marketplace_listings')
        .insert({
          user_id: userId,
          title: input.title.trim(),
          media_type: input.media_type,
          tmdb_id: input.tmdb_id ?? null,
          poster_path: input.poster_path ?? null,
          backdrop_path: input.backdrop_path ?? null,
          release_year: input.release_year ?? null,
          genres: input.genres ?? [],
          lot_titles: input.lot_titles ?? [],
          format: input.format,
          edition: input.edition?.trim() || null,
          condition: input.condition || null,
          description: input.description?.trim() || null,
          image_urls: input.image_urls ?? [],
          for_sale: input.for_sale,
          for_trade: input.for_trade,
          price: input.for_sale && input.price !== undefined && input.price !== null ? input.price : null,
          looking_for: input.for_trade ? (input.looking_for ?? []) : [],
          external_url: input.external_url || null,
          platform: input.platform || null,
          status: 'active',
        })
        .select('*')
        .single();

      if (error) throw error;
      return data as MarketplaceListing;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: MARKETPLACE_QUERY_KEY });
    },
  });
}

export function useUpdateMarketplaceListing(userId?: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, ...updates }: UpdateMarketplaceListingInput) => {
      if (!userId) throw new Error('You must be signed in to update a listing.');
      const payload: Record<string, any> = {
        updated_at: new Date().toISOString(),
      };
      if (updates.title !== undefined) payload.title = updates.title.trim();
      if (updates.media_type !== undefined) payload.media_type = updates.media_type;
      if (updates.tmdb_id !== undefined) payload.tmdb_id = updates.tmdb_id;
      if (updates.poster_path !== undefined) payload.poster_path = updates.poster_path;
      if (updates.backdrop_path !== undefined) payload.backdrop_path = updates.backdrop_path;
      if (updates.release_year !== undefined) payload.release_year = updates.release_year;
      if (updates.genres !== undefined) payload.genres = updates.genres;
      if (updates.lot_titles !== undefined) payload.lot_titles = updates.lot_titles;
      if (updates.format !== undefined) payload.format = updates.format;
      if (updates.edition !== undefined) payload.edition = updates.edition?.trim() || null;
      if (updates.condition !== undefined) payload.condition = updates.condition || null;
      if (updates.description !== undefined) payload.description = updates.description?.trim() || null;
      if (updates.image_urls !== undefined) payload.image_urls = updates.image_urls;
      if (updates.for_sale !== undefined) payload.for_sale = updates.for_sale;
      if (updates.for_trade !== undefined) payload.for_trade = updates.for_trade;
      if (updates.price !== undefined) payload.price = updates.price;
      if (updates.looking_for !== undefined) payload.looking_for = updates.looking_for;
      if (updates.external_url !== undefined) payload.external_url = updates.external_url;
      if (updates.platform !== undefined) payload.platform = updates.platform;
      if (updates.status !== undefined) payload.status = updates.status;

      const { data, error } = await (supabase as any)
        .from('marketplace_listings')
        .update(payload)
        .eq('id', id)
        .eq('user_id', userId)
        .select('*')
        .single();

      if (error) throw error;
      return data as MarketplaceListing;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: MARKETPLACE_QUERY_KEY });
    },
  });
}

export function useDeleteMarketplaceListing(userId?: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (listing: string | { id: string; image_urls?: string[] | null }) => {
      if (!userId) throw new Error('You must be signed in to delete a listing.');
      const listingId = typeof listing === 'string' ? listing : listing.id;
      const passedUrls = typeof listing === 'string' ? [] : listing.image_urls || [];

      const { data: deletedRows, error } = await (supabase as any)
        .from('marketplace_listings')
        .delete()
        .eq('id', listingId)
        .eq('user_id', userId)
        .select('image_urls');

      if (error) throw error;

      const dbUrls: string[] = Array.isArray(deletedRows)
        ? deletedRows.flatMap((r: any) => (Array.isArray(r?.image_urls) ? r.image_urls : []))
        : [];
      const allUrls = Array.from(new Set([...passedUrls, ...dbUrls].filter(Boolean)));

      // Clean up all attached listing photos from Cloudinary and/or Supabase Storage
      await deleteListingPhotos(allUrls);

      return listingId;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: MARKETPLACE_QUERY_KEY });
    },
  });
}

// ============================================================================
// Admin Hub — Swap Meet Photo Management Hooks
// ============================================================================

export function useAdminMarketplaceListings(enabled = true) {
  return useQuery<MarketplaceListing[]>({
    queryKey: [...MARKETPLACE_QUERY_KEY, 'admin-all'],
    staleTime: 30_000,
    enabled,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('marketplace_listings')
        .select(LISTING_SELECT_COLUMNS)
        .order('created_at', { ascending: false })
        .limit(500);

      if (error) throw error;
      return attachProfiles(data || []);
    },
  });
}

export function useAdminDeleteListingPhoto() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      listingId,
      imageUrl,
      currentImageUrls,
    }: {
      listingId: string;
      imageUrl: string;
      currentImageUrls: string[];
    }) => {
      const nextUrls = currentImageUrls.filter((u) => u !== imageUrl);

      const { error } = await (supabase as any)
        .from('marketplace_listings')
        .update({
          image_urls: nextUrls,
          updated_at: new Date().toISOString(),
        })
        .eq('id', listingId);

      if (error) throw error;

      await deleteListingPhoto(imageUrl);

      return { listingId, imageUrl, nextUrls };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: MARKETPLACE_QUERY_KEY });
    },
  });
}

export function useAdminBulkDeleteListingPhotos() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (
      targets: Array<{ listingId: string; imageUrl: string; currentImageUrls: string[] }>
    ) => {
      if (targets.length === 0) return { deletedCount: 0 };

      // Group removals by listingId so each listing is updated once
      const byListing = new Map<string, { current: string[]; toRemove: Set<string> }>();
      for (const t of targets) {
        const existing = byListing.get(t.listingId);
        if (existing) {
          existing.toRemove.add(t.imageUrl);
        } else {
          byListing.set(t.listingId, {
            current: t.currentImageUrls,
            toRemove: new Set([t.imageUrl]),
          });
        }
      }

      const urlsToDelete: string[] = [];
      for (const [listingId, info] of byListing.entries()) {
        const nextUrls = info.current.filter((u) => !info.toRemove.has(u));
        const { error } = await (supabase as any)
          .from('marketplace_listings')
          .update({
            image_urls: nextUrls,
            updated_at: new Date().toISOString(),
          })
          .eq('id', listingId);

        if (error) throw error;
        info.toRemove.forEach((u) => urlsToDelete.push(u));
      }

      await deleteListingPhotos(urlsToDelete);
      return { deletedCount: urlsToDelete.length };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: MARKETPLACE_QUERY_KEY });
    },
  });
}

export function useAdminDeleteMarketplaceListing() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (listing: { id: string; image_urls?: string[] | null }) => {
      const passedUrls = listing.image_urls || [];

      const { data: deletedRows, error } = await (supabase as any)
        .from('marketplace_listings')
        .delete()
        .eq('id', listing.id)
        .select('image_urls');

      if (error) throw error;

      const dbUrls: string[] = Array.isArray(deletedRows)
        ? deletedRows.flatMap((r: any) => (Array.isArray(r?.image_urls) ? r.image_urls : []))
        : [];
      const allUrls = Array.from(new Set([...passedUrls, ...dbUrls].filter(Boolean)));

      await deleteListingPhotos(allUrls);
      return listing.id;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: MARKETPLACE_QUERY_KEY });
    },
  });
}
