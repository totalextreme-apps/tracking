-- ============================================================================
-- MediaTracking.app — Standalone Swap Meet / Marketplace Listings
-- Decoupled from personal collection_items. Off-app purchases only via
-- trusted marketplaces: eBay, Mercari, Vinted, and Whatnot.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.marketplace_listings (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,

  -- Title & optional TMDB linkage (never tied to collection_items)
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  media_type TEXT NOT NULL DEFAULT 'movie' CHECK (media_type IN ('movie', 'tv', 'lot')),
  tmdb_id INTEGER,
  poster_path TEXT,
  backdrop_path TEXT,
  release_year TEXT,
  genres TEXT[] DEFAULT '{}'::TEXT[],
  lot_titles TEXT[] DEFAULT '{}'::TEXT[],

  -- Physical item details
  format TEXT NOT NULL DEFAULT 'VHS',
  edition TEXT,
  condition TEXT,
  description TEXT,
  image_urls TEXT[] DEFAULT '{}'::TEXT[],

  -- Sale / Trade details
  for_sale BOOLEAN NOT NULL DEFAULT true,
  for_trade BOOLEAN NOT NULL DEFAULT false,
  price NUMERIC(10, 2) CHECK (price IS NULL OR price >= 0),

  -- Trusted off-app marketplace link
  external_url TEXT,
  platform TEXT CHECK (
    platform IS NULL OR platform IN ('ebay', 'mercari', 'vinted', 'whatnot')
  ),

  -- Lifecycle
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'sold')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),

  -- At least one of for_sale or for_trade must be enabled
  CONSTRAINT marketplace_listings_type_check CHECK (for_sale OR for_trade),

  -- Enforce trusted marketplace HTTPS URLs when external_url is provided
  CONSTRAINT marketplace_listings_trusted_url_check CHECK (
    external_url IS NULL
    OR external_url ~* '^https://([a-z0-9-]+\.)*(ebay\.(com|co\.uk|ca|com\.au|de|fr|it|es|ie|nl|at|ch|be|pl|ph|com\.sg|com\.my|com\.hk)|ebay\.us|mercari\.(com|jp)|merc\.li|vinted\.(com|co\.uk|fr|de|es|it|nl|pl|ca|be|at|cz|lt|lu|pt|se|sk|dk|fi|hu|ro|gr|hr)|whatnot\.com)(/|$|\?)'
  )
);

-- Indexes for fast feed, profile bin, and title grouping queries
CREATE INDEX IF NOT EXISTS idx_marketplace_listings_status_created
  ON public.marketplace_listings (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_marketplace_listings_user_status
  ON public.marketplace_listings (user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_marketplace_listings_tmdb
  ON public.marketplace_listings (media_type, tmdb_id)
  WHERE tmdb_id IS NOT NULL;

-- Updated_at trigger
CREATE OR REPLACE FUNCTION public.set_marketplace_listings_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_marketplace_listings_updated_at ON public.marketplace_listings;
CREATE TRIGGER trg_marketplace_listings_updated_at
  BEFORE UPDATE ON public.marketplace_listings
  FOR EACH ROW
  EXECUTE FUNCTION public.set_marketplace_listings_updated_at();

-- Row Level Security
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

-- Storage bucket for listing photos (public read, owner write/delete)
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
