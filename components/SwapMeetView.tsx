import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Slider from '@react-native-community/slider';
import * as Haptics from 'expo-haptics';
import { useAuth } from '@/context/AuthContext';
import { useSound } from '@/context/SoundContext';
import { usePersistedState } from '@/hooks/usePersistedState';
import { CreateListingModal } from '@/components/CreateListingModal';
import {
  useDeleteMarketplaceListing,
  useMarketplaceListings,
  useUpdateMarketplaceListing,
} from '@/hooks/useMarketplace';
import {
  FORMAT_COLORS,
  LISTING_FORMATS,
  PLATFORM_META,
  formatListingPrice,
  getListingGroupKey,
  getListingPrimaryImage,
  getOptimizedListingImageUrl,
  type MarketplaceListing,
  type TrustedMarketplacePlatform,
} from '@/lib/marketplace';

interface GroupedMarketplaceTitle {
  id: string;
  title: string;
  mediaType: 'movie' | 'tv' | 'lot';
  tmdbId: number | null;
  posterUrl: string | null;
  releaseYear: string;
  minPrice: number | null;
  maxPrice: number | null;
  hasTrade: boolean;
  formats: string[];
  platforms: TrustedMarketplacePlatform[];
  listings: MarketplaceListing[];
}

export function SwapMeetView({
  selectedSwapTitleKey,
  setSelectedSwapTitleKey,
  scrollEnabled = true,
  sellerId = null,
  sellerName = null,
  onClearSeller,
}: {
  selectedSwapTitleKey?: string | null;
  setSelectedSwapTitleKey?: (key: string | null) => void;
  scrollEnabled?: boolean;
  sellerId?: string | null;
  sellerName?: string | null;
  onClearSeller?: () => void;
}) {
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  const isDesktop = Platform.OS === 'web' && windowWidth >= 768;
  const { userId: currentUserId } = useAuth();
  const { playSound } = useSound();

  const [viewMode, setViewMode] = useState<'feed' | 'by-title'>('feed');
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'sale' | 'trade' | 'mine'>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'movie' | 'tv' | 'lot'>('all');
  const [formatFilter, setFormatFilter] = useState<string>('ALL');
  const [platformFilter, setPlatformFilter] = useState<'ALL' | TrustedMarketplacePlatform>('ALL');
  const [sortBy, setSortBy] = useState<'newest' | 'price_asc' | 'price_desc' | 'title'>('newest');
  const [showFilters, setShowFilters] = useState(false);

  const maxGridCols = isDesktop ? 8 : 4;
  const [gridColumns, setGridColumns, columnsHydrated] = usePersistedState<number>(
    'swapmeet_numColumns',
    isDesktop ? 4 : 2
  );
  const [isSliderLocked, setIsSliderLocked] = usePersistedState<boolean>(
    'swapmeet_slider_locked',
    false
  );
  const resolvedColumns = Math.max(1, Math.min(maxGridCols, gridColumns || (isDesktop ? 4 : 2)));
  const activeSecondaryFilterCount =
    (categoryFilter !== 'all' ? 1 : 0) +
    (formatFilter !== 'ALL' ? 1 : 0) +
    (platformFilter !== 'ALL' ? 1 : 0);

  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [editingListing, setEditingListing] = useState<MarketplaceListing | null>(null);
  const [selectedListing, setSelectedListing] = useState<MarketplaceListing | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<GroupedMarketplaceTitle | null>(null);

  const [activeSellerId, setActiveSellerId] = useState<string | null>(sellerId);
  const [activeSellerName, setActiveSellerName] = useState<string | null>(sellerName);

  useEffect(() => {
    setActiveSellerId(sellerId ?? null);
    setActiveSellerName(sellerName ?? null);
  }, [sellerId, sellerName]);

  // Include sold items when viewing "MY LISTINGS" so sellers can relist or clean up
  const {
    data: listings = [],
    isLoading,
    isRefetching,
    refetch,
  } = useMarketplaceListings({
    userId: activeSellerId || undefined,
    includeSold: typeFilter === 'mine',
  });

  const updateListing = useUpdateMarketplaceListing(currentUserId);
  const deleteListing = useDeleteMarketplaceListing(currentUserId);

  const filteredListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matched = listings.filter((item) => {
      if (activeSellerId && item.user_id !== activeSellerId) {
        return false;
      }

      if (typeFilter === 'mine') {
        if (!currentUserId || item.user_id !== currentUserId) return false;
      } else {
        if (item.status !== 'active') return false;
        if (typeFilter === 'sale' && !item.for_sale) return false;
        if (typeFilter === 'trade' && !item.for_trade) return false;
      }

      if (categoryFilter !== 'all' && item.media_type !== categoryFilter) {
        return false;
      }

      if (formatFilter !== 'ALL' && item.format.toLowerCase() !== formatFilter.toLowerCase()) {
        return false;
      }

      if (platformFilter !== 'ALL' && item.platform !== platformFilter) {
        return false;
      }

      if (q) {
        const hay = [
          item.title,
          item.edition,
          item.condition,
          item.description,
          item.format,
          item.platform,
          item.profiles?.username,
          ...(item.lot_titles || []),
          ...(item.looking_for || []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    return [...matched].sort((a, b) => {
      if (sortBy === 'price_asc') {
        const pa = a.for_sale && a.price !== null ? a.price : Number.POSITIVE_INFINITY;
        const pb = b.for_sale && b.price !== null ? b.price : Number.POSITIVE_INFINITY;
        return pa - pb;
      }
      if (sortBy === 'price_desc') {
        const pa = a.for_sale && a.price !== null ? a.price : -1;
        const pb = b.for_sale && b.price !== null ? b.price : -1;
        return pb - pa;
      }
      if (sortBy === 'title') {
        return a.title.localeCompare(b.title);
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }, [listings, searchQuery, typeFilter, categoryFilter, formatFilter, platformFilter, sortBy, currentUserId, activeSellerId]);

  const groupedTitles = useMemo<GroupedMarketplaceTitle[]>(() => {
    const map: Record<string, GroupedMarketplaceTitle> = {};

    filteredListings.forEach((item) => {
      const key = getListingGroupKey(item);
      if (!map[key]) {
        map[key] = {
          id: key,
          title: item.title,
          mediaType: item.media_type,
          tmdbId: item.tmdb_id,
          posterUrl: getListingPrimaryImage(item, 'w300'),
          releaseYear: item.release_year || '',
          minPrice: null,
          maxPrice: null,
          hasTrade: false,
          formats: [],
          platforms: [],
          listings: [],
        };
      }

      const g = map[key];
      g.listings.push(item);

      if (!g.posterUrl) {
        g.posterUrl = getListingPrimaryImage(item, 'w300');
      }
      if (item.for_sale && item.price !== null && item.price !== undefined) {
        if (g.minPrice === null || item.price < g.minPrice) g.minPrice = item.price;
        if (g.maxPrice === null || item.price > g.maxPrice) g.maxPrice = item.price;
      }
      if (item.for_trade) g.hasTrade = true;
      if (!g.formats.includes(item.format)) g.formats.push(item.format);
      if (item.platform && !g.platforms.includes(item.platform)) g.platforms.push(item.platform);
    });

    return Object.values(map);
  }, [filteredListings]);

  // Pre-select a listing or group when navigated from Community preview
  useEffect(() => {
    if (!selectedSwapTitleKey || listings.length === 0) return;

    const directListing = listings.find((l) => l.id === selectedSwapTitleKey);
    if (directListing) {
      setSelectedListing(directListing);
      setSelectedSwapTitleKey?.(null);
      return;
    }

    const groupMatch = groupedTitles.find((g) => g.id === selectedSwapTitleKey);
    if (groupMatch) {
      if (groupMatch.listings.length === 1) {
        setSelectedListing(groupMatch.listings[0]);
      } else {
        setSelectedGroup(groupMatch);
      }
      setSelectedSwapTitleKey?.(null);
    }
  }, [selectedSwapTitleKey, listings, groupedTitles, setSelectedSwapTitleKey]);

  // Keep open modals in sync with refreshed listings
  useEffect(() => {
    if (selectedListing) {
      const updated = listings.find((l) => l.id === selectedListing.id);
      if (updated) setSelectedListing(updated);
    }
    if (selectedGroup) {
      const updatedGroup = groupedTitles.find((g) => g.id === selectedGroup.id);
      if (updatedGroup) setSelectedGroup(updatedGroup);
      else setSelectedGroup(null);
    }
  }, [listings, groupedTitles]);

  const handleOpenExternalUrl = async (url?: string | null) => {
    if (!url) return;
    playSound('click');
    try {
      await Linking.openURL(url);
    } catch {
      if (Platform.OS === 'web') {
        window.open(url, '_blank', 'noopener,noreferrer');
      } else {
        Alert.alert('Unable to open link', 'Could not open the external marketplace link.');
      }
    }
  };

  const handleContactSeller = (item: MarketplaceListing) => {
    playSound('click');
    const prefillMessage = item.for_trade
      ? `Hey @${item.profiles?.username || 'member'}, I saw your "${item.title}" (${item.format}) up for trade in The Swap Meet. Want to set up a trade?`
      : `Hey @${item.profiles?.username || 'member'}, I saw your "${item.title}" (${item.format}) listed in The Swap Meet for ${formatListingPrice(item.price)}. Is it still available?`;

    setSelectedListing(null);
    setSelectedGroup(null);
    router.push({
      pathname: `/(tabs)/profile/chat/${item.user_id}` as any,
      params: { prefill: prefillMessage },
    });
  };

  const handleToggleSold = async (item: MarketplaceListing) => {
    const nextStatus = item.status === 'sold' ? 'active' : 'sold';
    try {
      await updateListing.mutateAsync({ id: item.id, status: nextStatus });
      if (nextStatus === 'sold' && typeFilter !== 'mine') {
        setSelectedListing(null);
      }
    } catch (e: any) {
      const msg = e?.message || 'Failed to update listing status.';
      if (Platform.OS === 'web') window.alert(msg);
      else Alert.alert('Error', msg);
    }
  };

  const handleDeleteListing = (item: MarketplaceListing) => {
    const runDelete = async () => {
      try {
        await deleteListing.mutateAsync({ id: item.id, image_urls: item.image_urls });
        setSelectedListing(null);
      } catch (e: any) {
        const msg = e?.message || 'Failed to delete listing.';
        if (Platform.OS === 'web') window.alert(msg);
        else Alert.alert('Error', msg);
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm(`Delete "${item.title}" from The Swap Meet?`)) {
        runDelete();
      }
      return;
    }

    Alert.alert('Delete Listing?', `Remove "${item.title}" from The Swap Meet?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: runDelete },
    ]);
  };

  const handleOpenCreate = () => {
    playSound('click');
    if (!currentUserId) {
      const msg = 'Please sign in to post a listing to The Swap Meet.';
      if (Platform.OS === 'web') window.alert(msg);
      else Alert.alert('Sign In Required', msg);
      return;
    }
    setEditingListing(null);
    setCreateModalVisible(true);
  };

  const handleOpenEdit = (item: MarketplaceListing) => {
    playSound('click');
    setSelectedListing(null);
    setSelectedGroup(null);
    setEditingListing(item);
    setCreateModalVisible(true);
  };

  const renderFeedCard = ({ item }: { item: MarketplaceListing }) => {
    const imageUrl = getListingPrimaryImage(item, 'w300');
    const platformInfo = item.platform ? PLATFORM_META[item.platform] : null;
    const formatColor = FORMAT_COLORS[item.format] || '#737373';
    const isSold = item.status === 'sold';
    const isSingleCol = resolvedColumns === 1;
    const isCompactGrid = resolvedColumns >= 5;
    const cardMaxWidth = isSingleCol ? '100%' : `${100 / resolvedColumns - 0.8}%`;

    if (isSingleCol) {
      return (
        <Pressable
          onPress={() => {
            playSound('click');
            setSelectedListing(item);
          }}
          style={[styles.singleColCard, isSold && { opacity: 0.6 }]}
        >
          <View style={styles.singleColImageBox}>
            {imageUrl ? (
              <Image source={{ uri: imageUrl }} style={styles.feedImage} contentFit="cover" cachePolicy="memory-disk" />
            ) : (
              <View style={styles.placeholderPoster}>
                <Ionicons name="videocam-outline" size={24} color="#404040" />
                <Text style={styles.placeholderText}>{item.format}</Text>
              </View>
            )}
            {isSold && (
              <View style={styles.soldOverlay}>
                <Text style={styles.soldOverlayText}>SOLD</Text>
              </View>
            )}
          </View>

          <View style={styles.singleColBody}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <View style={[styles.formatChip, { backgroundColor: formatColor }]}>
                <Text style={styles.formatChipText}>
                  {item.format === 'BluRay' ? 'BLU-RAY' : item.format.toUpperCase()}
                </Text>
              </View>
              {item.media_type === 'lot' && (
                <View style={styles.lotChip}>
                  <Text style={styles.lotChipText}>
                    {item.lot_titles && item.lot_titles.length > 0
                      ? `LOT • ${item.lot_titles.length}`
                      : 'LOT'}
                  </Text>
                </View>
              )}
              {platformInfo && (
                <View
                  style={[
                    styles.platformBadge,
                    { backgroundColor: platformInfo.bg, borderColor: platformInfo.border },
                  ]}
                >
                  <Text style={[styles.platformBadgeText, { color: platformInfo.color }]}>
                    {platformInfo.shortLabel}
                  </Text>
                </View>
              )}
            </View>

            <Text style={styles.singleColTitle} numberOfLines={2}>
              {item.title}
            </Text>

            <Text style={styles.feedConditionText} numberOfLines={1}>
              {item.condition || item.edition || 'Physical Copy'}
            </Text>

            <View style={styles.singleColFooter}>
              <View style={styles.sellerMiniRow}>
                {item.profiles?.avatar_url ? (
                  <Image source={{ uri: item.profiles.avatar_url }} style={styles.sellerMiniAvatar} />
                ) : (
                  <View style={styles.sellerMiniAvatarEmpty}>
                    <Ionicons name="person" size={9} color="#737373" />
                  </View>
                )}
                <Text style={styles.sellerMiniName} numberOfLines={1}>
                  @{item.profiles?.username || 'member'}
                </Text>
              </View>

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {item.for_trade && (
                  <View style={styles.tradeBadgeSmall}>
                    <Text style={styles.tradeBadgeTextSmall}>TRADE</Text>
                  </View>
                )}
                {item.for_sale && item.price !== null && (
                  <View style={styles.pricePill}>
                    <Text style={styles.pricePillText}>{formatListingPrice(item.price)}</Text>
                  </View>
                )}
              </View>
            </View>
          </View>
        </Pressable>
      );
    }

    return (
      <Pressable
        onPress={() => {
          playSound('click');
          setSelectedListing(item);
        }}
        style={[
          styles.feedCard,
          { flex: 1, maxWidth: cardMaxWidth as any },
          isSold && { opacity: 0.6 },
        ]}
      >
        <View style={styles.feedImageBox}>
          {imageUrl ? (
            <Image source={{ uri: imageUrl }} style={styles.feedImage} contentFit="cover" cachePolicy="memory-disk" />
          ) : (
            <View style={styles.placeholderPoster}>
              <Ionicons name="videocam-outline" size={28} color="#404040" />
              <Text style={styles.placeholderText}>{item.format}</Text>
            </View>
          )}

          {/* Top-left badges */}
          <View style={styles.cardTopBadges}>
            <View style={[styles.formatChip, { backgroundColor: formatColor }]}>
              <Text style={styles.formatChipText}>
                {item.format === 'BluRay' ? 'BLU-RAY' : item.format.toUpperCase()}
              </Text>
            </View>
            {item.media_type === 'lot' && (
              <View style={styles.lotChip}>
                <Text style={styles.lotChipText}>
                  {item.lot_titles && item.lot_titles.length > 0
                    ? `LOT • ${item.lot_titles.length}`
                    : 'LOT'}
                </Text>
              </View>
            )}
          </View>

          {/* Sold overlay */}
          {isSold && (
            <View style={styles.soldOverlay}>
              <Text style={styles.soldOverlayText}>SOLD</Text>
            </View>
          )}

          {/* Bottom price / trade bar */}
          <View style={styles.cardBottomBadges}>
            {item.for_sale && item.price !== null && (
              <View style={[styles.pricePill, isCompactGrid && { paddingHorizontal: 6, paddingVertical: 2 }]}>
                <Text
                  style={[
                    styles.pricePillText,
                    isCompactGrid && { fontSize: resolvedColumns >= 7 ? 10 : 12 },
                  ]}
                >
                  {formatListingPrice(item.price)}
                </Text>
              </View>
            )}
            {item.for_trade && (
              <View style={styles.tradeBadgeSmall}>
                <Text style={styles.tradeBadgeTextSmall}>TRADE</Text>
              </View>
            )}
          </View>
        </View>

        <View style={styles.feedCardBody}>
          <Text style={styles.feedCardTitle} numberOfLines={2}>
            {item.title}
          </Text>

          <View style={styles.feedMetaRow}>
            {item.media_type === 'lot' && item.lot_titles && item.lot_titles.length > 0 ? (
              <Text style={styles.feedLotPreview} numberOfLines={1}>
                {item.lot_titles.slice(0, 2).join(', ')}
                {item.lot_titles.length > 2 ? ` +${item.lot_titles.length - 2} more` : ''}
              </Text>
            ) : item.for_trade && item.looking_for && item.looking_for.length > 0 ? (
              <Text style={styles.feedIsoPreview} numberOfLines={1}>
                ISO: {item.looking_for.slice(0, 2).join(', ')}
                {item.looking_for.length > 2 ? ` +${item.looking_for.length - 2}` : ''}
              </Text>
            ) : item.condition ? (
              <Text style={styles.feedConditionText} numberOfLines={1}>
                {item.condition}
              </Text>
            ) : (
              <Text style={styles.feedConditionText} numberOfLines={1}>
                {item.edition || 'Physical Copy'}
              </Text>
            )}
          </View>

          <View style={styles.feedCardFooter}>
            <View style={styles.sellerMiniRow}>
              {item.profiles?.avatar_url ? (
                <Image source={{ uri: item.profiles.avatar_url }} style={styles.sellerMiniAvatar} />
              ) : (
                <View style={styles.sellerMiniAvatarEmpty}>
                  <Ionicons name="person" size={9} color="#737373" />
                </View>
              )}
              <Text style={styles.sellerMiniName} numberOfLines={1}>
                @{item.profiles?.username || 'member'}
              </Text>
            </View>

            {platformInfo && (
              <View
                style={[
                  styles.platformBadge,
                  { backgroundColor: platformInfo.bg, borderColor: platformInfo.border },
                ]}
              >
                <Text style={[styles.platformBadgeText, { color: platformInfo.color }]}>
                  {platformInfo.shortLabel}
                </Text>
              </View>
            )}
          </View>

          {currentUserId === item.user_id && typeFilter === 'mine' && (
            <View style={styles.cardOwnerBar}>
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  handleToggleSold(item);
                }}
                style={styles.cardOwnerBtn}
              >
                <Ionicons
                  name={isSold ? 'refresh' : 'checkmark-done'}
                  size={11}
                  color="#10b981"
                />
                <Text style={[styles.cardOwnerBtnText, { color: '#10b981' }]}>
                  {isSold ? 'RELIST' : 'SOLD'}
                </Text>
              </Pressable>
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  handleOpenEdit(item);
                }}
                style={styles.cardOwnerBtn}
              >
                <Ionicons name="pencil" size={11} color="#f59e0b" />
              </Pressable>
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  handleDeleteListing(item);
                }}
                style={[styles.cardOwnerBtn, { borderColor: '#7f1d1d' }]}
              >
                <Ionicons name="trash-outline" size={11} color="#f87171" />
              </Pressable>
            </View>
          )}
        </View>
      </Pressable>
    );
  };

  const renderGroupCard = ({ item }: { item: GroupedMarketplaceTitle }) => {
    let priceLabel = '';
    if (item.minPrice !== null) {
      priceLabel =
        item.minPrice === item.maxPrice
          ? formatListingPrice(item.minPrice)
          : `${formatListingPrice(item.minPrice)} - ${formatListingPrice(item.maxPrice)}`;
    }

    return (
      <Pressable
        onPress={() => {
          playSound('click');
          if (item.listings.length === 1) {
            setSelectedListing(item.listings[0]);
          } else {
            setSelectedGroup(item);
          }
        }}
        style={styles.groupCard}
      >
        <View style={styles.groupPosterBox}>
          {item.posterUrl ? (
            <Image source={{ uri: item.posterUrl }} style={styles.groupPoster} />
          ) : (
            <View style={styles.placeholderPoster}>
              <Ionicons name="film-outline" size={22} color="#525252" />
            </View>
          )}
        </View>

        <View style={styles.groupDetails}>
          <View>
            <View style={styles.titleRow}>
              <Text style={styles.groupTitle} numberOfLines={1}>
                {item.title}
              </Text>
              {!!item.releaseYear && <Text style={styles.yearText}>({item.releaseYear})</Text>}
            </View>

            <View style={styles.formatRow}>
              {item.formats.map((fmt) => (
                <View
                  key={fmt}
                  style={[styles.formatChip, { backgroundColor: FORMAT_COLORS[fmt] || '#737373' }]}
                >
                  <Text style={styles.formatChipText}>
                    {fmt === 'BluRay' ? 'BLU-RAY' : fmt.toUpperCase()}
                  </Text>
                </View>
              ))}
              {item.platforms.map((plat) => (
                <View
                  key={plat}
                  style={[
                    styles.platformBadge,
                    {
                      backgroundColor: PLATFORM_META[plat].bg,
                      borderColor: PLATFORM_META[plat].border,
                    },
                  ]}
                >
                  <Text style={[styles.platformBadgeText, { color: PLATFORM_META[plat].color }]}>
                    {PLATFORM_META[plat].shortLabel}
                  </Text>
                </View>
              ))}
            </View>
          </View>

          <View style={styles.groupFooter}>
            <View style={styles.listingsCountRow}>
              <Ionicons name="copy-outline" size={11} color="#737373" />
              <Text style={styles.listingsCountText}>
                {item.listings.length} {item.listings.length === 1 ? 'listing' : 'listings'}
              </Text>
            </View>
            <View style={styles.priceContainer}>
              {priceLabel !== '' && <Text style={styles.minPriceText}>{priceLabel}</Text>}
              {item.hasTrade && (
                <View style={styles.tradeBadgeSmall}>
                  <Text style={styles.tradeBadgeTextSmall}>TRADE</Text>
                </View>
              )}
            </View>
          </View>
        </View>
      </Pressable>
    );
  };

  const renderListingModal = () => {
    if (!selectedListing) return null;
    const isOwner = currentUserId === selectedListing.user_id;
    const photos =
      selectedListing.image_urls && selectedListing.image_urls.length > 0
        ? selectedListing.image_urls
        : selectedListing.poster_path
          ? [getListingPrimaryImage(selectedListing, 'w500')!]
          : [];
    const platformInfo = selectedListing.platform ? PLATFORM_META[selectedListing.platform] : null;

    return (
      <Modal
        visible={!!selectedListing}
        animationType="slide"
        transparent
        onRequestClose={() => setSelectedListing(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalTopBar}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View
                  style={[
                    styles.formatChip,
                    { backgroundColor: FORMAT_COLORS[selectedListing.format] || '#737373' },
                  ]}
                >
                  <Text style={styles.formatChipText}>
                    {selectedListing.format === 'BluRay'
                      ? 'BLU-RAY'
                      : selectedListing.format.toUpperCase()}
                  </Text>
                </View>
                {selectedListing.status === 'sold' && (
                  <View style={styles.soldChip}>
                    <Text style={styles.soldChipText}>SOLD</Text>
                  </View>
                )}
              </View>
              <Pressable onPress={() => setSelectedListing(null)} style={styles.closeBtn}>
                <Ionicons name="close" size={18} color="#fff" />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ padding: 16, paddingBottom: 24 }}
            >
              {/* Photo Carousel */}
              {photos.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 10, marginBottom: 14 }}
                >
                  {photos.map((url, idx) => (
                    <Image
                      key={`${url}-${idx}`}
                      source={{ uri: getOptimizedListingImageUrl(url, 800) || url }}
                      style={styles.detailPhoto}
                      contentFit="cover"
                      cachePolicy="memory-disk"
                    />
                  ))}
                </ScrollView>
              )}

              <Text style={styles.detailTitle}>
                {selectedListing.title}
                {selectedListing.release_year ? ` (${selectedListing.release_year})` : ''}
              </Text>

              {/* Price & Trade Badges */}
              <View style={styles.detailBadgesRow}>
                {selectedListing.for_sale && selectedListing.price !== null && (
                  <Text style={styles.detailPrice}>
                    {formatListingPrice(selectedListing.price)}
                  </Text>
                )}
                {selectedListing.for_trade && (
                  <View style={styles.tradeBadgeLarge}>
                    <Text style={styles.tradeBadgeTextLarge}>OPEN TO TRADES</Text>
                  </View>
                )}
                {platformInfo && (
                  <View
                    style={[
                      styles.platformBadge,
                      { backgroundColor: platformInfo.bg, borderColor: platformInfo.border },
                    ]}
                  >
                    <Text style={[styles.platformBadgeText, { color: platformInfo.color }]}>
                      {platformInfo.label.toUpperCase()}
                    </Text>
                  </View>
                )}
              </View>

              {/* Condition / Edition Metadata */}
              {(selectedListing.condition || selectedListing.edition) && (
                <View style={styles.metaGrid}>
                  {selectedListing.condition && (
                    <View style={styles.metaItem}>
                      <Text style={styles.metaLabel}>CONDITION</Text>
                      <Text style={styles.metaValue}>{selectedListing.condition}</Text>
                    </View>
                  )}
                  {selectedListing.edition && (
                    <View style={styles.metaItem}>
                      <Text style={styles.metaLabel}>EDITION</Text>
                      <Text style={styles.metaValue}>{selectedListing.edition}</Text>
                    </View>
                  )}
                </View>
              )}

              {selectedListing.media_type === 'lot' &&
                selectedListing.lot_titles &&
                selectedListing.lot_titles.length > 0 && (
                  <View style={styles.lotTitlesBox}>
                    <Text style={styles.metaLabel}>
                      INCLUDED IN THIS LOT ({selectedListing.lot_titles.length})
                    </Text>
                    <View style={styles.lotTitlesWrap}>
                      {selectedListing.lot_titles.map((lt, idx) => (
                        <View key={`${lt}-${idx}`} style={styles.lotTitleBadge}>
                          <Ionicons name="film-outline" size={10} color="#f59e0b" />
                          <Text style={styles.lotTitleBadgeText}>{lt}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                )}

              {selectedListing.for_trade &&
                selectedListing.looking_for &&
                selectedListing.looking_for.length > 0 && (
                  <View style={styles.isoBox}>
                    <Text style={styles.isoBoxLabel}>
                      LOOKING FOR IN TRADE / ISO ({selectedListing.looking_for.length})
                    </Text>
                    <View style={styles.lotTitlesWrap}>
                      {selectedListing.looking_for.map((wanted, idx) => (
                        <View key={`${wanted}-${idx}`} style={styles.isoChip}>
                          <Ionicons name="swap-horizontal" size={10} color="#60a5fa" />
                          <Text style={styles.isoChipText}>{wanted}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                )}

              {selectedListing.description && (
                <View style={styles.descriptionBox}>
                  <Text style={styles.metaLabel}>SELLER NOTES</Text>
                  <Text style={styles.descriptionText}>{selectedListing.description}</Text>
                </View>
              )}

              {/* Seller Card */}
              <Pressable
                onPress={() => {
                  setSelectedListing(null);
                  router.push(`/profile/${selectedListing.user_id}` as any);
                }}
                style={styles.sellerCard}
              >
                {selectedListing.profiles?.avatar_url ? (
                  <Image
                    source={{ uri: selectedListing.profiles.avatar_url }}
                    style={styles.sellerAvatar}
                  />
                ) : (
                  <View style={styles.sellerAvatarEmpty}>
                    <Ionicons name="person" size={14} color="#737373" />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.sellerName}>
                    @{selectedListing.profiles?.username || 'member'}
                  </Text>
                  <Text style={styles.sellerDate}>
                    Posted {new Date(selectedListing.created_at).toLocaleDateString()}
                  </Text>
                </View>
                <Text style={styles.viewProfileLink}>VIEW PROFILE →</Text>
              </Pressable>

              {/* Primary Off-App Purchase CTA */}
              {selectedListing.external_url && selectedListing.status === 'active' && (
                <View style={{ marginTop: 14 }}>
                  <Pressable
                    onPress={() => handleOpenExternalUrl(selectedListing.external_url)}
                    style={[
                      styles.buyExternalBtn,
                      platformInfo && { backgroundColor: platformInfo.color },
                    ]}
                  >
                    <Ionicons name="open-outline" size={16} color="#000" />
                    <Text style={styles.buyExternalBtnText}>
                      BUY ON {platformInfo ? platformInfo.shortLabel : 'MARKETPLACE'}
                    </Text>
                  </Pressable>
                  <Text style={styles.offAppNote}>
                    Opens verified {platformInfo?.label || 'marketplace'} listing in your browser. All
                    purchases are completed off-app.
                  </Text>
                </View>
              )}

              {/* Trade / Contact CTA (for non-owners) */}
              {!isOwner && selectedListing.status === 'active' && (
                selectedListing.for_trade ? (
                  <Pressable
                    onPress={() => handleContactSeller(selectedListing)}
                    style={styles.tradeCtaBtn}
                  >
                    <Ionicons name="swap-horizontal" size={16} color="#fff" />
                    <Text style={styles.tradeCtaBtnText}>
                      MESSAGE USER TO SET UP TRADE
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() => handleContactSeller(selectedListing)}
                    style={styles.messageSellerBtn}
                  >
                    <Ionicons name="chatbubble-outline" size={14} color="#f59e0b" />
                    <Text style={styles.messageSellerBtnText}>MESSAGE SELLER</Text>
                  </Pressable>
                )
              )}

              {/* Owner Controls */}
              {isOwner && (
                <View style={styles.ownerActionsRow}>
                  <Pressable
                    onPress={() => handleOpenEdit(selectedListing)}
                    style={styles.ownerActionBtn}
                  >
                    <Ionicons name="pencil" size={13} color="#f59e0b" />
                    <Text style={styles.ownerActionText}>EDIT</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => handleToggleSold(selectedListing)}
                    style={styles.ownerActionBtn}
                  >
                    <Ionicons
                      name={selectedListing.status === 'sold' ? 'refresh' : 'checkmark-done'}
                      size={13}
                      color="#10b981"
                    />
                    <Text style={[styles.ownerActionText, { color: '#10b981' }]}>
                      {selectedListing.status === 'sold' ? 'RELIST' : 'MARK SOLD'}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => handleDeleteListing(selectedListing)}
                    style={[styles.ownerActionBtn, { borderColor: '#7f1d1d' }]}
                  >
                    <Ionicons name="trash-outline" size={13} color="#f87171" />
                    <Text style={[styles.ownerActionText, { color: '#f87171' }]}>DELETE</Text>
                  </Pressable>
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    );
  };

  const renderGroupModal = () => {
    if (!selectedGroup) return null;
    return (
      <Modal
        visible={!!selectedGroup}
        animationType="slide"
        transparent
        onRequestClose={() => setSelectedGroup(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalTopBar}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={styles.groupModalTitle} numberOfLines={1}>
                  {selectedGroup.title}
                  {selectedGroup.releaseYear ? ` (${selectedGroup.releaseYear})` : ''}
                </Text>
                <Text style={styles.groupModalSub}>
                  {selectedGroup.listings.length} COPIES AVAILABLE IN THE BIN
                </Text>
              </View>
              <Pressable onPress={() => setSelectedGroup(null)} style={styles.closeBtn}>
                <Ionicons name="close" size={18} color="#fff" />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ padding: 14, gap: 10 }}
            >
              {selectedGroup.listings.map((item) => {
                const thumb = getListingPrimaryImage(item, 'w200');
                const platformInfo = item.platform ? PLATFORM_META[item.platform] : null;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => {
                      setSelectedGroup(null);
                      setSelectedListing(item);
                    }}
                    style={styles.groupListingRow}
                  >
                    {thumb ? (
                      <Image source={{ uri: thumb }} style={styles.groupListingThumb} />
                    ) : (
                      <View style={[styles.groupListingThumb, styles.placeholderPoster]}>
                        <Ionicons name="film-outline" size={16} color="#525252" />
                      </View>
                    )}
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <View
                          style={[
                            styles.formatChip,
                            { backgroundColor: FORMAT_COLORS[item.format] || '#737373' },
                          ]}
                        >
                          <Text style={styles.formatChipText}>
                            {item.format === 'BluRay' ? 'BLU-RAY' : item.format.toUpperCase()}
                          </Text>
                        </View>
                        {item.condition && (
                          <Text style={styles.groupListingCond}>{item.condition}</Text>
                        )}
                        {platformInfo && (
                          <View
                            style={[
                              styles.platformBadge,
                              { backgroundColor: platformInfo.bg, borderColor: platformInfo.border },
                            ]}
                          >
                            <Text style={[styles.platformBadgeText, { color: platformInfo.color }]}>
                              {platformInfo.shortLabel}
                            </Text>
                          </View>
                        )}
                      </View>
                      {item.edition && (
                        <Text style={styles.groupListingEdition} numberOfLines={1}>
                          {item.edition}
                        </Text>
                      )}
                      <Text style={styles.groupListingSeller}>
                        @{item.profiles?.username || 'member'}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 4 }}>
                      {item.for_sale && item.price !== null && (
                        <Text style={styles.minPriceText}>{formatListingPrice(item.price)}</Text>
                      )}
                      {item.for_trade && (
                        <View style={styles.tradeBadgeSmall}>
                          <Text style={styles.tradeBadgeTextSmall}>TRADE</Text>
                        </View>
                      )}
                      <Ionicons name="chevron-forward" size={14} color="#525252" />
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    );
  };

  const numColumns = viewMode === 'feed' ? resolvedColumns : 1;

  return (
    <View style={[styles.container, isDesktop && styles.containerDesktop]}>
      {/* Top Banner & Post Button */}
      <View style={styles.topHeader}>
        <View style={{ flex: 1, marginRight: 10 }}>
          <Text style={styles.hubTitle}>THE SWAP MEET</Text>
          <Text style={styles.hubSubtitle}>
            OFF-APP MARKETPLACE • EBAY • MERCARI • VINTED • WHATNOT
          </Text>
        </View>
        <Pressable onPress={handleOpenCreate} style={styles.postBtn}>
          <Ionicons name="add-circle" size={15} color="#000" />
          <Text style={styles.postBtnText}>POST LISTING</Text>
        </Pressable>
      </View>

      {/* Clean Primary Nav / Search Bar */}
      <View style={styles.navToolbar}>
        {/* Primary Scope Tabs + View Mode + Filters Toggle */}
        <View style={styles.navTopRow}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.primaryTabsRow}
            style={{ flexShrink: 1 }}
          >
            {(
              [
                { id: 'all', label: 'ALL' },
                { id: 'sale', label: 'FOR SALE' },
                { id: 'trade', label: 'FOR TRADE' },
                ...(currentUserId ? [{ id: 'mine', label: 'MY LISTINGS' }] : []),
              ] as const
            ).map((tab) => (
              <Pressable
                key={tab.id}
                onPress={() => {
                  playSound('click');
                  setTypeFilter(tab.id as any);
                }}
                style={[styles.primaryTabPill, typeFilter === tab.id && styles.primaryTabPillActive]}
              >
                <Text
                  style={[
                    styles.primaryTabText,
                    typeFilter === tab.id && styles.primaryTabTextActive,
                  ]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          <View style={styles.navRightControls}>
            <Pressable
              onPress={() => {
                playSound('click');
                setShowFilters((prev) => !prev);
              }}
              style={[
                styles.filtersToggleBtn,
                (showFilters || activeSecondaryFilterCount > 0) && styles.filtersToggleBtnActive,
              ]}
            >
              <Ionicons
                name="options-outline"
                size={13}
                color={showFilters || activeSecondaryFilterCount > 0 ? '#000' : '#a3a3a3'}
              />
              <Text
                style={[
                  styles.filtersToggleText,
                  (showFilters || activeSecondaryFilterCount > 0) && styles.filtersToggleTextActive,
                ]}
              >
                FILTERS{activeSecondaryFilterCount > 0 ? ` (${activeSecondaryFilterCount})` : ''}
              </Text>
            </Pressable>

            <View style={styles.viewToggle}>
              <Pressable
                onPress={() => {
                  playSound('click');
                  setViewMode('feed');
                }}
                style={[styles.viewToggleBtn, viewMode === 'feed' && styles.viewToggleBtnActive]}
              >
                <Text
                  style={[styles.viewToggleText, viewMode === 'feed' && styles.viewToggleTextActive]}
                >
                  GRID
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  playSound('click');
                  setViewMode('by-title');
                }}
                style={[styles.viewToggleBtn, viewMode === 'by-title' && styles.viewToggleBtnActive]}
              >
                <Text
                  style={[
                    styles.viewToggleText,
                    viewMode === 'by-title' && styles.viewToggleTextActive,
                  ]}
                >
                  BY TITLE
                </Text>
              </Pressable>
            </View>
          </View>
        </View>

        {/* Search + Sort + Grid Slider Row */}
        <View style={[styles.navBottomRow, !isDesktop && { flexDirection: 'column', alignItems: 'stretch' }]}>
          <View style={[styles.searchBar, isDesktop && { maxWidth: 360 }]}>
            <Ionicons name="search" size={14} color="#737373" />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search tapes, movies, sellers..."
              placeholderTextColor="#525252"
              style={styles.searchInput}
            />
            {searchQuery.length > 0 && (
              <Pressable onPress={() => setSearchQuery('')}>
                <Ionicons name="close-circle" size={14} color="#737373" />
              </Pressable>
            )}
          </View>

          <View style={styles.sortAndSliderGroup}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.sortRowInline}
            >
              <Text style={styles.sortLabel}>SORT:</Text>
              {(
                [
                  { id: 'newest', label: 'NEWEST' },
                  { id: 'price_asc', label: 'PRICE ↑' },
                  { id: 'price_desc', label: 'PRICE ↓' },
                  { id: 'title', label: 'A–Z' },
                ] as const
              ).map((opt) => {
                const active = sortBy === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => {
                      playSound('click');
                      setSortBy(opt.id);
                    }}
                    style={[styles.sortChip, active && styles.sortChipActive]}
                  >
                    <Text style={[styles.sortChipText, active && styles.sortChipTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
              {(typeFilter !== 'all' ||
                categoryFilter !== 'all' ||
                formatFilter !== 'ALL' ||
                platformFilter !== 'ALL' ||
                searchQuery.trim().length > 0) && (
                <Pressable
                  onPress={() => {
                    playSound('click');
                    setTypeFilter('all');
                    setCategoryFilter('all');
                    setFormatFilter('ALL');
                    setPlatformFilter('ALL');
                    setSearchQuery('');
                    setSortBy('newest');
                  }}
                  style={styles.clearFiltersBtn}
                >
                  <Text style={styles.clearFiltersText}>RESET</Text>
                </Pressable>
              )}
            </ScrollView>

            {/* Grid Size Slider (like My Stacks / Collection) */}
            {viewMode === 'feed' && (
              <View style={styles.gridSliderBox}>
                <Ionicons name="grid-outline" size={12} color="#f59e0b" />
                <Text style={styles.gridSliderLabel}>
                  {resolvedColumns === 1 ? 'LIST' : `${resolvedColumns} COL`}
                </Text>
                <Slider
                  key={columnsHydrated ? 'swap-h' : 'swap-uh'}
                  style={{ width: isDesktop ? 120 : 100, height: 24 }}
                  minimumValue={1}
                  maximumValue={maxGridCols}
                  step={1}
                  value={resolvedColumns}
                  onValueChange={(val) => {
                    if (!isSliderLocked) {
                      setGridColumns(val);
                      if (Platform.OS !== 'web') {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      }
                    }
                  }}
                  minimumTrackTintColor={isSliderLocked ? '#666' : '#f59e0b'}
                  maximumTrackTintColor="#333"
                  thumbTintColor={isSliderLocked ? '#666' : '#f59e0b'}
                  disabled={isSliderLocked}
                />
                <Pressable
                  onPress={() => {
                    setIsSliderLocked(!isSliderLocked);
                    playSound('click');
                    if (Platform.OS !== 'web') {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    }
                  }}
                  style={[styles.sliderLockBtn, isSliderLocked && styles.sliderLockBtnActive]}
                  hitSlop={6}
                >
                  <Ionicons
                    name={isSliderLocked ? 'lock-closed' : 'lock-open-outline'}
                    size={12}
                    color={isSliderLocked ? '#f59e0b' : '#737373'}
                  />
                </Pressable>
              </View>
            )}
          </View>
        </View>

        {/* Collapsible Secondary Filters Drawer */}
        {showFilters && (
          <View style={styles.filtersDrawer}>
            <View style={styles.filterGroupRow}>
              <Text style={styles.filterGroupLabel}>SITE</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterGroupChips}>
                {(['ALL', 'ebay', 'mercari', 'vinted', 'whatnot'] as const).map((plat) => {
                  const active = platformFilter === plat;
                  const meta = plat === 'ALL' ? null : PLATFORM_META[plat];
                  return (
                    <Pressable
                      key={plat}
                      onPress={() => {
                        playSound('click');
                        setPlatformFilter(plat);
                      }}
                      style={[
                        styles.filterPill,
                        active &&
                          (meta
                            ? { backgroundColor: meta.bg, borderColor: meta.border }
                            : styles.filterPillActive),
                      ]}
                    >
                      <Text
                        style={[
                          styles.filterPillText,
                          active && { color: meta ? meta.color : '#000' },
                        ]}
                      >
                        {plat === 'ALL' ? 'ALL SITES' : meta!.shortLabel}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            <View style={styles.filterGroupRow}>
              <Text style={styles.filterGroupLabel}>TYPE</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterGroupChips}>
                {(
                  [
                    { id: 'all', label: 'ALL TYPES' },
                    { id: 'movie', label: 'MOVIES' },
                    { id: 'tv', label: 'TV' },
                    { id: 'lot', label: 'LOTS' },
                  ] as const
                ).map((cat) => {
                  const active = categoryFilter === cat.id;
                  return (
                    <Pressable
                      key={cat.id}
                      onPress={() => {
                        playSound('click');
                        setCategoryFilter(cat.id);
                      }}
                      style={[styles.formatFilterChip, active && styles.filterPillActive]}
                    >
                      <Text style={[styles.formatFilterText, active && { color: '#000' }]}>
                        {cat.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            <View style={styles.filterGroupRow}>
              <Text style={styles.filterGroupLabel}>FORMAT</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterGroupChips}>
                {['ALL', ...LISTING_FORMATS].map((fmt) => {
                  const active = formatFilter === fmt;
                  return (
                    <Pressable
                      key={fmt}
                      onPress={() => {
                        playSound('click');
                        setFormatFilter(fmt);
                      }}
                      style={[
                        styles.formatFilterChip,
                        active && {
                          backgroundColor: fmt === 'ALL' ? '#f59e0b' : FORMAT_COLORS[fmt] || '#f59e0b',
                          borderColor: 'transparent',
                        },
                      ]}
                    >
                      <Text style={[styles.formatFilterText, active && { color: '#000' }]}>
                        {fmt === 'BluRay' ? 'BLU-RAY' : fmt.toUpperCase()}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          </View>
        )}
      </View>

      {/* Active Seller Filter Banner */}
      {activeSellerId && (
        <View style={styles.sellerFilterBanner}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
            <Ionicons name="person-circle" size={18} color="#f59e0b" />
            <View style={{ flex: 1 }}>
              <Text style={styles.sellerFilterTitle} numberOfLines={1}>
                @{activeSellerName || listings[0]?.profiles?.username || 'member'}&apos;S SWAP MEET
              </Text>
              <Text style={styles.sellerFilterSub}>
                SHOWING {filteredListings.length} AVAILABLE {filteredListings.length === 1 ? 'LISTING' : 'LISTINGS'}
              </Text>
            </View>
          </View>
          <Pressable
            onPress={() => {
              playSound('click');
              setActiveSellerId(null);
              setActiveSellerName(null);
              onClearSeller?.();
            }}
            style={styles.sellerFilterClearBtn}
          >
            <Text style={styles.sellerFilterClearText}>SHOW ALL</Text>
          </Pressable>
        </View>
      )}

      {/* Results List */}
      {isLoading ? (
        <View style={styles.emptyState}>
          <ActivityIndicator color="#f59e0b" />
          <Text style={styles.emptySubtitle}>Loading The Bin...</Text>
        </View>
      ) : viewMode === 'feed' ? (
        filteredListings.length === 0 ? (
          <View style={styles.emptyState}>
            <Ionicons name="pricetag-outline" size={38} color="#404040" />
            <Text style={styles.emptyTitle}>
              {typeFilter === 'mine' ? 'NO LISTINGS YET' : 'THE BIN IS EMPTY'}
            </Text>
            <Text style={styles.emptySubtitle}>
              Post a tape or disc for sale with your eBay, Mercari, Vinted, or Whatnot link — completely separate from your personal collection.
            </Text>
            <Pressable onPress={handleOpenCreate} style={[styles.postBtn, { marginTop: 14 }]}>
              <Ionicons name="add-circle" size={15} color="#000" />
              <Text style={styles.postBtnText}>POST FIRST LISTING</Text>
            </Pressable>
          </View>
        ) : (
          <FlatList
            key={`feed-${numColumns}`}
            data={filteredListings}
            keyExtractor={(item) => item.id}
            numColumns={numColumns}
            scrollEnabled={scrollEnabled}
            renderItem={renderFeedCard}
            columnWrapperStyle={numColumns > 1 ? styles.feedGridRow : undefined}
            contentContainerStyle={styles.listContent}
            refreshControl={
              <RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor="#f59e0b" />
            }
          />
        )
      ) : groupedTitles.length === 0 ? (
        <View style={styles.emptyState}>
          <Ionicons name="film-outline" size={38} color="#404040" />
          <Text style={styles.emptyTitle}>NO MATCHING TITLES</Text>
          <Text style={styles.emptySubtitle}>Try clearing your filters or post a new listing.</Text>
        </View>
      ) : (
        <FlatList
          key="by-title"
          data={groupedTitles}
          keyExtractor={(item) => item.id}
          scrollEnabled={scrollEnabled}
          renderItem={renderGroupCard}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor="#f59e0b" />
          }
        />
      )}

      {/* Modals */}
      <CreateListingModal
        visible={createModalVisible}
        onClose={() => {
          setCreateModalVisible(false);
          setEditingListing(null);
        }}
        userId={currentUserId}
        initialListing={editingListing}
      />
      {renderListingModal()}
      {renderGroupModal()}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    maxWidth: 1400,
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 24,
  },
  containerDesktop: {
    paddingHorizontal: 32,
    paddingTop: 16,
  },
  navToolbar: {
    backgroundColor: '#111111',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#222222',
    padding: 12,
    marginBottom: 14,
    gap: 10,
  },
  navTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  primaryTabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  primaryTabPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#181818',
    borderWidth: 1,
    borderColor: '#2a2a2a',
  },
  primaryTabPillActive: {
    backgroundColor: '#f59e0b',
    borderColor: '#f59e0b',
  },
  primaryTabText: {
    color: '#a3a3a3',
    fontFamily: 'SpaceMono',
    fontSize: 10,
    fontWeight: 'bold',
    letterSpacing: 0.6,
  },
  primaryTabTextActive: {
    color: '#000',
  },
  navRightControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  filtersToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#181818',
    borderWidth: 1,
    borderColor: '#2a2a2a',
  },
  filtersToggleBtnActive: {
    backgroundColor: '#f59e0b',
    borderColor: '#f59e0b',
  },
  filtersToggleText: {
    color: '#a3a3a3',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
  },
  filtersToggleTextActive: {
    color: '#000',
  },
  navBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
  },
  sortAndSliderGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flex: 1,
    flexWrap: 'wrap',
  },
  sortRowInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  gridSliderBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#181818',
    borderWidth: 1,
    borderColor: '#2a2a2a',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  gridSliderLabel: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
    minWidth: 34,
  },
  sliderLockBtn: {
    padding: 4,
    borderRadius: 12,
    backgroundColor: '#242424',
  },
  sliderLockBtnActive: {
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
  },
  filtersDrawer: {
    borderTopWidth: 1,
    borderTopColor: '#222222',
    paddingTop: 10,
    gap: 8,
  },
  filterGroupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  filterGroupLabel: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
    width: 48,
    letterSpacing: 0.8,
  },
  filterGroupChips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  singleColCard: {
    flexDirection: 'row',
    backgroundColor: '#121212',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#242424',
    overflow: 'hidden',
    marginBottom: 10,
  },
  singleColImageBox: {
    width: 112,
    height: 136,
    backgroundColor: '#000',
    position: 'relative',
  },
  singleColBody: {
    flex: 1,
    padding: 12,
    justifyContent: 'space-between',
    gap: 6,
  },
  singleColTitle: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 13,
    fontWeight: 'bold',
  },
  singleColFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 4,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#111',
    borderWidth: 1,
    borderColor: '#262626',
  },
  hubTitle: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 14,
    fontWeight: 'bold',
    letterSpacing: 1.5,
  },
  hubSubtitle: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    marginTop: 3,
  },
  postBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#f59e0b',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8,
  },
  postBtnText: {
    color: '#000',
    fontFamily: 'SpaceMono',
    fontSize: 10,
    fontWeight: 'bold',
  },
  searchControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: '#262626',
    borderRadius: 8,
    paddingHorizontal: 10,
    height: 38,
  },
  searchInput: {
    flex: 1,
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 11,
  },
  viewToggle: {
    flexDirection: 'row',
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: '#262626',
    borderRadius: 8,
    padding: 2,
    height: 38,
    alignItems: 'center',
  },
  viewToggleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  viewToggleBtnActive: {
    backgroundColor: '#f59e0b',
  },
  viewToggleText: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
  },
  viewToggleTextActive: {
    color: '#000',
  },
  filterStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingBottom: 8,
  },
  filterDivider: {
    width: 1,
    height: 16,
    backgroundColor: '#262626',
    marginHorizontal: 4,
  },
  filterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: '#262626',
  },
  filterPillActive: {
    backgroundColor: '#f59e0b',
    borderColor: '#f59e0b',
  },
  filterPillText: {
    color: '#a3a3a3',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
  },
  filterPillTextActive: {
    color: '#000',
  },
  formatFilterChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#111',
    borderWidth: 1,
    borderColor: '#262626',
  },
  formatFilterText: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
  },
  sortRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
    paddingTop: 2,
  },
  sortLabel: {
    color: '#525252',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
    letterSpacing: 1,
    marginRight: 2,
  },
  sortChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 5,
    backgroundColor: '#121212',
    borderWidth: 1,
    borderColor: '#242424',
  },
  sortChipActive: {
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderColor: 'rgba(245, 158, 11, 0.5)',
  },
  sortChipText: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
  },
  sortChipTextActive: {
    color: '#f59e0b',
  },
  clearFiltersBtn: {
    marginLeft: 'auto',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 5,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
  },
  clearFiltersText: {
    color: '#f87171',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
  },
  listContent: {
    paddingTop: 6,
    paddingBottom: 40,
  },
  feedGridRow: {
    gap: 10,
    marginBottom: 10,
  },
  feedCard: {
    backgroundColor: '#121212',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#242424',
    overflow: 'hidden',
  },
  feedCardMobile: {
    flex: 1,
    maxWidth: '49%',
  },
  feedCardDesktop: {
    flex: 1,
    maxWidth: '24.2%',
  },
  feedImageBox: {
    position: 'relative',
    width: '100%',
    aspectRatio: 3 / 4,
    backgroundColor: '#1a1a1a',
  },
  feedImage: {
    width: '100%',
    height: '100%',
  },
  placeholderPoster: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#171717',
    gap: 4,
  },
  placeholderText: {
    color: '#525252',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
  },
  cardTopBadges: {
    position: 'absolute',
    top: 6,
    left: 6,
    flexDirection: 'row',
    gap: 4,
  },
  cardBottomBadges: {
    position: 'absolute',
    bottom: 6,
    right: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  soldOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  soldOverlayText: {
    color: '#ef4444',
    fontFamily: 'SpaceMono',
    fontSize: 14,
    fontWeight: 'bold',
    letterSpacing: 2,
    borderWidth: 2,
    borderColor: '#ef4444',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 4,
    backgroundColor: 'rgba(0,0,0,0.75)',
  },
  pricePill: {
    backgroundColor: '#10b981',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: '#6ee7b7',
    shadowColor: '#10b981',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.45,
    shadowRadius: 6,
    elevation: 4,
  },
  pricePillText: {
    color: '#000000',
    fontFamily: 'SpaceMono',
    fontSize: 15,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  formatChip: {
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
  },
  formatChipText: {
    color: '#000',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
  },
  lotChip: {
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: '#f59e0b',
  },
  lotChipText: {
    color: '#000',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
  },
  soldChip: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
    borderWidth: 1,
    borderColor: '#ef4444',
  },
  soldChipText: {
    color: '#f87171',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
  },
  tradeBadgeSmall: {
    backgroundColor: '#2563eb',
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
  },
  tradeBadgeTextSmall: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
  },
  feedCardBody: {
    padding: 9,
    gap: 5,
  },
  feedCardTitle: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 11,
    fontWeight: 'bold',
    lineHeight: 15,
  },
  feedMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  feedConditionText: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 9,
  },
  feedLotPreview: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    opacity: 0.9,
  },
  feedIsoPreview: {
    color: '#60a5fa',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    opacity: 0.95,
  },
  feedCardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
    gap: 6,
  },
  sellerMiniRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
  },
  sellerMiniAvatar: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  sellerMiniAvatarEmpty: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#262626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sellerMiniName: {
    color: '#a3a3a3',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    flexShrink: 1,
  },
  platformBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
  },
  platformBadgeText: {
    fontFamily: 'SpaceMono',
    fontSize: 7,
    fontWeight: 'bold',
  },
  cardOwnerBar: {
    flexDirection: 'row',
    gap: 5,
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#222',
  },
  cardOwnerBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 5,
    borderRadius: 5,
    backgroundColor: '#1a1a1a',
    borderWidth: 1,
    borderColor: '#2a2a2a',
  },
  cardOwnerBtnText: {
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
  },
  groupCard: {
    flexDirection: 'row',
    backgroundColor: '#121212',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#242424',
    padding: 10,
    marginBottom: 10,
    gap: 12,
  },
  groupPosterBox: {
    width: 64,
    height: 96,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#1a1a1a',
  },
  groupPoster: {
    width: '100%',
    height: '100%',
  },
  groupDetails: {
    flex: 1,
    justifyContent: 'space-between',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  groupTitle: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 13,
    fontWeight: 'bold',
    flexShrink: 1,
  },
  yearText: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 10,
  },
  formatRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 6,
  },
  groupFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  listingsCountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  listingsCountText: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 9,
  },
  priceContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  minPriceText: {
    backgroundColor: '#10b981',
    color: '#000000',
    fontFamily: 'SpaceMono',
    fontSize: 14,
    fontWeight: '900',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    paddingHorizontal: 24,
    backgroundColor: '#111',
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#262626',
    marginTop: 8,
  },
  emptyTitle: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 12,
    fontWeight: 'bold',
    marginTop: 10,
  },
  emptySubtitle: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 10,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 15,
    maxWidth: 360,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 14,
  },
  modalCard: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '90%',
    backgroundColor: '#0f0f0f',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#262626',
    overflow: 'hidden',
  },
  modalTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#161616',
    borderBottomWidth: 1,
    borderBottomColor: '#262626',
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#262626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailPhoto: {
    width: 190,
    height: 250,
    borderRadius: 10,
    backgroundColor: '#1a1a1a',
    borderWidth: 1,
    borderColor: '#262626',
  },
  detailTitle: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 16,
    fontWeight: 'bold',
    lineHeight: 22,
  },
  detailBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  detailPrice: {
    backgroundColor: '#10b981',
    color: '#000000',
    fontFamily: 'SpaceMono',
    fontSize: 24,
    fontWeight: '900',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: '#6ee7b7',
  },
  sellerFilterBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#1c1508',
    borderWidth: 1.5,
    borderColor: '#f59e0b',
    gap: 10,
  },
  sellerFilterTitle: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 11,
    fontWeight: 'bold',
    letterSpacing: 0.8,
  },
  sellerFilterSub: {
    color: '#a3a3a3',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    marginTop: 2,
  },
  sellerFilterClearBtn: {
    backgroundColor: '#f59e0b',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  sellerFilterClearText: {
    color: '#000',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
  },
  tradeBadgeLarge: {
    backgroundColor: 'rgba(37, 99, 235, 0.2)',
    borderWidth: 1,
    borderColor: '#3b82f6',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 5,
  },
  tradeBadgeTextLarge: {
    color: '#60a5fa',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
  },
  metaGrid: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  metaItem: {
    flex: 1,
    backgroundColor: '#161616',
    borderWidth: 1,
    borderColor: '#262626',
    borderRadius: 8,
    padding: 10,
  },
  metaLabel: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
    letterSpacing: 1,
    marginBottom: 4,
  },
  metaValue: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 11,
    fontWeight: 'bold',
  },
  descriptionBox: {
    marginTop: 12,
    backgroundColor: '#161616',
    borderWidth: 1,
    borderColor: '#262626',
    borderRadius: 8,
    padding: 12,
  },
  lotTitlesBox: {
    marginTop: 12,
    backgroundColor: '#161616',
    borderWidth: 1,
    borderColor: '#f59e0b33',
    borderRadius: 8,
    padding: 12,
  },
  lotTitlesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  lotTitleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#1f1f1f',
    borderWidth: 1,
    borderColor: '#333',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
  },
  lotTitleBadgeText: {
    color: '#e5e5e5',
    fontFamily: 'SpaceMono',
    fontSize: 10,
  },
  isoBox: {
    marginTop: 12,
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.35)',
    borderRadius: 8,
    padding: 12,
  },
  isoBoxLabel: {
    color: '#60a5fa',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
    letterSpacing: 1,
    marginBottom: 4,
  },
  isoChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(37, 99, 235, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.45)',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
  },
  isoChipText: {
    color: '#bfdbfe',
    fontFamily: 'SpaceMono',
    fontSize: 10,
  },
  tradeCtaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 10,
    paddingVertical: 13,
    borderRadius: 10,
    backgroundColor: '#2563eb',
  },
  tradeCtaBtnText: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 11,
    fontWeight: 'bold',
    letterSpacing: 0.5,
  },
  descriptionText: {
    color: '#d4d4d4',
    fontFamily: 'SpaceMono',
    fontSize: 11,
    lineHeight: 17,
  },
  sellerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 14,
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#161616',
    borderWidth: 1,
    borderColor: '#262626',
  },
  sellerAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  sellerAvatarEmpty: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#262626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sellerName: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 12,
    fontWeight: 'bold',
  },
  sellerDate: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    marginTop: 2,
  },
  viewProfileLink: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
  },
  buyExternalBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#f59e0b',
    paddingVertical: 13,
    borderRadius: 10,
  },
  buyExternalBtnText: {
    color: '#000',
    fontFamily: 'SpaceMono',
    fontSize: 12,
    fontWeight: 'bold',
    letterSpacing: 1,
  },
  offAppNote: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 13,
  },
  messageSellerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 10,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: 'rgba(245, 158, 11, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.4)',
  },
  messageSellerBtnText: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 11,
    fontWeight: 'bold',
  },
  ownerActionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 16,
  },
  ownerActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#171717',
    borderWidth: 1,
    borderColor: '#333',
  },
  ownerActionText: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
  },
  groupModalTitle: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 13,
    fontWeight: 'bold',
  },
  groupModalSub: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    marginTop: 2,
  },
  groupListingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#161616',
    borderWidth: 1,
    borderColor: '#262626',
  },
  groupListingThumb: {
    width: 46,
    height: 64,
    borderRadius: 6,
    backgroundColor: '#1f1f1f',
  },
  groupListingCond: {
    color: '#a3a3a3',
    fontFamily: 'SpaceMono',
    fontSize: 9,
  },
  groupListingEdition: {
    color: '#d4d4d4',
    fontFamily: 'SpaceMono',
    fontSize: 10,
    marginTop: 3,
  },
  groupListingSeller: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    marginTop: 3,
  },
});
