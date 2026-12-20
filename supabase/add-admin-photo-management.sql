-- ============================================================================
-- MediaTracking.app — Admin Role & Swap Meet Photo Management Policies
-- Run this in the Supabase SQL Editor to enable the Admin Photo Management Hub.
-- ============================================================================

-- 1. Add is_admin flag to profiles (default false)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT false;

-- 2. Prevent non-admin users from granting themselves admin via client UPDATE
CREATE OR REPLACE FUNCTION public.prevent_non_admin_escalation()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.is_admin IS DISTINCT FROM OLD.is_admin THEN
    -- Allow service_role / postgres SQL editor (auth.uid() IS NULL) or existing admins
    IF auth.uid() IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true
    ) THEN
      RAISE EXCEPTION 'Only administrators can modify is_admin.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_prevent_non_admin_escalation ON public.profiles;
CREATE TRIGGER trg_prevent_non_admin_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_non_admin_escalation();

-- 3. Helper function to check if current user is an admin
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND is_admin = true
  );
$$;

-- 4. Allow admins to update (e.g. strip image_urls) or delete any marketplace listing
DROP POLICY IF EXISTS "Admins can update any marketplace listing" ON public.marketplace_listings;
CREATE POLICY "Admins can update any marketplace listing"
  ON public.marketplace_listings FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can delete any marketplace listing" ON public.marketplace_listings;
CREATE POLICY "Admins can delete any marketplace listing"
  ON public.marketplace_listings FOR DELETE
  USING (public.is_admin());

-- 5. Allow admins to delete any photo in the Supabase Storage 'listings' bucket
DROP POLICY IF EXISTS "Admins can delete any listing photo" ON storage.objects;
CREATE POLICY "Admins can delete any listing photo"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'listings'
    AND public.is_admin()
  );

-- 6. Grant admin access to your account (replace username if needed)
UPDATE public.profiles
SET is_admin = true
WHERE lower(username) = 'horrorshow86';
