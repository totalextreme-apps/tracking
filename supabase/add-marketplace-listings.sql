-- ============================================================================
-- MediaTracking.app — Standalone Swap Meet / Marketplace Listings
-- Decoupled from personal collection_items. Off-app purchases only via
-- trusted marketplaces: eBay, Mercari, Vinted, and Whatnot.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.marketplace_listings (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,

  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  media_type TEXT NOT NULL DEFAULT 'movie' CHECK (media_type IN ('movie', 'tv', 'lot')),
  tmdb_id INTEGER,
  poster_path TEXT,
  backdrop_path TEXT,
  release_year TEXT,
  genres TEXT[] DEFAULT ARRAY[]::TEXT[],
  lot_titles TEXT[] DEFAULT ARRAY[]::TEXT[],

  format TEXT NOT NULL DEFAULT 'VHS',
  edition TEXT,
  condition TEXT,
  description TEXT,
  image_urls TEXT[] DEFAULT ARRAY[]::TEXT[],

  for_sale BOOLEAN NOT NULL DEFAULT true,
  for_trade BOOLEAN NOT NULL DEFAULT false,
  price NUMERIC(10, 2) CHECK (price IS NULL OR price >= 0),
  looking_for TEXT[] DEFAULT ARRAY[]::TEXT[],

  external_url TEXT,
  platform TEXT CHECK (
    platform IS NULL OR platform IN ('ebay', 'mercari', 'vinted', 'whatnot')
  ),

  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'sold')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT marketplace_listings_type_check CHECK (for_sale OR for_trade),
  CONSTRAINT marketplace_listings_trusted_url_check CHECK (
    external_url IS NULL
    OR (
      lower(external_url) LIKE 'https://%'
      AND (
        split_part(split_part(split_part(lower(external_url), '://', 2), '/', 1), '?', 1) IN (
          'ebay.com', 'ebay.co.uk', 'ebay.ca', 'ebay.com.au', 'ebay.us',
          'mercari.com', 'mercari.jp', 'merc.li',
          'vinted.com', 'vinted.co.uk', 'vinted.fr', 'vinted.de', 'vinted.es', 'vinted.it', 'vinted.nl', 'vinted.pl', 'vinted.ca',
          'whatnot.com'
        )
        OR split_part(split_part(split_part(lower(external_url), '://', 2), '/', 1), '?', 1) LIKE '%.ebay.com'
        OR split_part(split_part(split_part(lower(external_url), '://', 2), '/', 1), '?', 1) LIKE '%.ebay.co.uk'
        OR split_part(split_part(split_part(lower(external_url), '://', 2), '/', 1), '?', 1) LIKE '%.ebay.ca'
        OR split_part(split_part(split_part(lower(external_url), '://', 2), '/', 1), '?', 1) LIKE '%.ebay.com.au'
        OR split_part(split_part(split_part(lower(external_url), '://', 2), '/', 1), '?', 1) LIKE '%.mercari.com'
        OR split_part(split_part(split_part(lower(external_url), '://', 2), '/', 1), '?', 1) LIKE '%.mercari.jp'
        OR split_part(split_part(split_part(lower(external_url), '://', 2), '/', 1), '?', 1) LIKE '%.vinted.com'
        OR split_part(split_part(split_part(lower(external_url), '://', 2), '/', 1), '?', 1) LIKE '%.vinted.co.uk'
        OR split_part(split_part(split_part(lower(external_url), '://', 2), '/', 1), '?', 1) LIKE '%.whatnot.com'
      )
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_marketplace_listings_status_created
  ON public.marketplace_listings (status, created_at DESC);

ALTER TABLE public.marketplace_listings
  ADD COLUMN IF NOT EXISTS looking_for TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE INDEX IF NOT EXISTS idx_marketplace_listings_user_status
  ON public.marketplace_listings (user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_marketplace_listings_tmdb
  ON public.marketplace_listings (media_type, tmdb_id)
  WHERE tmdb_id IS NOT NULL;

ALTER TABLE public.marketplace_listings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Marketplace listings are viewable by everyone" ON public.marketplace_listings;
CREATE POLICY "Marketplace listings are viewable by everyone"
  ON public.marketplace_listings FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Users can insert their own marketplace listings" ON public.marketplace_listings;
CREATE POLICY "Users can insert their own marketplace listings"
  ON public.marketplace_listings FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own marketplace listings" ON public.marketplace_listings;
CREATE POLICY "Users can update their own marketplace listings"
  ON public.marketplace_listings FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own marketplace listings" ON public.marketplace_listings;
CREATE POLICY "Users can delete their own marketplace listings"
  ON public.marketplace_listings FOR DELETE
  USING (auth.uid() = user_id);

INSERT INTO storage.buckets (id, name, public)
VALUES ('listings', 'listings', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Listing photos are publicly readable" ON storage.objects;
CREATE POLICY "Listing photos are publicly readable"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'listings');

DROP POLICY IF EXISTS "Users can upload listing photos to their folder" ON storage.objects;
CREATE POLICY "Users can upload listing photos to their folder"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'listings'
    AND auth.uid() IS NOT NULL
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users can delete their own listing photos" ON storage.objects;
CREATE POLICY "Users can delete their own listing photos"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'listings'
    AND auth.uid() IS NOT NULL
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
