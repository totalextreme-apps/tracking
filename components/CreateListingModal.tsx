import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import { searchMedia, type TmdbMediaResult } from '@/lib/tmdb';
import {
  FORMAT_COLORS,
  LISTING_CONDITIONS,
  LISTING_FORMATS,
  PLATFORM_META,
  validateMarketplaceUrl,
  type ListingMediaType,
  type MarketplaceListing,
} from '@/lib/marketplace';
import {
  uploadListingPhoto,
  useCreateMarketplaceListing,
  useUpdateMarketplaceListing,
} from '@/hooks/useMarketplace';

interface CreateListingModalProps {
  visible: boolean;
  onClose: () => void;
  userId?: string | null;
  initialListing?: MarketplaceListing | null;
}

const MAX_PHOTOS = 4;

export function CreateListingModal({
  visible,
  onClose,
  userId,
  initialListing = null,
}: CreateListingModalProps) {
  const isEditing = !!initialListing;
  const createListing = useCreateMarketplaceListing(userId);
  const updateListing = useUpdateMarketplaceListing(userId);

  const [title, setTitle] = useState('');
  const [mediaType, setMediaType] = useState<ListingMediaType>('movie');
  const [tmdbId, setTmdbId] = useState<number | null>(null);
  const [posterPath, setPosterPath] = useState<string | null>(null);
  const [backdropPath, setBackdropPath] = useState<string | null>(null);
  const [releaseYear, setReleaseYear] = useState<string | null>(null);
  const [lotTitles, setLotTitles] = useState<string[]>([]);
  const [lotTitleInput, setLotTitleInput] = useState('');

  const [format, setFormat] = useState<string>('VHS');
  const [condition, setCondition] = useState<string>('Very Good');
  const [edition, setEdition] = useState('');
  const [description, setDescription] = useState('');

  const [forSale, setForSale] = useState(true);
  const [forTrade, setForTrade] = useState(false);
  const [priceInput, setPriceInput] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Optional TMDB search state
  const [tmdbQuery, setTmdbQuery] = useState('');
  const [tmdbResults, setTmdbResults] = useState<TmdbMediaResult[]>([]);
  const [searchingTmdb, setSearchingTmdb] = useState(false);
  const [showTmdbSearch, setShowTmdbSearch] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setErrorMsg(null);
    setTmdbQuery('');
    setTmdbResults([]);
    setShowTmdbSearch(false);

    if (initialListing) {
      setTitle(initialListing.title || '');
      setMediaType(initialListing.media_type || 'movie');
      setTmdbId(initialListing.tmdb_id ?? null);
      setPosterPath(initialListing.poster_path ?? null);
      setBackdropPath(initialListing.backdrop_path ?? null);
      setReleaseYear(initialListing.release_year ?? null);
      setLotTitles(initialListing.lot_titles || []);
      setLotTitleInput('');
      setFormat(initialListing.format || 'VHS');
      setCondition(initialListing.condition || 'Very Good');
      setEdition(initialListing.edition || '');
      setDescription(initialListing.description || '');
      setForSale(initialListing.for_sale);
      setForTrade(initialListing.for_trade);
      setPriceInput(
        initialListing.price !== null && initialListing.price !== undefined
          ? String(initialListing.price)
          : ''
      );
      setExternalUrl(initialListing.external_url || '');
      setImageUrls(initialListing.image_urls || []);
    } else {
      setTitle('');
      setMediaType('movie');
      setTmdbId(null);
      setPosterPath(null);
      setBackdropPath(null);
      setReleaseYear(null);
      setLotTitles([]);
      setLotTitleInput('');
      setFormat('VHS');
      setCondition('Very Good');
      setEdition('');
      setDescription('');
      setForSale(true);
      setForTrade(false);
      setPriceInput('');
      setExternalUrl('');
      setImageUrls([]);
    }
  }, [visible, initialListing]);

  // Debounced TMDB search
  useEffect(() => {
    if (!showTmdbSearch) return;
    const trimmed = tmdbQuery.trim();
    if (trimmed.length < 2) {
      setTmdbResults([]);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearchingTmdb(true);
      try {
        const res = await searchMedia(trimmed, 1);
        if (!cancelled) {
          const filtered = (res?.results || [])
            .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
            .slice(0, 6);
          setTmdbResults(filtered);
        }
      } catch (e) {
        console.warn('TMDB search failed:', e);
      } finally {
        if (!cancelled) setSearchingTmdb(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tmdbQuery, showTmdbSearch]);

  const urlCheck = validateMarketplaceUrl(externalUrl);

  const handleSelectTmdb = (item: TmdbMediaResult) => {
    const pickedTitle = item.title || item.name || '';
    const rawDate = item.release_date || item.first_air_date || '';
    const yr = rawDate ? rawDate.slice(0, 4) : '';

    if (mediaType === 'lot') {
      const label = yr ? `${pickedTitle} (${yr})` : pickedTitle;
      setLotTitles((prev) => (prev.includes(label) ? prev : [...prev, label]));
      if (!posterPath && item.poster_path) {
        setPosterPath(item.poster_path);
      }
      setTmdbQuery('');
      setTmdbResults([]);
      return;
    }

    setTitle(pickedTitle);
    setMediaType(item.media_type === 'tv' ? 'tv' : 'movie');
    setTmdbId(item.id);
    setPosterPath(item.poster_path || null);
    setBackdropPath(item.backdrop_path || null);
    setReleaseYear(yr || null);
    setShowTmdbSearch(false);
    setTmdbQuery('');
    setTmdbResults([]);
  };

  const handleAddLotTitles = () => {
    const parts = lotTitleInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    setLotTitles((prev) => {
      const next = [...prev];
      parts.forEach((p) => {
        if (!next.includes(p)) next.push(p);
      });
      return next;
    });
    setLotTitleInput('');
  };

  const handleRemoveLotTitle = (index: number) => {
    setLotTitles((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleClearTmdbLink = () => {
    setTmdbId(null);
    setPosterPath(null);
    setBackdropPath(null);
    setReleaseYear(null);
  };

  const handleAddPhoto = async () => {
    if (!userId) {
      setErrorMsg('Please sign in to upload photos.');
      return;
    }
    if (imageUrls.length >= MAX_PHOTOS) return;

    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        quality: 0.6,
        base64: Platform.OS !== 'web',
      });

      if (result.canceled || !result.assets?.[0]) return;

      setUploadingPhoto(true);
      setErrorMsg(null);
      const asset = result.assets[0];
      const publicUrl = await uploadListingPhoto(userId, asset.uri, asset.base64);
      setImageUrls((prev) => [...prev, publicUrl]);
      if (Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
    } catch (e: any) {
      const msg = e?.message || 'Photo upload failed.';
      setErrorMsg(msg);
      if (Platform.OS !== 'web') {
        Alert.alert('Upload Failed', msg);
      }
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleRemovePhoto = (index: number) => {
    setImageUrls((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmit = async () => {
    setErrorMsg(null);

    if (!userId) {
      setErrorMsg('You must be signed in to post to the Swap Meet.');
      return;
    }

    if (!title.trim()) {
      setErrorMsg('Please enter a title (or link a movie/show from TMDB).');
      return;
    }

    if (!forSale && !forTrade) {
      setErrorMsg('Select at least "For Sale" or "For Trade".');
      return;
    }

    let parsedPrice: number | null = null;
    if (forSale) {
      const cleaned = priceInput.replace(/[^0-9.]/g, '').trim();
      if (!cleaned) {
        setErrorMsg('Please enter a price for your sale listing.');
        return;
      }
      parsedPrice = Number(cleaned);
      if (Number.isNaN(parsedPrice) || parsedPrice < 0) {
        setErrorMsg('Please enter a valid price.');
        return;
      }
    }

    const validation = validateMarketplaceUrl(externalUrl);
    if (!validation.valid) {
      setErrorMsg(validation.error);
      return;
    }

    if (forSale && !validation.normalizedUrl) {
      setErrorMsg('Sale listings require a link to eBay, Mercari, Vinted, or Whatnot so buyers can purchase off-app.');
      return;
    }

    // Include any unsaved text in lotTitleInput if user forgot to tap + ADD
    let finalLotTitles = lotTitles;
    if (mediaType === 'lot' && lotTitleInput.trim()) {
      const extra = lotTitleInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      finalLotTitles = Array.from(new Set([...lotTitles, ...extra]));
    }

    const payload = {
      title: title.trim(),
      media_type: mediaType,
      tmdb_id: mediaType === 'lot' ? null : tmdbId,
      poster_path: posterPath,
      backdrop_path: mediaType === 'lot' ? null : backdropPath,
      release_year: mediaType === 'lot' ? null : releaseYear,
      lot_titles: mediaType === 'lot' ? finalLotTitles : [],
      format,
      edition: edition.trim() || null,
      condition: condition || null,
      description: description.trim() || null,
      image_urls: imageUrls,
      for_sale: forSale,
      for_trade: forTrade,
      price: forSale ? parsedPrice : null,
      external_url: validation.normalizedUrl,
      platform: validation.platform,
    };

    try {
      if (isEditing && initialListing) {
        await updateListing.mutateAsync({ id: initialListing.id, ...payload });
      } else {
        await createListing.mutateAsync(payload);
      }
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
      onClose();
    } catch (e: any) {
      setErrorMsg(e?.message || 'Failed to save listing. Make sure the marketplace migration has been run in Supabase.');
    }
  };

  const isSaving = createListing.isPending || updateListing.isPending;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View style={styles.sheet}>
          {/* Header */}
          <View style={styles.header}>
            <View>
              <Text style={styles.headerTitle}>
                {isEditing ? 'EDIT LISTING' : 'POST TO THE BIN'}
              </Text>
              <Text style={styles.headerSub}>
                STANDALONE MARKETPLACE • NOT TIED TO YOUR COLLECTION
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color="#fff" />
            </Pressable>
          </View>

          <ScrollView
            style={styles.body}
            contentContainerStyle={styles.bodyContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Listing Category */}
            <Text style={styles.label}>LISTING TYPE</Text>
            <View style={styles.pillRow}>
              {(
                [
                  { id: 'movie', label: 'MOVIE' },
                  { id: 'tv', label: 'TV SHOW' },
                  { id: 'lot', label: 'LOT / BUNDLE' },
                ] as const
              ).map((opt) => (
                <Pressable
                  key={opt.id}
                  onPress={() => {
                    setMediaType(opt.id);
                    if (opt.id === 'lot') {
                      handleClearTmdbLink();
                    }
                  }}
                  style={[styles.pill, mediaType === opt.id && styles.pillActive]}
                >
                  <Text style={[styles.pillText, mediaType === opt.id && styles.pillTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            {/* Title + Optional TMDB Link */}
            <View style={styles.labelRow}>
              <Text style={styles.label}>
                {mediaType === 'lot' ? 'LOT TITLE *' : 'TITLE *'}
              </Text>
              <Pressable
                onPress={() => setShowTmdbSearch((prev) => !prev)}
                style={styles.tmdbToggleBtn}
              >
                <Ionicons name="search" size={11} color="#f59e0b" />
                <Text style={styles.tmdbToggleText}>
                  {showTmdbSearch
                    ? 'HIDE TMDB SEARCH'
                    : mediaType === 'lot'
                      ? 'ADD TITLES VIA TMDB'
                      : 'LINK TMDB TITLE'}
                </Text>
              </Pressable>
            </View>

            {showTmdbSearch && (
              <View style={styles.tmdbBox}>
                <View style={styles.tmdbInputRow}>
                  <Ionicons name="film-outline" size={14} color="#f59e0b" />
                  <TextInput
                    value={tmdbQuery}
                    onChangeText={setTmdbQuery}
                    placeholder={
                      mediaType === 'lot'
                        ? 'Search movies/shows to add to this lot...'
                        : 'Search movie or TV show...'
                    }
                    placeholderTextColor="#525252"
                    style={styles.tmdbInput}
                    autoFocus
                  />
                  {searchingTmdb && <ActivityIndicator size="small" color="#f59e0b" />}
                </View>

                {tmdbResults.map((res) => {
                  const resTitle = res.title || res.name || '';
                  const resYear = (res.release_date || res.first_air_date || '').slice(0, 4);
                  const thumb = res.poster_path
                    ? `https://image.tmdb.org/t/p/w200${res.poster_path}`
                    : null;
                  return (
                    <Pressable
                      key={`${res.media_type}-${res.id}`}
                      onPress={() => handleSelectTmdb(res)}
                      style={styles.tmdbResultRow}
                    >
                      {thumb ? (
                        <Image source={{ uri: thumb }} style={styles.tmdbThumb} />
                      ) : (
                        <View style={[styles.tmdbThumb, styles.tmdbThumbEmpty]}>
                          <Ionicons name="film-outline" size={12} color="#525252" />
                        </View>
                      )}
                      <View style={{ flex: 1 }}>
                        <Text style={styles.tmdbResultTitle} numberOfLines={1}>
                          {resTitle}
                        </Text>
                        <Text style={styles.tmdbResultMeta}>
                          {res.media_type.toUpperCase()} {resYear ? `• ${resYear}` : ''}
                        </Text>
                      </View>
                      <Ionicons name="add-circle-outline" size={16} color="#f59e0b" />
                    </Pressable>
                  );
                })}
              </View>
            )}

            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder={
                mediaType === 'lot'
                  ? 'e.g. 80s Horror VHS Lot (5 Tapes)'
                  : 'e.g. Halloween (1978) Media Home Entertainment VHS'
              }
              placeholderTextColor="#525252"
              style={styles.input}
              maxLength={120}
            />

            {mediaType === 'lot' && (
              <View style={styles.lotSection}>
                <Text style={styles.lotSectionTitle}>
                  TITLES INCLUDED IN LOT ({lotTitles.length})
                </Text>
                <View style={styles.lotInputRow}>
                  <TextInput
                    value={lotTitleInput}
                    onChangeText={setLotTitleInput}
                    onSubmitEditing={handleAddLotTitles}
                    placeholder="Type title(s), comma-separated..."
                    placeholderTextColor="#525252"
                    style={styles.lotInput}
                    returnKeyType="done"
                  />
                  <Pressable onPress={handleAddLotTitles} style={styles.lotAddBtn}>
                    <Ionicons name="add" size={14} color="#000" />
                    <Text style={styles.lotAddBtnText}>ADD</Text>
                  </Pressable>
                </View>
                {lotTitles.length > 0 ? (
                  <View style={styles.lotChipsWrap}>
                    {lotTitles.map((lt, idx) => (
                      <View key={`${lt}-${idx}`} style={styles.lotChipItem}>
                        <Text style={styles.lotChipItemText} numberOfLines={1}>
                          {lt}
                        </Text>
                        <Pressable onPress={() => handleRemoveLotTitle(idx)} hitSlop={6}>
                          <Ionicons name="close-circle" size={13} color="#a3a3a3" />
                        </Pressable>
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text style={styles.helperText}>
                    Adding individual titles lets buyers find your lot when searching for any movie in it.
                  </Text>
                )}
              </View>
            )}

            {tmdbId && (
              <View style={styles.linkedBanner}>
                {posterPath && (
                  <Image
                    source={{ uri: `https://image.tmdb.org/t/p/w200${posterPath}` }}
                    style={styles.linkedPoster}
                  />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.linkedTitle}>
                    LINKED TO TMDB {releaseYear ? `(${releaseYear})` : ''}
                  </Text>
                  <Text style={styles.linkedSub}>
                    Groups under this movie in "By Title" view & uses poster as fallback.
                  </Text>
                </View>
                <Pressable onPress={handleClearTmdbLink} style={{ padding: 4 }}>
                  <Ionicons name="close-circle" size={16} color="#737373" />
                </Pressable>
              </View>
            )}

            {/* Photos */}
            <View style={styles.labelRow}>
              <Text style={styles.label}>PHOTOS ({imageUrls.length}/{MAX_PHOTOS})</Text>
              <Text style={styles.helperInline}>ACTUAL TAPE / SLIPCOVER PHOTOS</Text>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.photoRow}
            >
              {imageUrls.map((url, index) => (
                <View key={`${url}-${index}`} style={styles.photoThumbWrap}>
                  <Image source={{ uri: url }} style={styles.photoThumb} />
                  <Pressable
                    onPress={() => handleRemovePhoto(index)}
                    style={styles.photoRemoveBtn}
                  >
                    <Ionicons name="close" size={11} color="#fff" />
                  </Pressable>
                </View>
              ))}
              {imageUrls.length < MAX_PHOTOS && (
                <Pressable
                  onPress={handleAddPhoto}
                  disabled={uploadingPhoto}
                  style={styles.addPhotoBtn}
                >
                  {uploadingPhoto ? (
                    <ActivityIndicator size="small" color="#f59e0b" />
                  ) : (
                    <>
                      <Ionicons name="camera-outline" size={20} color="#f59e0b" />
                      <Text style={styles.addPhotoText}>ADD PHOTO</Text>
                    </>
                  )}
                </Pressable>
              )}
            </ScrollView>

            {/* Sale / Trade Toggles + Price */}
            <Text style={styles.label}>OFFERING</Text>
            <View style={styles.pillRow}>
              <Pressable
                onPress={() => setForSale((prev) => !prev)}
                style={[styles.toggleChip, forSale && styles.toggleChipSale]}
              >
                <Ionicons
                  name={forSale ? 'checkmark-circle' : 'ellipse-outline'}
                  size={14}
                  color={forSale ? '#000' : '#737373'}
                />
                <Text style={[styles.toggleChipText, forSale && styles.toggleChipTextSale]}>
                  FOR SALE
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setForTrade((prev) => !prev)}
                style={[styles.toggleChip, forTrade && styles.toggleChipTrade]}
              >
                <Ionicons
                  name={forTrade ? 'checkmark-circle' : 'ellipse-outline'}
                  size={14}
                  color={forTrade ? '#fff' : '#737373'}
                />
                <Text style={[styles.toggleChipText, forTrade && styles.toggleChipTextTrade]}>
                  FOR TRADE
                </Text>
              </Pressable>
            </View>

            {forSale && (
              <>
                <Text style={styles.label}>PRICE (USD) *</Text>
                <View style={styles.priceInputWrap}>
                  <Text style={styles.currencyPrefix}>$</Text>
                  <TextInput
                    value={priceInput}
                    onChangeText={setPriceInput}
                    placeholder="25.00"
                    placeholderTextColor="#525252"
                    keyboardType="decimal-pad"
                    style={styles.priceInput}
                  />
                </View>
              </>
            )}

            {/* Trusted Marketplace URL */}
            <View style={styles.labelRow}>
              <Text style={styles.label}>
                MARKETPLACE LINK {forSale ? '*' : '(OPTIONAL)'}
              </Text>
              {urlCheck.valid && urlCheck.platform && (
                <View
                  style={[
                    styles.platformPill,
                    {
                      backgroundColor: PLATFORM_META[urlCheck.platform].bg,
                      borderColor: PLATFORM_META[urlCheck.platform].border,
                    },
                  ]}
                >
                  <Ionicons
                    name="shield-checkmark"
                    size={10}
                    color={PLATFORM_META[urlCheck.platform].color}
                  />
                  <Text
                    style={[
                      styles.platformPillText,
                      { color: PLATFORM_META[urlCheck.platform].color },
                    ]}
                  >
                    {PLATFORM_META[urlCheck.platform].shortLabel}
                  </Text>
                </View>
              )}
            </View>
            <TextInput
              value={externalUrl}
              onChangeText={setExternalUrl}
              placeholder="https://www.ebay.com/itm/... or mercari / vinted / whatnot"
              placeholderTextColor="#525252"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={[
                styles.input,
                externalUrl.trim().length > 0 && !urlCheck.valid && styles.inputError,
              ]}
            />
            {externalUrl.trim().length > 0 && !urlCheck.valid ? (
              <Text style={styles.fieldErrorText}>{urlCheck.error}</Text>
            ) : (
              <Text style={styles.helperText}>
                Trusted marketplaces only: eBay, Mercari, Vinted, or Whatnot. All purchases happen off-app.
              </Text>
            )}

            {/* Format */}
            <Text style={styles.label}>FORMAT</Text>
            <View style={styles.pillRow}>
              {LISTING_FORMATS.map((fmt) => {
                const active = format === fmt;
                const color = FORMAT_COLORS[fmt] || '#f59e0b';
                return (
                  <Pressable
                    key={fmt}
                    onPress={() => setFormat(fmt)}
                    style={[
                      styles.pill,
                      active && { backgroundColor: color, borderColor: color },
                    ]}
                  >
                    <Text style={[styles.pillText, active && { color: '#000' }]}>
                      {fmt === 'BluRay' ? 'BLU-RAY' : fmt.toUpperCase()}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Condition */}
            <Text style={styles.label}>CONDITION</Text>
            <View style={styles.pillRow}>
              {LISTING_CONDITIONS.map((cond) => {
                const active = condition === cond;
                return (
                  <Pressable
                    key={cond}
                    onPress={() => setCondition(cond)}
                    style={[styles.pill, active && styles.pillActive]}
                  >
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>
                      {cond.toUpperCase()}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Edition */}
            <Text style={styles.label}>EDITION / RELEASE (OPTIONAL)</Text>
            <TextInput
              value={edition}
              onChangeText={setEdition}
              placeholder="e.g. Big Box, Clamshell, Arrow Video, Slipcover"
              placeholderTextColor="#525252"
              style={styles.input}
              maxLength={80}
            />

            {/* Description */}
            <Text style={styles.label}>NOTES / DESCRIPTION (OPTIONAL)</Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="Mold-free, plays great, minor shelf wear on corners, open to horror VHS trades..."
              placeholderTextColor="#525252"
              style={[styles.input, styles.textArea]}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              maxLength={500}
            />

            {errorMsg && (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle" size={14} color="#f87171" />
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            )}

            {/* Submit / Cancel */}
            <View style={styles.footerActions}>
              <Pressable onPress={onClose} disabled={isSaving} style={styles.cancelBtn}>
                <Text style={styles.cancelBtnText}>CANCEL</Text>
              </Pressable>
              <Pressable
                onPress={handleSubmit}
                disabled={isSaving || uploadingPhoto}
                style={[styles.submitBtn, (isSaving || uploadingPhoto) && { opacity: 0.6 }]}
              >
                {isSaving ? (
                  <ActivityIndicator size="small" color="#000" />
                ) : (
                  <Text style={styles.submitBtnText}>
                    {isEditing ? 'SAVE CHANGES' : 'POST LISTING'}
                  </Text>
                )}
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.86)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 12,
  },
  sheet: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '92%',
    backgroundColor: '#0d0d0d',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#262626',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: '#141414',
    borderBottomWidth: 1,
    borderBottomColor: '#262626',
  },
  headerTitle: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 13,
    fontWeight: 'bold',
    letterSpacing: 1.5,
  },
  headerSub: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#262626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    flexShrink: 1,
  },
  bodyContent: {
    padding: 18,
    paddingBottom: 28,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    marginBottom: 6,
  },
  label: {
    color: '#a3a3a3',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
    letterSpacing: 1,
    marginTop: 14,
    marginBottom: 6,
  },
  helperInline: {
    color: '#525252',
    fontFamily: 'SpaceMono',
    fontSize: 8,
  },
  helperText: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    marginTop: 5,
    lineHeight: 13,
  },
  fieldErrorText: {
    color: '#f87171',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    marginTop: 5,
    lineHeight: 13,
  },
  input: {
    backgroundColor: '#171717',
    borderWidth: 1,
    borderColor: '#262626',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 12,
  },
  inputError: {
    borderColor: '#ef4444',
  },
  textArea: {
    minHeight: 78,
  },
  priceInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#171717',
    borderWidth: 1,
    borderColor: '#262626',
    borderRadius: 8,
    paddingHorizontal: 12,
  },
  currencyPrefix: {
    color: '#10b981',
    fontFamily: 'SpaceMono',
    fontSize: 14,
    fontWeight: 'bold',
    marginRight: 6,
  },
  priceInput: {
    flex: 1,
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 14,
    fontWeight: 'bold',
    paddingVertical: 10,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: '#171717',
    borderWidth: 1,
    borderColor: '#262626',
  },
  pillActive: {
    backgroundColor: '#f59e0b',
    borderColor: '#f59e0b',
  },
  pillText: {
    color: '#a3a3a3',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
  },
  pillTextActive: {
    color: '#000',
  },
  toggleChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#171717',
    borderWidth: 1,
    borderColor: '#262626',
  },
  toggleChipSale: {
    backgroundColor: '#10b981',
    borderColor: '#10b981',
  },
  toggleChipTrade: {
    backgroundColor: '#3b82f6',
    borderColor: '#3b82f6',
  },
  toggleChipText: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 10,
    fontWeight: 'bold',
  },
  toggleChipTextSale: {
    color: '#000',
  },
  toggleChipTextTrade: {
    color: '#fff',
  },
  tmdbToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  tmdbToggleText: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
  },
  tmdbBox: {
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: '#f59e0b44',
    borderRadius: 8,
    padding: 8,
    marginBottom: 10,
  },
  tmdbInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  tmdbInput: {
    flex: 1,
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 11,
    paddingVertical: 4,
  },
  tmdbResultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderTopWidth: 1,
    borderTopColor: '#222',
  },
  tmdbThumb: {
    width: 28,
    height: 42,
    borderRadius: 4,
    backgroundColor: '#262626',
  },
  tmdbThumbEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  tmdbResultTitle: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 11,
    fontWeight: 'bold',
  },
  tmdbResultMeta: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 9,
  },
  linkedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 8,
    padding: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(245, 158, 11, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.3)',
  },
  linkedPoster: {
    width: 28,
    height: 42,
    borderRadius: 4,
  },
  linkedTitle: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
  },
  linkedSub: {
    color: '#a3a3a3',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    marginTop: 2,
  },
  lotSection: {
    marginTop: 10,
    padding: 10,
    borderRadius: 8,
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: '#f59e0b33',
  },
  lotSectionTitle: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
    letterSpacing: 1,
    marginBottom: 8,
  },
  lotInputRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  lotInput: {
    flex: 1,
    backgroundColor: '#1c1c1c',
    borderWidth: 1,
    borderColor: '#2a2a2a',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 11,
  },
  lotAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#f59e0b',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 6,
  },
  lotAddBtnText: {
    color: '#000',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
  },
  lotChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
  },
  lotChipItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#1f1f1f',
    borderWidth: 1,
    borderColor: '#333',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    maxWidth: '100%',
  },
  lotChipItemText: {
    color: '#e5e5e5',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    flexShrink: 1,
  },
  photoRow: {
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 4,
  },
  photoThumbWrap: {
    position: 'relative',
    width: 78,
    height: 98,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#333',
  },
  photoThumb: {
    width: '100%',
    height: '100%',
  },
  photoRemoveBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.8)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addPhotoBtn: {
    width: 78,
    height: 98,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#f59e0b66',
    backgroundColor: '#171717',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  addPhotoText: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
  },
  platformPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 4,
    borderWidth: 1,
  },
  platformPillText: {
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
    padding: 10,
    borderRadius: 8,
    backgroundColor: 'rgba(127, 29, 29, 0.35)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.5)',
  },
  errorText: {
    flex: 1,
    color: '#fca5a5',
    fontFamily: 'SpaceMono',
    fontSize: 10,
    lineHeight: 14,
  },
  footerActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: '#1f1f1f',
    borderWidth: 1,
    borderColor: '#333',
    alignItems: 'center',
  },
  cancelBtnText: {
    color: '#a3a3a3',
    fontFamily: 'SpaceMono',
    fontSize: 11,
    fontWeight: 'bold',
  },
  submitBtn: {
    flex: 1.5,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: '#f59e0b',
    alignItems: 'center',
  },
  submitBtnText: {
    color: '#000',
    fontFamily: 'SpaceMono',
    fontSize: 11,
    fontWeight: 'bold',
  },
});
