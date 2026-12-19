-- ============================================================================
-- MediaTracking.app — Lock-Free Lightweight Sync Fingerprint RPC (~130 bytes)
-- Allows returning sessions with a persisted local cache (IndexedDB / AsyncStorage)
-- to verify whether anything in the user's collection changed before downloading
-- any collection rows.
--
-- Safe, idempotent, zero table locks, and respects all existing RLS policies (SECURITY INVOKER).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_collection_sync_fingerprint(target_user_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'item_count', COUNT(*),
    'max_created_at', MAX(created_at),
    'checksum', COALESCE(
      BIT_XOR(
        ('x' || SUBSTRING(MD5(
          id::text || ':' ||
          COALESCE(status, '') || ':' ||
          COALESCE(format, '') || ':' ||
          COALESCE(rating::text, '') || ':' ||
          COALESCE(watch_count::text, '') || ':' ||
          COALESCE(last_watched_at::text, '') || ':' ||
          COALESCE(display_order::text, '') || ':' ||
          COALESCE(grail_order::text, '') || ':' ||
          COALESCE(is_on_display::text, '') || ':' ||
          COALESCE(is_grail::text, '') || ':' ||
          COALESCE(is_bootleg::text, '') || ':' ||
          COALESCE(for_sale::text, '') || ':' ||
          COALESCE(for_trade::text, '') || ':' ||
          COALESCE(price::text, '') || ':' ||
          COALESCE(value_estimate::text, '') || ':' ||
          COALESCE(edition, '') || ':' ||
          COALESCE(condition, '') || ':' ||
          COALESCE(notes, '') || ':' ||
          COALESCE(franchise, '') || ':' ||
          COALESCE(franchise_order::text, '') || ':' ||
          COALESCE(custom_poster_url, '') || ':' ||
          COALESCE(custom_backdrop_url, '') || ':' ||
          COALESCE(array_to_string(custom_lists, ','), '')
        ), 1, 16))::bit(64)::bigint
      ),
      0
    )::text
  )
  FROM public.collection_items
  WHERE user_id = target_user_id;
$$;

GRANT EXECUTE ON FUNCTION public.get_collection_sync_fingerprint(UUID) TO authenticated, anon;
