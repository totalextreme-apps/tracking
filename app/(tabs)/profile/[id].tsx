import React, { useState, useMemo } from 'react';
import { View, Text, ScrollView, ActivityIndicator, Pressable, TextInput, Modal, Alert, Share, Linking, useWindowDimensions, Platform } from 'react-native';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { useProfile, useFollowers, useFollowing, useToggleFollow, useToggleTopFive, useProfileComments, useAddProfileComment, useUpdateProfileComment, useDeleteProfileComment, useUserPosts } from '@/hooks/useSocial';
import { useSound } from '@/context/SoundContext';
import { useCollection, useCollectionStats, useHydrateCollectionCast, useProfileShowcase } from '@/hooks/useCollection';
import { useAuth } from '@/context/AuthContext';
import { MemberCard } from '@/components/MemberCard';
import { StatsSection } from '@/components/StatsSection';
import { StackCard } from '@/components/StackCard';
import { Ionicons } from '@expo/vector-icons';
import { getPosterUrl } from '@/lib/dummy-data';
import { StatusBar } from 'expo-status-bar';
import { OnDisplayCard } from '@/components/OnDisplayCard';
import { ReorderShelfModal } from '@/components/ReorderShelfModal';
import { ShareModal } from '@/components/ShareModal';
import { getCustomLists, getGenres, getStackMeta, getStacks, getItemCustomTitle, getItemDisplayTitle, getItemMultipack } from '@/lib/collection-utils';

import { CommunityHeaderNav } from '@/components/CommunityHeaderNav';
import { DesktopContainer } from '@/components/DesktopContainer';
import { CreateListingModal } from '@/components/CreateListingModal';
import { UserSwapMeetCarousel } from '@/components/UserSwapMeetCarousel';
import { useDeleteMarketplaceListing, useMarketplaceListings, useUpdateMarketplaceListing } from '@/hooks/useMarketplace';
import { formatListingPrice, getListingPrimaryImage, PLATFORM_META, type MarketplaceListing } from '@/lib/marketplace';
import { usePersistedState } from '@/hooks/usePersistedState';
import Slider from '@react-native-community/slider';

type TabType = 'on-display' | 'grails' | 'collection' | 'wishlist' | 'stacks' | 'bin' | 'analytics' | 'in-common' | 'guestbook';
export type SortOption = 'recent' | 'title' | 'release' | 'rating' | 'format' | 'value';

export default function UserProfileScreen() {
  const { width: windowWidth } = useWindowDimensions();
  const isDesktop = Platform.OS === 'web' && windowWidth >= 768;
  const { id, from, tab } = useLocalSearchParams<{ id: string; from?: string; tab?: TabType }>();
  const { userId: currentUserId } = useAuth();
  const router = useRouter();
  const { playSound } = useSound();

  const [profileViewMode, setProfileViewMode] = usePersistedState<'grid2' | 'grid4' | 'grid6' | 'custom' | 'list'>('profile_viewMode', isDesktop ? 'grid4' : 'grid2');
  const [numColumns, setNumColumns] = usePersistedState<number>('profile_num_columns', isDesktop ? 4 : 2);
  const [isSliderLocked, setIsSliderLocked] = usePersistedState<boolean>('profile_slider_locked', false);

  const [activeTab, setActiveTab] = useState<TabType>(tab || 'on-display');
  const isOwnProfile = currentUserId === id;

  // Only download a user's full collection when viewing own profile or when the viewer explicitly opens
  // the full COLLECTION, WANTED (wishlist), or IN COMMON tabs.
  // For ON DISPLAY, GRAILS, STACKS, THE BIN, GUESTBOOK, and ANALYTICS, use lightweight showcase items + DB stats RPC.
  const needsFullProfileCollection =
    isOwnProfile ||
    activeTab === 'collection' ||
    activeTab === 'wishlist' ||
    activeTab === 'in-common';

  const { data: profile, isLoading: profileLoading } = useProfile(id);
  const { data: followers } = useFollowers(id);
  const { data: following } = useFollowing(id);
  const { data: profileStats } = useCollectionStats(id);
  const { data: fullCollection, isLoading: fullCollectionLoading } = useCollection(
    id,
    needsFullProfileCollection
  );
  const { data: showcaseItems, isLoading: showcaseLoading } = useProfileShowcase(
    id,
    !needsFullProfileCollection && !fullCollection
  );
  const collection = fullCollection || showcaseItems;
  const collectionLoading = needsFullProfileCollection
    ? fullCollectionLoading && !fullCollection
    : showcaseLoading && !collection;

  const { data: myCollection } = useCollection(
    currentUserId,
    isOwnProfile || activeTab === 'in-common'
  );

  const { data: userPosts } = useUserPosts(id);
  const { data: guestbookComments } = useProfileComments(id);
  const addProfileCommentMutation = useAddProfileComment(currentUserId);
  const updateProfileCommentMutation = useUpdateProfileComment(currentUserId);
  const deleteProfileCommentMutation = useDeleteProfileComment(currentUserId);

  React.useEffect(() => {
    if (tab) {
      setActiveTab(tab);
    }
  }, [tab]);
  const [sortBy, setSortBy] = useState<SortOption>('recent');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [searchQuery, setSearchQuery] = useState('');
  useHydrateCollectionCast(id, collection, searchQuery.trim().length >= 2);
  const [formatFilter, setFormatFilter] = useState<string | null>(null);
  const [genreFilter, setGenreFilter] = useState<string | null>(null);
  const [mediaTypeFilter, setMediaTypeFilter] = useState<'movie' | 'tv' | null>(null);
  const [useFranchiseSort, setUseFranchiseSort] = useState(true);
  const [isGenreDropdownOpen, setIsGenreDropdownOpen] = useState(false);
  const [reorderModalVisible, setReorderModalVisible] = useState(false);
  const [displayLimit, setDisplayLimit] = useState(50);
  const [reorderType, setReorderType] = useState<'display' | 'grail'>('display');
  const [shareModalVisible, setShareModalVisible] = useState(false);
  const [createBinListingVisible, setCreateBinListingVisible] = useState(false);
  const [editingBinListing, setEditingBinListing] = useState<MarketplaceListing | null>(null);
  const [shareTitle, setShareTitle] = useState('');
  const [shareLinkMessage, setShareLinkMessage] = useState('');
  const [shareTextMessage, setShareTextMessage] = useState('');

  const [guestbookInput, setGuestbookInput] = useState('');
  const [replyInputMap, setReplyInputMap] = useState<Record<string, string>>({});
  const [replyActiveId, setReplyActiveId] = useState<string | null>(null);
  const [editActiveId, setEditActiveId] = useState<string | null>(null);
  const [editInputText, setEditInputText] = useState('');

  const genres = useMemo(() => getGenres(collection), [collection]);
  const FORMAT_ORDER: Record<string, number> = { '4K': 5, 'Blu-ray': 4, 'BluRay': 4, 'DVD': 3, 'VHS': 2, 'Digital': 1 };

  const timelineFeed = useMemo(() => {
    const postItems = (userPosts || []).map((p: any) => ({
       ...p,
       timeline_type: 'post',
       timestamp: new Date(p.created_at).getTime()
    }));
    const commentItems = (guestbookComments || []).filter((c: any) => !c.parent_id).map((c: any) => ({
       ...c,
       timeline_type: 'comment',
       timestamp: new Date(c.created_at).getTime()
    }));
    return [...postItems, ...commentItems].sort((a, b) => b.timestamp - a.timestamp);
  }, [userPosts, guestbookComments]);

  const filterAndSortItems = (items: any[]) => {
    let result = [...(items || [])];

    if (searchQuery) {
      const noiseWords = new Set(['remake', 'original', 'reboot', 'sequel', 'tv', 'show', 'series', 'film']);
      const tokens = searchQuery
        .toLowerCase()
        .split(/[\s,()]+/)
        .map(t => t.trim())
        .filter(t => t.length > 0 && !noiseWords.has(t));

      if (tokens.length > 0) {
        result = result.filter((item: any) => {
          const m = item.movies || item.shows;
          if (!m) return false;

          const title = (m.title || m.name || '').toLowerCase();
          const customTitle = (getItemCustomTitle(item) || '').toLowerCase();
          const multipack = (getItemMultipack(item) || '').toLowerCase();
          const year = (m.release_date || m.first_air_date || '').slice(0, 4);
          const format = (item.format || '').toLowerCase();
          const edition = (item.edition || '').toLowerCase();
          const notes = (item.notes || '').toLowerCase();
          const franchise = (item.franchise || '').toLowerCase();
          const tags = (m.sorting_tags || '').toLowerCase();
          
          const searchableTexts: string[] = [title, customTitle, multipack, year, format, edition, notes, franchise, tags];
          
          if (m.genres && Array.isArray(m.genres)) {
            m.genres.forEach((g: any) => {
              if (g?.name) searchableTexts.push(g.name.toLowerCase());
            });
          }

          const cast = m.movie_cast || m.show_cast;
          if (cast && Array.isArray(cast)) {
            cast.forEach((c: any) => {
              if (c?.name) searchableTexts.push(c.name.toLowerCase());
              if (c?.character) searchableTexts.push(c.character.toLowerCase());
            });
          }

          return tokens.every(token => 
            searchableTexts.some(text => text.includes(token))
          );
        });
      }
    }

    if (formatFilter && formatFilter !== 'ALL') {
      result = result.filter(item => {
        if (formatFilter === 'BOOTLEG') return item.is_bootleg;
        if (formatFilter === 'MULTI-PACK') return !!getItemMultipack(item);
        if (formatFilter === 'HAS EDITION') return !!(item.edition && item.edition.trim().length > 0);
        return item.format === formatFilter;
      });
    }

    if (genreFilter) {
      result = result.filter(item => (item.movies || item.shows)?.genres?.some((g: any) => g?.name === genreFilter));
    }

    if (mediaTypeFilter) {
      result = result.filter(item => item.media_type === mediaTypeFilter);
    }

    // Include all sibling items of any matched Multi-pack so multi-pack cards always render completely stacked
    if (result.length > 0 && items && items.length > 0) {
      const matchedPackKeys = new Set<string>();
      for (const item of result) {
        const pack = getItemMultipack(item);
        if (pack) matchedPackKeys.add(pack.toLowerCase());
      }
      if (matchedPackKeys.size > 0) {
        const includedIds = new Set(result.map((i: any) => i.id));
        const siblings = items.filter((i: any) => {
          if (includedIds.has(i.id)) return false;
          const pack = getItemMultipack(i);
          return !!(pack && matchedPackKeys.has(pack.toLowerCase()));
        });
        if (siblings.length > 0) {
          result = [...result, ...siblings];
        }
      }
    }

    result.sort((a, b) => {
      let comparison = 0;
      const mediaA = a.movies || a.shows;
      const mediaB = b.movies || b.shows;

      switch (sortBy) {
        case 'title':
          const rawTitleA = mediaA?.title || mediaA?.name || '';
          const rawTitleB = mediaB?.title || mediaB?.name || '';

          if (useFranchiseSort) {
            const franchiseA = a.franchise?.trim();
            const franchiseB = b.franchise?.trim();

            if (franchiseA && franchiseB) {
              if (franchiseA.toLowerCase() === franchiseB.toLowerCase()) {
                const orderA = a.franchise_order !== null && a.franchise_order !== undefined ? Number(a.franchise_order) : Infinity;
                const orderB = b.franchise_order !== null && b.franchise_order !== undefined ? Number(b.franchise_order) : Infinity;
                if (orderA !== orderB) {
                  comparison = orderA - orderB;
                } else {
                  comparison = rawTitleA.localeCompare(rawTitleB);
                }
              } else {
                comparison = franchiseA.localeCompare(franchiseB);
              }
            } else if (franchiseA) {
              comparison = franchiseA.localeCompare(rawTitleB);
            } else if (franchiseB) {
              comparison = rawTitleA.localeCompare(franchiseB);
            } else {
              comparison = rawTitleA.localeCompare(rawTitleB);
            }
          } else {
            comparison = rawTitleA.localeCompare(rawTitleB);
          }
          break;
        case 'release':
          const dateA = mediaA?.release_date || mediaA?.first_air_date || '';
          const dateB = mediaB?.release_date || mediaB?.first_air_date || '';
          comparison = dateA.localeCompare(dateB);
          break;
        case 'rating':
          comparison = (a.rating || 0) - (b.rating || 0);
          break;
        case 'format':
          comparison = (FORMAT_ORDER[a.format] || 0) - (FORMAT_ORDER[b.format] || 0);
          break;
        case 'value':
          const valA = a.value_estimate ?? -1;
          const valB = b.value_estimate ?? -1;
          comparison = valA - valB;
          if (comparison === 0) {
            const rawTitleA = mediaA?.title || mediaA?.name || '';
            const rawTitleB = mediaB?.title || mediaB?.name || '';
            comparison = rawTitleA.localeCompare(rawTitleB);
          }
          break;
        case 'recent':
        default:
          comparison = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
          break;
      }
      return sortOrder === 'desc' ? -comparison : comparison;
    });

    return result;
  };

  const stackItems = (items: any[], isWishlist = false) => {
    return getStacks(items, isWishlist, sortBy as any, sortOrder, '', useFranchiseSort);
  };

  const onDisplayItems = filterAndSortItems(collection?.filter((item: any) => item.is_on_display && item.status === 'owned') || [])
    .sort((a: any, b: any) => {
      if (sortBy !== 'recent') return 0;
      if (a.display_order && b.display_order) return a.display_order - b.display_order;
      if (a.display_order) return -1;
      if (b.display_order) return 1;
      return 0;
    });
  const grails = filterAndSortItems(collection?.filter((item: any) => item.is_grail && item.status === 'wishlist') || [])
    .sort((a: any, b: any) => {
      if (sortBy !== 'recent') return 0;
      if (a.grail_order && b.grail_order) return a.grail_order - b.grail_order;
      if (a.grail_order) return -1;
      if (b.grail_order) return 1;
      return 0;
    });
  const stackedCollection = useMemo(() => stackItems(filterAndSortItems(collection?.filter((item: any) => item.status === 'owned') || []), false), [collection, searchQuery, sortBy, sortOrder, formatFilter, genreFilter, mediaTypeFilter]);
  const stackedWishlist = useMemo(() => stackItems(filterAndSortItems(collection?.filter((i: any) => i.status === 'wishlist') || []), true), [collection, searchQuery, sortBy, sortOrder, formatFilter, genreFilter, mediaTypeFilter]);
  
  // Reset limit when tab or filters change
  React.useEffect(() => {
    setDisplayLimit(50);
  }, [activeTab, searchQuery, sortBy, sortOrder, formatFilter, genreFilter, mediaTypeFilter]);

  const getGridCardDimensions = () => {
    if (profileViewMode === 'list') {
      return { cellStyle: { width: '100%', padding: 4 }, cardWidth: undefined, cardHeight: undefined, isList: true };
    }

    const cols = numColumns || (profileViewMode === 'grid2' ? 2 : profileViewMode === 'grid6' ? 6 : 4);
    const cellWidthPct = `${100 / cols}%`;
    const CARD_GAP = 12;
    const containerWidth = isDesktop ? Math.min(1336, (windowWidth || 1200) - 64) : ((windowWidth || 390) - 32);
    const rawWidth = Math.floor((containerWidth - (cols * CARD_GAP)) / cols);

    let targetWidth = rawWidth;
    if (isDesktop) {
      if (cols === 2) targetWidth = Math.min(rawWidth, 400);
      else if (cols === 3) targetWidth = Math.min(rawWidth, 290);
      else if (cols === 4) targetWidth = Math.min(rawWidth, 230);
      else if (cols === 5) targetWidth = Math.min(rawWidth, 190);
      else if (cols === 6) targetWidth = Math.min(rawWidth, 160);
      else if (cols >= 7) targetWidth = Math.min(rawWidth, 135);
    } else {
      targetWidth = Math.max(90, rawWidth);
    }

    const targetHeight = Math.round(targetWidth * 1.5);

    return { 
      cellStyle: { width: cellWidthPct, paddingHorizontal: CARD_GAP / 2, marginBottom: 24, alignItems: 'center' as const }, 
      cardWidth: targetWidth, 
      cardHeight: targetHeight, 
      isList: false 
    };
  };
  
  const commonItems = useMemo(() => {
    if (!collection || !myCollection || id === currentUserId) return [];
    const mySet = new Set<string>();
    for (let i = 0; i < myCollection.length; i++) {
      const myItem = myCollection[i];
      const mediaId = myItem.movie_id || myItem.show_id;
      if (mediaId) {
        mySet.add(`${myItem.media_type || (myItem.show_id ? 'tv' : 'movie')}:${mediaId}:${myItem.format}`);
      }
    }
    return collection.filter((item: any) => {
      const mediaId = item.movie_id || item.show_id;
      if (!mediaId) return false;
      return mySet.has(`${item.media_type || (item.show_id ? 'tv' : 'movie')}:${mediaId}:${item.format}`);
    });
  }, [collection, myCollection, id, currentUserId]);

  const stackedCommon = useMemo(() => stackItems(filterAndSortItems(commonItems), false), [commonItems, searchQuery, sortBy, sortOrder, formatFilter, genreFilter, mediaTypeFilter]);

  const { data: binListings = [] } = useMarketplaceListings({
    userId: id,
    includeSold: isOwnProfile,
    enabled: activeTab === 'bin',
  });
  const updateBinListing = useUpdateMarketplaceListing(currentUserId);
  const deleteBinListing = useDeleteMarketplaceListing(currentUserId);

  const handleToggleBinSold = async (item: MarketplaceListing) => {
    const nextStatus = item.status === 'sold' ? 'active' : 'sold';
    try {
      await updateBinListing.mutateAsync({ id: item.id, status: nextStatus });
    } catch (e: any) {
      const msg = e?.message || 'Failed to update listing.';
      if (Platform.OS === 'web') window.alert(msg);
      else Alert.alert('Error', msg);
    }
  };

  const handleDeleteBinListing = (item: MarketplaceListing) => {
    const runDelete = async () => {
      try {
        await deleteBinListing.mutateAsync({ id: item.id, image_urls: item.image_urls });
      } catch (e: any) {
        const msg = e?.message || 'Failed to delete listing.';
        if (Platform.OS === 'web') window.alert(msg);
        else Alert.alert('Error', msg);
      }
    };
    if (Platform.OS === 'web') {
      if (window.confirm(`Delete "${item.title}" from your bin?`)) runDelete();
      return;
    }
    Alert.alert('Delete Listing?', `Remove "${item.title}" from your bin?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: runDelete },
    ]);
  };

  const toggleFollowMutation = useToggleFollow(currentUserId);
  const toggleTopFiveMutation = useToggleTopFive(currentUserId);
  const myFollowRecord = followers?.find((f: any) => f.follower_id === currentUserId);
  const isFollowing = !!myFollowRecord;
  const isTopFive = !!myFollowRecord?.is_top_five;

  const handleToggleFollow = () => {
    if (!currentUserId || !id || isOwnProfile) return;
    toggleFollowMutation.mutate({ targetUserId: id, isFollowing: !!isFollowing });
  };

  const handleToggleTopFive = () => {
    if (!currentUserId || !id || isOwnProfile) return;
    toggleTopFiveMutation.mutate({ targetUserId: id, setToTopFive: !isTopFive }, {
        onError: (err: any) => {
            Alert.alert("Top 5 Error", err.message || "Failed to update Top 5");
        }
    });
  };

  if (profileLoading) {
    return (
      <View className="flex-1 bg-black items-center justify-center">
        <ActivityIndicator color="#f59e0b" />
      </View>
    );
  }

  if (!profile) {
    return (
      <View className="flex-1 bg-black items-center justify-center p-6">
        <Ionicons name="alert-circle-outline" size={48} color="#ef4444" />
        <Text className="text-white font-mono mt-4 font-bold">PROFILE CORRUPTED</Text>
        <Pressable onPress={() => router.back()} className="mt-4 bg-neutral-800 p-3 rounded">
          <Text className="text-white font-mono text-sm">GO BACK</Text>
        </Pressable>
      </View>
    );
  }

  const totalItems = profileStats?.total_items ?? fullCollection?.length ?? collection?.length ?? 0;
  const totalGrails =
    profileStats?.grail_count ??
    collection?.filter((i: any) => i.is_grail && i.status === 'wishlist').length ??
    0;
  const uniqueFormats =
    profileStats?.unique_formats ?? new Set(collection?.map((i: any) => i.format)).size ?? 0;

  return (
    <View className="flex-1 bg-neutral-950">
      <StatusBar style="light" />
      <Stack.Screen options={{ headerShown: false }} />

      <CommunityHeaderNav activeTab="profile" userId={id} />
      
      <View className="pt-4 pb-4 bg-black border-b border-neutral-800 flex-row items-center justify-between px-4">
        <Pressable 
          onPress={() => {
            if (from === 'community') {
              router.push('/community' as any);
            } else if (from === 'stack') {
              router.push('/' as any);
            } else {
              router.back();
            }
          }} 
          className="p-2"
        >
          <Ionicons name="arrow-back" size={24} color="#f59e0b" />
        </Pressable>
        <Text className="text-white font-bold text-lg font-mono uppercase flex-1 text-center px-4" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.4}>
          {profile.username ? `${profile.username} PROFILE` : 'PROFILE'}
        </Text>
        <Pressable 
            onPress={() => {
                Share.share({
                    message: `Check out ${profile?.username || 'this member'}'s collection on Tracking!\n\nhttps://mediatracking.app/profile/${id}?tab=${activeTab}`,
                });
            }} 
            className="p-2"
        >
            <Ionicons name="share-outline" size={24} color="#f59e0b" />
        </Pressable>
      </View>

      <ScrollView className="flex-1" contentContainerStyle={{ paddingBottom: 120 }}>
        {isDesktop ? (
          <View className="flex-row items-center justify-center gap-10 mt-6 px-8 max-w-[1200px] mx-auto w-full">
            {/* Shrunken Compact MemberCard on Left */}
            <View style={{ width: 340, maxWidth: 360 }}>
              <MemberCard
                 userId={id}
                 profile={profile}
                 isReadOnly={!isOwnProfile}
                 onEditPress={isOwnProfile ? () => router.push('/settings' as any) : undefined}
                 onAvatarPress={isOwnProfile ? () => router.push('/settings' as any) : undefined}
              />
            </View>

            {/* User Info on Right */}
            <View className="flex-1 items-start">
              <Text className="text-amber-500 font-bold text-3xl font-mono">
                {profile.username || 'Anonymous User'}
              </Text>
              {profile.bio && (
                <Text className="text-neutral-400 font-mono mt-2 text-sm leading-5 max-w-lg">
                  {profile.bio}
                </Text>
              )}

              {profile.created_at && (
                <View className="mt-3 bg-neutral-900 border border-neutral-800 px-3 py-1 rounded-full flex-row items-center gap-1.5">
                  <Ionicons name="calendar-outline" size={10} color="#666" />
                  <Text className="text-neutral-500 font-mono text-[9px] font-bold uppercase tracking-wider">
                    MEMBER SINCE {new Date(profile.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }).toUpperCase()}
                  </Text>
                </View>
              )}

              {profile.letterboxd_username && (
                <Pressable
                  onPress={() => Linking.openURL(`https://letterboxd.com/${profile.letterboxd_username}`)}
                  className="mt-3 flex-row items-center bg-neutral-900 border border-neutral-800 px-4 py-2 rounded-full"
                >
                  <Ionicons name="link" size={12} color="#f59e0b" />
                  <Text className="text-amber-500 font-mono text-xs ml-2 uppercase font-bold tracking-wider">
                    LETTERBOXD: @{profile.letterboxd_username}
                  </Text>
                </Pressable>
              )}

              {(profile.movie_preferences?.length || profile.format_preferences?.length) && (
                <View className="flex-row flex-wrap gap-2 mt-3">
                  {profile.movie_preferences?.map((pref: string) => (
                    <View key={pref} className="bg-amber-500/10 border border-amber-500/30 px-2 py-1 rounded">
                      <Text className="text-amber-500 font-mono text-[8px] font-bold uppercase">{pref}</Text>
                    </View>
                  ))}
                  {profile.format_preferences?.map((pref: string) => (
                    <View key={pref} className="bg-neutral-800 border border-neutral-700 px-2 py-1 rounded">
                      <Text className="text-neutral-400 font-mono text-[8px] font-bold uppercase">{pref}</Text>
                    </View>
                  ))}
                </View>
              )}

              <View className="flex-row items-center gap-8 mt-5">
                <View className="items-start">
                  <Text className="text-white font-bold text-lg font-mono">{totalItems}</Text>
                  <Text className="text-neutral-600 font-mono text-xs">TITLES</Text>
                </View>
                <View className="items-start">
                  <Text className="text-white font-bold text-lg font-mono">{followers?.length || 0}</Text>
                  <Text className="text-neutral-600 font-mono text-xs">FOLLOWERS</Text>
                </View>
                <View className="items-start">
                  <Text className="text-white font-bold text-lg font-mono">{following?.length || 0}</Text>
                  <Text className="text-neutral-600 font-mono text-xs">FOLLOWING</Text>
                </View>
                {id !== currentUserId && (
                  <View className="items-start">
                    <Text className="text-amber-500 font-bold text-lg font-mono">{commonItems.length}</Text>
                    <Text className="text-neutral-600 font-mono text-xs">COMMON</Text>
                  </View>
                )}
              </View>

              {!isOwnProfile && (
                <View className="flex-row gap-2 mt-6">
                  <Pressable 
                    onPress={handleToggleFollow}
                    disabled={toggleFollowMutation.isPending}
                    className={`flex-row h-10 px-4 rounded-xl border-2 items-center justify-center ${isFollowing ? 'border-neutral-800 bg-neutral-900/40' : 'border-amber-500 bg-amber-500/10'}`}
                  >
                    <Ionicons 
                      name={isFollowing ? "person-remove-outline" : "person-add-outline"} 
                      size={14} 
                      color={isFollowing ? "#525252" : "#f59e0b"} 
                    />
                    <Text className={`font-mono font-bold text-[10px] ml-2 ${isFollowing ? 'text-neutral-500' : 'text-amber-500'}`}>
                      {isFollowing ? 'UNFOLLOW' : 'TRACK'}
                    </Text>
                  </Pressable>

                  {isFollowing && (
                    <Pressable 
                      onPress={handleToggleTopFive}
                      disabled={toggleTopFiveMutation.isPending}
                      className={`px-3 h-10 rounded-xl border-2 items-center justify-center ${isTopFive ? 'border-amber-500 bg-amber-500/10' : 'border-neutral-800 bg-neutral-900/40'}`}
                    >
                      <Ionicons 
                        name={isTopFive ? "star" : "star-outline"} 
                        size={14} 
                        color={isTopFive ? "#f59e0b" : "#525252"} 
                      />
                      <Text className={`font-mono font-bold text-[8px] mt-0.5 tracking-widest ${isTopFive ? 'text-amber-500' : 'text-neutral-500'}`}>
                        TOP 5
                      </Text>
                    </Pressable>
                  )}

                  <Pressable 
                    onPress={() => router.push(`/profile/chat/${id}`)}
                    className="flex-row h-10 px-4 rounded-xl border border-neutral-800 bg-neutral-900 items-center justify-center"
                  >
                    <Ionicons name="chatbubbles-outline" size={14} color="#f59e0b" />
                    <Text className="font-mono font-bold text-[10px] text-amber-500 ml-2">MESSAGE</Text>
                  </Pressable>
                </View>
              )}
            </View>
          </View>
        ) : (
          <View className="items-center mt-6 px-4">
            <MemberCard
               userId={id}
               profile={profile}
               isReadOnly={!isOwnProfile}
               onEditPress={isOwnProfile ? () => router.push('/settings' as any) : undefined}
               onAvatarPress={isOwnProfile ? () => router.push('/settings' as any) : undefined}
            />
            <Text className="text-amber-500 font-bold text-2xl font-mono mt-6">
              {profile.username || 'Anonymous User'}
            </Text>
            {profile.bio && (
              <Text className="text-neutral-400 font-mono text-center mt-3 px-6 text-sm leading-5">
                {profile.bio}
              </Text>
            )}

            {profile.created_at && (
              <View className="mt-3 bg-neutral-900 border border-neutral-800 px-3 py-1 rounded-full flex-row items-center gap-1.5">
                <Ionicons name="calendar-outline" size={10} color="#666" />
                <Text className="text-neutral-500 font-mono text-[9px] font-bold uppercase tracking-wider">
                  MEMBER SINCE {new Date(profile.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }).toUpperCase()}
                </Text>
              </View>
            )}

            {profile.letterboxd_username && (
              <Pressable
                onPress={() => Linking.openURL(`https://letterboxd.com/${profile.letterboxd_username}`)}
                className="mt-4 flex-row items-center bg-neutral-900 border border-neutral-800 px-4 py-2 rounded-full"
              >
                <Ionicons name="link" size={12} color="#f59e0b" />
                <Text className="text-amber-500 font-mono text-xs ml-2 uppercase font-bold tracking-wider">
                  LETTERBOXD: @{profile.letterboxd_username}
                </Text>
              </Pressable>
            )}

            {(profile.movie_preferences?.length || profile.format_preferences?.length) && (
              <View className="flex-row flex-wrap justify-center gap-2 mt-4 px-6">
                {profile.movie_preferences?.map((pref: string) => (
                  <View key={pref} className="bg-amber-500/10 border border-amber-500/30 px-2 py-1 rounded">
                    <Text className="text-amber-500 font-mono text-[8px] font-bold uppercase">{pref}</Text>
                  </View>
                ))}
                {profile.format_preferences?.map((pref: string) => (
                  <View key={pref} className="bg-neutral-800 border border-neutral-700 px-2 py-1 rounded">
                    <Text className="text-neutral-400 font-mono text-[8px] font-bold uppercase">{pref}</Text>
                  </View>
                ))}
              </View>
            )}

            <View className="flex-row items-center gap-8 mt-6">
              <View className="items-center">
                <Text className="text-white font-bold text-lg font-mono">{totalItems}</Text>
                <Text className="text-neutral-600 font-mono text-xs">TITLES</Text>
              </View>
              <View className="items-center">
                <Text className="text-white font-bold text-lg font-mono">{followers?.length || 0}</Text>
                <Text className="text-neutral-600 font-mono text-xs">FOLLOWERS</Text>
              </View>
              <View className="items-center">
                <Text className="text-white font-bold text-lg font-mono">{following?.length || 0}</Text>
                <Text className="text-neutral-600 font-mono text-xs">FOLLOWING</Text>
              </View>
              {id !== currentUserId && (
                <View className="items-center">
                  <Text className="text-amber-500 font-bold text-lg font-mono">{commonItems.length}</Text>
                  <Text className="text-neutral-600 font-mono text-xs">COMMON</Text>
                </View>
              )}
            </View>

            {!isOwnProfile && (
              <View className="flex-row gap-2 mt-8 px-6 w-full max-w-sm justify-center">
                <Pressable 
                  onPress={handleToggleFollow}
                  disabled={toggleFollowMutation.isPending}
                  className={`flex-1 flex-row h-12 rounded-xl border-2 items-center justify-center ${isFollowing ? 'border-neutral-800 bg-neutral-900/40' : 'border-amber-500 bg-amber-500/10'}`}
                >
                  <Ionicons 
                    name={isFollowing ? "person-remove-outline" : "person-add-outline"} 
                    size={16} 
                    color={isFollowing ? "#525252" : "#f59e0b"} 
                  />
                  <Text className={`font-mono font-bold text-[10px] ml-2 ${isFollowing ? 'text-neutral-500' : 'text-amber-500'}`}>
                    {isFollowing ? 'UNFOLLOW' : 'TRACK'}
                  </Text>
                </Pressable>

                {isFollowing && (
                  <Pressable 
                    onPress={handleToggleTopFive}
                    disabled={toggleTopFiveMutation.isPending}
                    className={`px-4 h-12 rounded-xl border-2 items-center justify-center ${isTopFive ? 'border-amber-500 bg-amber-500/10' : 'border-neutral-800 bg-neutral-900/40'}`}
                  >
                    <Ionicons 
                      name={isTopFive ? "star" : "star-outline"} 
                      size={16} 
                      color={isTopFive ? "#f59e0b" : "#525252"} 
                    />
                    <Text className={`font-mono font-bold text-[8px] mt-1 tracking-widest ${isTopFive ? 'text-amber-500' : 'text-neutral-500'}`}>
                      TOP 5
                    </Text>
                  </Pressable>
                )}

                <Pressable 
                  onPress={() => router.push(`/profile/chat/${id}`)}
                  className="flex-1 flex-row h-12 rounded-xl border border-neutral-800 bg-neutral-900 items-center justify-center"
                >
                  <Ionicons name="chatbubbles-outline" size={16} color="#f59e0b" />
                  <Text className="font-mono font-bold text-[10px] text-amber-500 ml-2">MESSAGE</Text>
                </Pressable>
              </View>
            )}
          </View>
        )}

        {/* User's Swap Meet Carousel */}
        <UserSwapMeetCarousel
          userId={id}
          username={profile?.username}
          isOwnProfile={isOwnProfile}
        />

        <View className="border-b border-neutral-800 mt-4 mb-4">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16 }}>
            <Pressable onPress={() => setActiveTab('on-display')} className={`px-4 py-3 items-center justify-center border-b-2 ${activeTab === 'on-display' ? 'border-amber-500' : 'border-transparent'}`}>
              <Text adjustsFontSizeToFit numberOfLines={1} className={`font-mono text-[10px] text-center font-bold ${activeTab === 'on-display' ? 'text-amber-500' : 'text-neutral-500'}`}>ON DISPLAY</Text>
            </Pressable>
            <Pressable onPress={() => setActiveTab('collection')} className={`px-4 py-3 items-center justify-center border-b-2 ${activeTab === 'collection' ? 'border-amber-500' : 'border-transparent'}`}>
              <Text adjustsFontSizeToFit numberOfLines={1} className={`font-mono text-[10px] text-center font-bold ${activeTab === 'collection' ? 'text-amber-500' : 'text-neutral-500'}`}>COLLECTION</Text>
            </Pressable>
            <Pressable onPress={() => setActiveTab('wishlist')} className={`px-4 py-3 items-center justify-center border-b-2 ${activeTab === 'wishlist' ? 'border-pink-500' : 'border-transparent'}`}>
              <Text adjustsFontSizeToFit numberOfLines={1} className={`font-mono text-[10px] text-center font-bold ${activeTab === 'wishlist' ? 'text-pink-500' : 'text-neutral-500'}`}>WANTED</Text>
            </Pressable>
            <Pressable onPress={() => setActiveTab('grails')} className={`px-4 py-3 items-center justify-center border-b-2 ${activeTab === 'grails' ? 'border-amber-400' : 'border-transparent'}`}>
              <Text adjustsFontSizeToFit numberOfLines={1} className={`font-mono text-[10px] text-center font-bold ${activeTab === 'grails' ? 'text-amber-400' : 'text-neutral-500'}`}>GRAILS</Text>
            </Pressable>
            <Pressable onPress={() => setActiveTab('stacks')} className={`px-4 py-3 items-center justify-center border-b-2 ${activeTab === 'stacks' ? 'border-amber-500' : 'border-transparent'}`}>
              <Text adjustsFontSizeToFit numberOfLines={1} className={`font-mono text-[10px] text-center font-bold ${activeTab === 'stacks' ? 'text-amber-500' : 'text-neutral-500'}`}>STACKS</Text>
            </Pressable>
            <Pressable onPress={() => setActiveTab('guestbook')} className={`px-4 py-3 items-center justify-center border-b-2 ${activeTab === 'guestbook' ? 'border-amber-500' : 'border-transparent'}`}>
              <Text adjustsFontSizeToFit numberOfLines={1} className={`font-mono text-[10px] text-center font-bold ${activeTab === 'guestbook' ? 'text-amber-500' : 'text-neutral-500'}`}>GUESTBOOK</Text>
            </Pressable>
            <Pressable onPress={() => setActiveTab('bin')} className={`px-4 py-3 items-center justify-center border-b-2 ${activeTab === 'bin' ? 'border-emerald-500' : 'border-transparent'}`}>
              <Text adjustsFontSizeToFit numberOfLines={1} className={`font-mono text-[10px] text-center font-bold ${activeTab === 'bin' ? 'text-emerald-500' : 'text-neutral-500'}`}>THE BIN</Text>
            </Pressable>
            {id !== currentUserId && (
              <Pressable onPress={() => setActiveTab('in-common')} className={`px-4 py-3 items-center justify-center border-b-2 ${activeTab === 'in-common' ? 'border-amber-500' : 'border-transparent'}`}>
                <Text adjustsFontSizeToFit numberOfLines={1} className={`font-mono text-[10px] text-center font-bold ${activeTab === 'in-common' ? 'text-amber-500' : 'text-neutral-500'}`}>IN COMMON</Text>
              </Pressable>
            )}
          </ScrollView>
        </View>

        <DesktopContainer style={{ maxWidth: 1400, width: '100%', alignSelf: 'center', paddingHorizontal: 16 }}>
          {activeTab !== 'analytics' && activeTab !== 'guestbook' && activeTab !== 'stacks' && activeTab !== 'bin' && (
            <>
              <View className="mb-4">
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {['ALL', 'VHS', 'DVD', 'BluRay', '4K', 'Digital', 'MULTI-PACK', 'HAS EDITION', 'BOOTLEG'].map(f => {
                   const isSelected = f === 'ALL' ? formatFilter === null : formatFilter === f;
                   const labelText = f === 'BluRay' ? 'BLU-RAY' : f.toUpperCase();
                   return (
                     <Pressable 
                       key={f} 
                       onPress={() => setFormatFilter(f === 'ALL' ? null : (isSelected ? null : f))} 
                       className={`px-3 py-1 rounded-full border ${isSelected ? 'bg-amber-500/20 border-amber-500/50' : 'bg-neutral-900 border-neutral-800'}`}
                     >
                       <Text className={`font-mono text-[10px] uppercase font-bold ${isSelected ? 'text-amber-500' : 'text-neutral-500'}`}>{labelText}</Text>
                     </Pressable>
                   );
                })}
              </ScrollView>
            </View>

            <View className="bg-neutral-900 mb-6 p-4 rounded-xl border border-neutral-800 z-50">
                <View className="flex-row items-center gap-2 mb-2 flex-wrap">
                  <Text className="text-neutral-500 font-mono text-[9px] uppercase tracking-tighter mr-1">SORT:</Text>
                  {[{ id: 'recent', label: 'RECENT' }, { id: 'title', label: 'NAME' }, { id: 'release', label: 'YEAR' }, { id: 'rating', label: 'RATING' }, { id: 'value', label: 'VALUE' }].map((s: any) => (
                    <Pressable key={s.id} onPress={() => { if (sortBy === s.id) setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc'); else { setSortBy(s.id); setSortOrder(s.id === 'title' || s.id === 'release' ? 'asc' : 'desc'); } }} className={`px-2 py-1 rounded border flex-row items-center gap-1 ${sortBy === s.id ? 'bg-amber-500/10 border-amber-500/40' : 'bg-neutral-950 border-neutral-800'}`}>
                      <Text className={`font-mono text-[8px] font-bold ${sortBy === s.id ? 'text-amber-500' : 'text-neutral-500'}`}>{s.label}</Text>
                      {sortBy === s.id && <Ionicons name={sortOrder === 'asc' ? 'chevron-up' : 'chevron-down'} size={8} color="#f59e0b" />}
                    </Pressable>
                  ))}
                  {sortBy === 'title' && (
                    <Pressable 
                      onPress={() => setUseFranchiseSort(!useFranchiseSort)} 
                      className={`px-2 py-1 rounded border flex-row items-center gap-1 ${useFranchiseSort ? 'bg-amber-500/10 border-amber-500/40' : 'bg-neutral-950 border-neutral-800'}`}
                    >
                      <Ionicons name={useFranchiseSort ? "layers" : "layers-outline"} size={8} color={useFranchiseSort ? "#f59e0b" : "#666"} />
                      <Text className={`font-mono text-[8px] font-bold ${useFranchiseSort ? 'text-amber-500' : 'text-neutral-500'}`}>FRANCHISE</Text>
                    </Pressable>
                  )}
                </View>

                <View className="flex-row items-center gap-2 mt-2 flex-wrap">
                  <Text className="text-neutral-500 font-mono text-[9px] uppercase tracking-tighter mr-1">FILTERS:</Text>
                  <View className="flex-row bg-neutral-950 rounded border border-neutral-800 p-0.5 mr-2">
                    <Pressable onPress={() => setMediaTypeFilter(null)} className={`px-2 py-1 rounded ${mediaTypeFilter === null ? 'bg-neutral-800' : ''}`}><Text className={`font-mono text-[8px] font-bold ${mediaTypeFilter === null ? 'text-amber-500' : 'text-neutral-500'}`}>ALL</Text></Pressable>
                    <Pressable onPress={() => setMediaTypeFilter('movie')} className={`px-2 py-1 rounded ${mediaTypeFilter === 'movie' ? 'bg-neutral-800' : ''}`}><Text className={`font-mono text-[8px] font-bold ${mediaTypeFilter === 'movie' ? 'text-amber-500' : 'text-neutral-500'}`}>FILM</Text></Pressable>
                    <Pressable onPress={() => setMediaTypeFilter('tv')} className={`px-2 py-1 rounded ${mediaTypeFilter === 'tv' ? 'bg-neutral-800' : ''}`}><Text className={`font-mono text-[8px] font-bold ${mediaTypeFilter === 'tv' ? 'text-amber-500' : 'text-neutral-500'}`}>TV</Text></Pressable>
                  </View>

                  <Pressable 
                       onPress={() => setIsGenreDropdownOpen(true)}
                       className={`flex-row items-center gap-2 px-2 py-1 rounded border bg-neutral-950 ${genreFilter ? 'border-amber-500/50' : 'border-neutral-800'}`}
                    >
                       <Text className="text-neutral-500 font-mono text-[8px] uppercase tracking-tighter">GENRE:</Text>
                       <Text className={`font-mono text-[8px] font-bold uppercase ${genreFilter ? 'text-amber-500' : 'text-neutral-500'}`}>
                          {genreFilter || 'ALL'}
                       </Text>
                       <Ionicons name="chevron-down" size={8} color={genreFilter ? "#f59e0b" : "#444"} />
                  </Pressable>
                </View>

                {/* View Mode & Interactive Column Slider */}
                <View className="flex-row items-center justify-between mt-3 pt-3 border-t border-neutral-800/80 flex-wrap gap-3">
                  <View className="flex-row items-center gap-2">
                    <Text className="text-neutral-500 font-mono text-[9px] uppercase tracking-tighter mr-1">VIEW:</Text>
                    <View className="flex-row bg-neutral-950 rounded border border-neutral-800 p-0.5">
                      <Pressable onPress={() => { playSound('click'); setProfileViewMode('grid2'); setNumColumns(2); }} className={`px-2.5 py-1 rounded flex-row items-center gap-1 ${profileViewMode === 'grid2' ? 'bg-neutral-800' : ''}`}>
                        <Ionicons name="grid-outline" size={10} color={profileViewMode === 'grid2' ? '#f59e0b' : '#737373'} />
                        <Text className={`font-mono text-[8px] font-bold ${profileViewMode === 'grid2' ? 'text-amber-500' : 'text-neutral-500'}`}>2 COLS</Text>
                      </Pressable>
                      <Pressable onPress={() => { playSound('click'); setProfileViewMode('grid4'); setNumColumns(4); }} className={`px-2.5 py-1 rounded flex-row items-center gap-1 ${profileViewMode === 'grid4' ? 'bg-neutral-800' : ''}`}>
                        <Ionicons name="grid-outline" size={10} color={profileViewMode === 'grid4' ? '#f59e0b' : '#737373'} />
                        <Text className={`font-mono text-[8px] font-bold ${profileViewMode === 'grid4' ? 'text-amber-500' : 'text-neutral-500'}`}>4 COLS</Text>
                      </Pressable>
                      {isDesktop && (
                        <Pressable onPress={() => { playSound('click'); setProfileViewMode('grid6'); setNumColumns(6); }} className={`px-2.5 py-1 rounded flex-row items-center gap-1 ${profileViewMode === 'grid6' ? 'bg-neutral-800' : ''}`}>
                          <Ionicons name="grid-outline" size={10} color={profileViewMode === 'grid6' ? '#f59e0b' : '#737373'} />
                          <Text className={`font-mono text-[8px] font-bold ${profileViewMode === 'grid6' ? 'text-amber-500' : 'text-neutral-500'}`}>6 COLS</Text>
                        </Pressable>
                      )}
                      <Pressable onPress={() => { playSound('click'); setProfileViewMode('list'); }} className={`px-2.5 py-1 rounded flex-row items-center gap-1 ${profileViewMode === 'list' ? 'bg-neutral-800' : ''}`}>
                        <Ionicons name="list" size={10} color={profileViewMode === 'list' ? '#f59e0b' : '#737373'} />
                        <Text className={`font-mono text-[8px] font-bold ${profileViewMode === 'list' ? 'text-amber-500' : 'text-neutral-500'}`}>LIST</Text>
                      </Pressable>
                    </View>
                  </View>

                  {/* Interactive Column Slider & Lock */}
                  {profileViewMode !== 'list' && (
                    <View className="flex-row items-center flex-1 max-w-[240px] ml-auto">
                      {Platform.OS === 'web' ? (
                        <input
                          type="range"
                          min={1}
                          max={isDesktop ? 8 : 4}
                          step={1}
                          value={numColumns}
                          disabled={isSliderLocked}
                          onChange={(e) => {
                            if (!isSliderLocked) {
                              const val = Number(e.target.value);
                              setNumColumns(val);
                              if (val === 2) setProfileViewMode('grid2');
                              else if (val === 4) setProfileViewMode('grid4');
                              else if (val === 6) setProfileViewMode('grid6');
                              else setProfileViewMode('custom');
                            }
                          }}
                          style={{
                            flex: 1,
                            height: 24,
                            accentColor: isSliderLocked ? '#666' : '#f59e0b',
                            cursor: isSliderLocked ? 'not-allowed' : 'pointer',
                          }}
                        />
                      ) : (
                        <Slider 
                          style={{ flex: 1, height: 28 }} 
                          minimumValue={1} 
                          maximumValue={isDesktop ? 8 : 4} 
                          step={1} 
                          value={numColumns} 
                          onValueChange={(val) => { 
                            if (!isSliderLocked) {
                              setNumColumns(val); 
                              if (val === 2) setProfileViewMode('grid2');
                              else if (val === 4) setProfileViewMode('grid4');
                              else if (val === 6) setProfileViewMode('grid6');
                              else setProfileViewMode('custom');
                            }
                          }} 
                          minimumTrackTintColor={isSliderLocked ? "#666" : "#f59e0b"} 
                          maximumTrackTintColor="#333" 
                          thumbTintColor={isSliderLocked ? "#666" : "#f59e0b"} 
                          disabled={isSliderLocked}
                        />
                      )}
                      <Pressable 
                        onPress={() => {
                            setIsSliderLocked(!isSliderLocked);
                            playSound('click');
                        }} 
                        className={`ml-2 p-1 rounded-full ${isSliderLocked ? 'bg-amber-900/30' : 'bg-neutral-800'}`}
                      >
                        <Ionicons name={isSliderLocked ? "lock-closed" : "lock-open-outline"} size={14} color={isSliderLocked ? "#f59e0b" : "#666"} />
                      </Pressable>
                    </View>
                  )}
                </View>
            </View>

            <Modal visible={isGenreDropdownOpen} transparent animationType="fade" onRequestClose={() => setIsGenreDropdownOpen(false)}>
              <Pressable className="flex-1 bg-black/60 justify-center items-center p-6" onPress={() => setIsGenreDropdownOpen(false)}>
                <Pressable className="bg-neutral-900 border border-neutral-800 rounded-2xl w-full max-w-sm overflow-hidden" onPress={(e: any) => e.stopPropagation()}>
                  <View className="p-4 border-b border-neutral-800 flex-row justify-between items-center bg-neutral-950">
                    <Text className="text-amber-500 font-mono text-[10px] font-bold tracking-widest uppercase">Select Genre</Text>
                    <Pressable onPress={() => setIsGenreDropdownOpen(false)}><Ionicons name="close" size={18} color="#525252" /></Pressable>
                  </View>
                  <ScrollView style={{ maxHeight: 350 }}>
                    <Pressable onPress={() => { setGenreFilter(null); setIsGenreDropdownOpen(false); }} className={`px-5 py-3 border-b border-neutral-800/50 ${genreFilter === null ? 'bg-amber-500/10' : ''}`}><Text className={`font-mono text-[10px] font-bold ${genreFilter === null ? 'text-amber-500' : 'text-neutral-400'}`}>ALL GENRES</Text></Pressable>
                    {genres.map(g => (
                      <Pressable key={g} onPress={() => { setGenreFilter(g); setIsGenreDropdownOpen(false); }} className={`px-5 py-3 border-b border-neutral-800/50 ${genreFilter === g ? 'bg-amber-500/10' : ''}`}>
                        <Text className={`font-mono text-[10px] font-bold ${genreFilter === g ? 'text-amber-500' : 'text-neutral-400'}`}>{g}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </Pressable>
              </Pressable>
            </Modal>
            </>
          )}
          {collectionLoading ? (
            <ActivityIndicator color="#f59e0b" className="mt-8" />
          ) : (
            <View>
              {activeTab === 'on-display' && (
                <View>
                  <View className="flex-row items-center justify-center mb-4 relative">
                    <Text className="text-white font-mono text-xs uppercase tracking-widest">ON DISPLAY / {onDisplayItems.length}</Text>
                    {id === currentUserId && onDisplayItems.length > 1 && (
                      <Pressable 
                        onPress={() => { setReorderType('display'); setReorderModalVisible(true); }}
                        className="absolute left-0 p-1 px-2 bg-neutral-900 border border-neutral-800 rounded flex-row items-center"
                      >
                        <Ionicons name="list" size={10} color="#f59e0b" style={{ marginRight: 4 }} />
                        <Text className="text-amber-500 font-mono text-[8px] font-bold">REORDER</Text>
                      </Pressable>
                    )}
                    <Pressable 
                      onPress={() => {
                        const itemsText = onDisplayItems.map((i: any, idx: number) => `${idx + 1}. ${i.movies?.title || i.shows?.name}`).join('\n');
                        const shareUrl = `https://mediatracking.app/profile/${id}?tab=on-display`;
                        setShareTitle("Share On Display");
                        setShareLinkMessage(`Check out ${profile.username}'s On Display items on Tracking!\n\n${shareUrl}`);
                        setShareTextMessage(`Check out ${profile.username}'s On Display items:\n\n${itemsText}\n\nView full collection: ${shareUrl}`);
                        setShareModalVisible(true);
                      }}
                      className="absolute right-0 p-2"
                    >
                      <Ionicons name="share-outline" size={16} color="#f59e0b" />
                    </Pressable>
                  </View>
                  {onDisplayItems.length > 0 ? (
                    <View className="flex-row flex-wrap justify-start">
                      {onDisplayItems.map((item: any) => {
                        const { cellStyle, cardWidth, cardHeight, isList } = getGridCardDimensions();
                        return (
                          <View key={item.id} style={cellStyle as any}>
                            <StackCard 
                              stack={[item]} 
                              width={cardWidth} 
                              height={cardHeight}
                              mode={isList ? 'list' : 'grid'}
                              isReadOnly={id !== currentUserId}
                              activeFormatFilter={formatFilter}
                              onPress={() => {
                                const isMovie = !!item.movies;
                                router.push({ 
                                  pathname: isMovie ? `/movie/${item.movie_id}` as any : `/show/${item.show_id}` as any, 
                                  params: { ownerId: id, from: from || undefined } 
                                });
                              }}
                            />
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <View className="bg-neutral-900 border border-neutral-800 rounded-lg p-6 items-center border-dashed">
                      <Text className="text-neutral-500 font-mono text-center">Nothing currently on display.</Text>
                    </View>
                  )}
                </View>
              )}

              {activeTab === 'grails' && (
                <View>
                  <View className="flex-row items-center justify-center mb-4 relative">
                    <Text className="text-white font-mono text-xs uppercase tracking-widest">THE GRAILS / {grails.length}</Text>
                    {id === currentUserId && grails.length > 1 && (
                      <Pressable 
                        onPress={() => { setReorderType('grail'); setReorderModalVisible(true); }}
                        className="absolute left-0 p-1 px-2 bg-neutral-900 border border-neutral-800 rounded flex-row items-center"
                      >
                        <Ionicons name="list" size={10} color="#f59e0b" style={{ marginRight: 4 }} />
                        <Text className="text-amber-500 font-mono text-[8px] font-bold">REORDER</Text>
                      </Pressable>
                    )}
                    <Pressable 
                      onPress={() => {
                        const itemsText = grails.map((i: any, idx: number) => `${idx + 1}. ${i.movies?.title || i.shows?.name}`).join('\n');
                        const shareUrl = `https://mediatracking.app/profile/${id}?tab=grails`;
                        setShareTitle("Share Grails");
                        setShareLinkMessage(`Check out ${profile.username}'s Grails on Tracking!\n\n${shareUrl}`);
                        setShareTextMessage(`Check out ${profile.username}'s Grails:\n\n${itemsText}\n\nView full collection: ${shareUrl}`);
                        setShareModalVisible(true);
                      }}
                      className="absolute right-0 p-2"
                    >
                      <Ionicons name="share-outline" size={16} color="#f59e0b" />
                    </Pressable>
                  </View>
                  {grails.length > 0 ? (
                    <View className="flex-row flex-wrap justify-start">
                      {grails.map((item: any) => {
                        const { cellStyle, cardWidth, cardHeight, isList } = getGridCardDimensions();
                        return (
                          <View key={item.id} style={cellStyle as any}>
                            <StackCard 
                              stack={[item]} 
                              width={cardWidth} 
                              height={cardHeight}
                              mode={isList ? 'list' : 'grid'}
                              isReadOnly={id !== currentUserId}
                              activeFormatFilter={formatFilter}
                              onPress={() => {
                                const isMovie = !!item.movies;
                                router.push({ 
                                  pathname: isMovie ? `/movie/${item.movie_id}` as any : `/show/${item.show_id}` as any, 
                                  params: { ownerId: id, from: from || undefined } 
                                });
                              }}
                            />
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <View className="bg-neutral-900 border border-neutral-800 rounded-lg p-6 items-center border-dashed">
                      <Text className="text-neutral-500 font-mono text-center">No Grails on display.</Text>
                    </View>
                  )}
                </View>
              )}

              {activeTab === 'collection' && (
                <View>
                  <View className="flex-row items-center justify-center mb-4 relative">
                    <Text className="text-white font-mono text-xs uppercase tracking-widest">COLLECTION / {stackedCollection.length}</Text>
                    <Pressable 
                      onPress={() => {
                        const itemsText = stackedCollection.map((s: any, idx: number) => `${idx + 1}. ${s[0].movies?.title || s[0].shows?.name}`).join('\n');
                        const shareUrl = `https://mediatracking.app/profile/${id}?tab=collection`;
                        setShareTitle("Share Collection");
                        setShareLinkMessage(`Check out ${profile.username}'s Collection on Tracking!\n\n${shareUrl}`);
                        setShareTextMessage(`Check out ${profile.username}'s Collection:\n\n${itemsText}\n\nView full collection: ${shareUrl}`);
                        setShareModalVisible(true);
                      }}
                      className="absolute right-0 p-2"
                    >
                      <Ionicons name="share-outline" size={16} color="#f59e0b" />
                    </Pressable>
                  </View>
                  {stackedCollection.length > 0 ? (
                    <View className="flex-row flex-wrap justify-start">
                      {stackedCollection.slice(0, displayLimit).map((stack: any) => {
                        const { cellStyle, cardWidth, cardHeight, isList } = getGridCardDimensions();
                        return (
                          <View key={stack[0].id} style={cellStyle as any}>
                            <StackCard 
                              stack={stack} 
                              width={cardWidth} 
                              height={cardHeight}
                              mode={isList ? 'list' : 'grid'}
                              isReadOnly={id !== currentUserId}
                              activeFormatFilter={formatFilter}
                              onPress={() => {
                                const item = stack[0];
                                const isMovie = !!item.movies;
                                router.push({ 
                                  pathname: isMovie ? `/movie/${item.movie_id}` as any : `/show/${item.show_id}` as any, 
                                  params: { ownerId: id, from: from || undefined } 
                                });
                              }}
                            />
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <View className="p-6 items-center border-dashed border border-neutral-800 rounded-lg">
                      <Text className="text-neutral-500 font-mono text-center">Collection is empty.</Text>
                    </View>
                  )}

                  {stackedCollection.length > displayLimit && (
                    <Pressable 
                      onPress={() => setDisplayLimit(prev => prev + 50)}
                      className="mt-6 mb-12 bg-neutral-900 border border-neutral-800 py-3 rounded-lg items-center"
                    >
                      <Text className="text-amber-500 font-mono font-bold text-xs">LOAD MORE ({stackedCollection.length - displayLimit} REMAINING)</Text>
                    </Pressable>
                  )}
                </View>
              )}

              {activeTab === 'wishlist' && (
                <View>
                  <View className="flex-row items-center justify-center mb-4 relative">
                    <Text className="text-white font-mono text-xs uppercase tracking-widest">WANTED / {stackedWishlist.length}</Text>
                    <Pressable 
                      onPress={() => {
                        const itemsText = stackedWishlist.map((s: any, idx: number) => `${idx + 1}. ${s[0].movies?.title || s[0].shows?.name}`).join('\n');
                        const shareUrl = `https://mediatracking.app/profile/${id}?tab=wishlist`;
                        setShareTitle("Share Wishlist");
                        setShareLinkMessage(`Check out ${profile.username}'s Wishlist on Tracking!\n\n${shareUrl}`);
                        setShareTextMessage(`Check out ${profile.username}'s Wishlist:\n\n${itemsText}\n\nView full wishlist: ${shareUrl}`);
                        setShareModalVisible(true);
                      }}
                      className="absolute right-0 p-2"
                    >
                      <Ionicons name="share-outline" size={16} color="#f59e0b" />
                    </Pressable>
                  </View>
                  {stackedWishlist.length > 0 ? (
                    <View className="flex-row flex-wrap justify-start">
                      {stackedWishlist.slice(0, displayLimit).map((stack: any) => {
                        const { cellStyle, cardWidth, cardHeight, isList } = getGridCardDimensions();
                        return (
                          <View key={stack[0].id} style={cellStyle as any}>
                            <StackCard 
                              stack={stack} 
                              width={cardWidth} 
                              height={cardHeight}
                              mode={isList ? 'list' : 'grid'}
                              isReadOnly={id !== currentUserId}
                              activeFormatFilter={formatFilter}
                              onPress={() => {
                                const item = stack[0];
                                const isMovie = !!item.movies;
                                router.push({ 
                                  pathname: isMovie ? `/movie/${item.movie_id}` as any : `/show/${item.show_id}` as any, 
                                  params: { ownerId: id, from: from || undefined } 
                                });
                              }}
                            />
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <View className="p-6 items-center border-dashed border border-neutral-800 rounded-lg">
                      <Text className="text-neutral-500 font-mono text-center">Wishlist is empty.</Text>
                    </View>
                  )}

                  {stackedWishlist.length > displayLimit && (
                    <Pressable 
                      onPress={() => setDisplayLimit(prev => prev + 50)}
                      className="mt-6 mb-12 bg-neutral-900 border border-neutral-800 py-3 rounded-lg items-center"
                    >
                      <Text className="text-amber-500 font-mono font-bold text-xs">LOAD MORE ({stackedWishlist.length - displayLimit} REMAINING)</Text>
                    </Pressable>
                  )}
                </View>
              )}

              {activeTab === 'in-common' && (
                <View>
                  <View className="flex-row items-center justify-center mb-4 relative">
                    <Text className="text-white font-mono text-xs uppercase tracking-widest">IN COMMON / {stackedCommon.length}</Text>
                  </View>
                  {stackedCommon.length > 0 ? (
                    <View className="flex-row flex-wrap justify-start">
                      {stackedCommon.slice(0, displayLimit).map((stack: any) => {
                        const { cellStyle, cardWidth, cardHeight, isList } = getGridCardDimensions();
                        return (
                          <View key={stack[0].id} style={cellStyle as any}>
                            <StackCard 
                              stack={stack} 
                              width={cardWidth} 
                              height={cardHeight}
                              mode={isList ? 'list' : 'grid'}
                              isReadOnly={true}
                              activeFormatFilter={formatFilter}
                              onPress={() => {
                                const item = stack[0];
                                const isMovie = !!item.movies;
                                router.push({ 
                                  pathname: isMovie ? `/movie/${item.movie_id}` as any : `/show/${item.show_id}` as any, 
                                  params: { ownerId: id, from: from || undefined } 
                                });
                              }}
                            />
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <View className="p-6 items-center border-dashed border border-neutral-800 rounded-lg">
                      <Text className="text-neutral-500 font-mono text-center">No items in common.</Text>
                    </View>
                  )}

                  {stackedCommon.length > displayLimit && (
                    <Pressable 
                      onPress={() => setDisplayLimit(prev => prev + 50)}
                      className="mt-6 mb-12 bg-neutral-900 border border-neutral-800 py-3 rounded-lg items-center"
                    >
                      <Text className="text-amber-500 font-mono font-bold text-xs">LOAD MORE ({stackedCommon.length - displayLimit} REMAINING)</Text>
                    </Pressable>
                  )}
                </View>
              )}

              {activeTab === 'bin' && (
                <View>
                  <View className="flex-row items-center justify-between mb-4">
                    <Text className="text-white font-mono text-xs uppercase tracking-widest">THE BIN / {binListings.length}</Text>
                    <View className="flex-row items-center gap-2">
                      {isOwnProfile && (
                        <Pressable
                          onPress={() => {
                            playSound('click');
                            setEditingBinListing(null);
                            setCreateBinListingVisible(true);
                          }}
                          className="bg-amber-500 px-3 py-1.5 rounded-lg flex-row items-center gap-1"
                        >
                          <Ionicons name="add-circle" size={13} color="#000" />
                          <Text className="text-black font-mono text-[9px] font-bold">POST LISTING</Text>
                        </Pressable>
                      )}
                      <Pressable 
                        onPress={() => {
                          const itemsText = binListings.map((i, idx) => `${idx + 1}. ${i.title} (${i.format})`).join('\n');
                          const shareUrl = `https://mediatracking.app/profile/${id}?tab=bin`;
                          setShareTitle("Share Shop/Bin");
                          setShareLinkMessage(`Check out what ${profile.username} is selling/trading on Tracking!\n\n${shareUrl}`);
                          setShareTextMessage(`Check out what ${profile.username} is selling/trading:\n\n${itemsText}\n\nBrowse shop: ${shareUrl}`);
                          setShareModalVisible(true);
                        }}
                        className="p-2"
                      >
                        <Ionicons name="share-outline" size={16} color="#f59e0b" />
                      </Pressable>
                    </View>
                  </View>
                  {binListings.length > 0 ? (
                    <View className="flex-row flex-wrap justify-between">
                      {binListings.map((item) => {
                        const imgUrl = getListingPrimaryImage(item, 'w300');
                        const platInfo = item.platform ? PLATFORM_META[item.platform] : null;
                        return (
                          <Pressable 
                            key={item.id} 
                            onPress={() => {
                              playSound('click');
                              if (item.external_url) {
                                Linking.openURL(item.external_url);
                              } else if (!isOwnProfile) {
                                router.push(`/profile/chat/${item.user_id}` as any);
                              }
                            }}
                            className="w-[48%] mb-4 bg-neutral-900 rounded-xl overflow-hidden border border-neutral-800"
                          >
                            <View className="relative bg-neutral-950">
                              {imgUrl ? (
                                <Image source={{ uri: imgUrl }} className="w-full aspect-[3/4]" contentFit="cover" />
                              ) : (
                                <View className="w-full aspect-[3/4] items-center justify-center">
                                  <Ionicons name="videocam-outline" size={28} color="#404040" />
                                </View>
                              )}
                              <View className="absolute top-2 left-2 flex-row gap-1 flex-wrap">
                                {platInfo && (
                                  <View style={{ backgroundColor: 'rgba(0,0,0,0.85)', borderColor: platInfo.border, borderWidth: 1 }} className="px-2 py-0.5 rounded">
                                    <Text style={{ color: platInfo.color }} className="font-mono text-[8px] font-bold">{platInfo.shortLabel}</Text>
                                  </View>
                                )}
                                {item.for_trade && (
                                  <View className="bg-blue-500 px-2 py-0.5 rounded shadow-sm">
                                    <Text className="text-white font-mono text-[8px] font-bold">TRADE</Text>
                                  </View>
                                )}
                              </View>
                              {item.for_sale && item.price !== null && (
                                <View className="absolute bottom-2 right-2 bg-black/85 px-2 py-1 rounded border border-emerald-500/30">
                                  <Text className="text-emerald-400 font-mono text-[10px] font-bold">{formatListingPrice(item.price)}</Text>
                                </View>
                              )}
                              {item.status === 'sold' && (
                                <View className="absolute inset-0 bg-black/60 items-center justify-center">
                                  <View className="border-2 border-red-500 bg-black/80 px-2.5 py-1 rounded">
                                    <Text className="text-red-500 font-mono text-xs font-bold tracking-widest">SOLD</Text>
                                  </View>
                                </View>
                              )}
                            </View>
                            <View className="p-2.5">
                              <Text className="text-white font-mono text-[10px] font-bold" numberOfLines={1}>{item.title}</Text>
                              <Text className="text-neutral-500 font-mono text-[8px] uppercase mt-0.5">
                                {item.format}{item.condition ? ` • ${item.condition}` : ''}
                              </Text>
                              {item.external_url && platInfo && item.status === 'active' && (
                                <Text style={{ color: platInfo.color }} className="font-mono text-[8px] font-bold mt-1">
                                  BUY ON {platInfo.shortLabel} ↗
                                </Text>
                              )}
                              {isOwnProfile && (
                                <View className="flex-row gap-1.5 mt-2 pt-2 border-t border-neutral-800">
                                  <Pressable
                                    onPress={(e) => {
                                      e.stopPropagation();
                                      handleToggleBinSold(item);
                                    }}
                                    className="flex-1 bg-neutral-800 border border-neutral-700 py-1 rounded items-center"
                                  >
                                    <Text className="text-emerald-400 font-mono text-[8px] font-bold">
                                      {item.status === 'sold' ? 'RELIST' : 'MARK SOLD'}
                                    </Text>
                                  </Pressable>
                                  <Pressable
                                    onPress={(e) => {
                                      e.stopPropagation();
                                      setEditingBinListing(item);
                                      setCreateBinListingVisible(true);
                                    }}
                                    className="px-2 bg-neutral-800 border border-neutral-700 py-1 rounded items-center justify-center"
                                  >
                                    <Ionicons name="pencil" size={10} color="#f59e0b" />
                                  </Pressable>
                                  <Pressable
                                    onPress={(e) => {
                                      e.stopPropagation();
                                      handleDeleteBinListing(item);
                                    }}
                                    className="px-2 bg-neutral-800 border border-red-900/60 py-1 rounded items-center justify-center"
                                  >
                                    <Ionicons name="trash-outline" size={10} color="#f87171" />
                                  </Pressable>
                                </View>
                              )}
                            </View>
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : (
                    <View className="bg-neutral-900 border border-neutral-800 rounded-lg p-8 items-center border-dashed">
                      <Ionicons name="cart-outline" size={32} color="#262626" />
                      <Text className="text-neutral-500 font-mono text-center mt-2">The bin is empty.</Text>
                      <Text className="text-neutral-700 font-mono text-[9px] text-center mt-1">
                        {isOwnProfile
                          ? 'Post tapes or discs with eBay, Mercari, Vinted, or Whatnot links.'
                          : 'No active marketplace listings right now.'}
                      </Text>
                    </View>
                  )}
                  <CreateListingModal
                    visible={createBinListingVisible}
                    onClose={() => {
                      setCreateBinListingVisible(false);
                      setEditingBinListing(null);
                    }}
                    userId={currentUserId}
                    initialListing={editingBinListing}
                  />
                </View>
              )}

              {activeTab === 'analytics' && (
                <View>
                  <View className="flex-row gap-3 mb-6">
                    <View className="flex-1 bg-neutral-900 p-3 rounded-lg border border-neutral-800 items-center">
                      <Text className="text-2xl font-bold text-white font-mono">{totalItems}</Text>
                      <Text className="text-[10px] text-neutral-500 font-bold tracking-widest uppercase mt-1">Movies</Text>
                    </View>
                    <View className="flex-1 bg-neutral-900 p-3 rounded-lg border border-neutral-800 items-center">
                      <Text className="text-2xl font-bold text-amber-500 font-mono">{totalGrails}</Text>
                      <Text className="text-[10px] text-neutral-500 font-bold tracking-widest uppercase mt-1">Grails</Text>
                    </View>
                    <View className="flex-1 bg-neutral-900 p-3 rounded-lg border border-neutral-800 items-center">
                      <Text className="text-2xl font-bold text-white font-mono">{uniqueFormats}</Text>
                      <Text className="text-[10px] text-neutral-500 font-bold tracking-widest uppercase mt-1">Formats</Text>
                    </View>
                  </View>
                  <StatsSection collection={collection} userId={id} />
                </View>
              )}

              {activeTab === 'guestbook' && (
                <View>
                  {/* Write comment input */}
                  <View className="bg-neutral-900/50 border border-neutral-800 rounded-xl p-4 mb-6">
                    <Text className="text-neutral-500 font-mono text-[9px] uppercase font-bold tracking-widest mb-2">Leave a Message</Text>
                    <TextInput
                      className="bg-neutral-950 border border-neutral-800 text-white rounded-lg p-3 font-mono text-xs min-h-[60px] mb-2"
                      placeholder="Write in guestbook..."
                      placeholderTextColor="#525252"
                      multiline
                      value={guestbookInput}
                      onChangeText={setGuestbookInput}
                    />
                    <Pressable
                      disabled={addProfileCommentMutation.isPending || !guestbookInput.trim()}
                      onPress={async () => {
                        try {
                          await addProfileCommentMutation.mutateAsync({
                            profileId: id!,
                            content: guestbookInput
                          });
                          setGuestbookInput('');
                        } catch (e) {
                          Alert.alert('Error', 'Could not post comment');
                        }
                      }}
                      className={`px-4 py-2 rounded-lg items-center justify-center self-end border ${guestbookInput.trim() ? 'bg-amber-600/10 border-amber-600/50' : 'bg-neutral-950 border-neutral-900'}`}
                    >
                      <Text className={`font-mono text-xs font-bold ${guestbookInput.trim() ? 'text-amber-500' : 'text-neutral-600'}`}>POST TO BULLETIN</Text>
                    </Pressable>
                  </View>

                  {/* Combined Timeline Feed */}
                  {timelineFeed.length === 0 ? (
                    <View className="bg-neutral-900 border border-neutral-800 rounded-lg p-8 items-center border-dashed">
                      <Ionicons name="journal-outline" size={32} color="#262626" />
                      <Text className="text-neutral-500 font-mono text-center mt-2">The guestbook is empty.</Text>
                      <Text className="text-neutral-700 font-mono text-[9px] text-center mt-1">Leave a message for @{profile?.username || 'member'} above!</Text>
                    </View>
                  ) : (
                    timelineFeed.map((item: any, idx: number) => {
                      if (item.timeline_type === 'post') {
                        const hasMedia = item.movies || item.shows;
                        const mediaType = item.movies ? 'movie' : 'show';
                        const mediaId = item.movies?.id || item.shows?.id;
                        const mediaTitle = item.movies?.title || item.shows?.name;
                        const mediaYear = (item.movies?.release_date || item.shows?.first_air_date || '').slice(0, 4);

                        return (
                          <View key={`post-${item.id}-${idx}`} className="bg-neutral-900/40 border border-neutral-800/80 rounded-xl p-4 mb-4">
                            <View className="flex-row items-center justify-between mb-2">
                              <View className="flex-row items-center">
                                <Ionicons name="pin" size={12} color="#f59e0b" style={{ marginRight: 6 }} />
                                <Text className="text-amber-500 font-mono text-[9px] font-bold uppercase tracking-wider">BULLETIN NOTE</Text>
                              </View>
                              <Text className="text-neutral-600 font-mono text-[8px]">{new Date(item.created_at).toLocaleDateString()}</Text>
                            </View>
                            <Text className="text-white font-mono text-xs leading-5 mb-3">{item.content}</Text>
                            {hasMedia && (
                              <Pressable 
                                onPress={() => { if (mediaId) router.push(`/${mediaType}/${mediaId}?ownerId=${id}&from=${from || ''}`); }}
                                className="bg-neutral-950 border border-neutral-800/60 rounded-lg p-2 flex-row items-center"
                              >
                                <Image source={{ uri: getPosterUrl(item.movies?.poster_path || item.shows?.poster_path) || '' }} style={{ width: 24, height: 36, borderRadius: 4, marginRight: 8, backgroundColor: '#111' }} />
                                <View className="flex-1">
                                  <Text className="text-white font-mono text-[10px] font-bold" numberOfLines={1}>{mediaTitle?.toUpperCase()}</Text>
                                  <Text className="text-neutral-500 font-mono text-[8px] mt-0.5">{mediaYear} · {mediaType.toUpperCase()}</Text>
                                </View>
                                <Ionicons name="chevron-forward" size={12} color="#444" />
                              </Pressable>
                            )}
                          </View>
                        );
                      }

                      // Comment Item
                      const commentAuthor = item.author || {};
                      const isCommentAuthor = currentUserId === item.author_id;
                      const isProfileOwner = currentUserId === id;
                      const canDelete = isCommentAuthor || isProfileOwner;
                      const isEditing = editActiveId === item.id;
                      const replies = (guestbookComments || []).filter((r: any) => r.parent_id === item.id);

                      return (
                        <View key={`comment-${item.id}-${idx}`} className="bg-neutral-900/20 border border-neutral-800/40 rounded-xl p-4 mb-4">
                          <View className="flex-row">
                            <View className="w-8 h-8 rounded-full overflow-hidden bg-neutral-800 mr-3 border border-neutral-700 items-center justify-center">
                              {commentAuthor.avatar_url ? (
                                <Image source={{ uri: commentAuthor.avatar_url }} style={{ width: '100%', height: '100%' }} />
                              ) : (
                                <Ionicons name="person" size={14} color="#525252" />
                              )}
                            </View>

                            <View className="flex-1">
                              <View className="flex-row items-center justify-between mb-1">
                                <Text className="text-white font-mono text-xs font-bold">@{commentAuthor.username || 'member'}</Text>
                                <Text className="text-neutral-600 font-mono text-[8px]">{new Date(item.created_at).toLocaleDateString()}</Text>
                              </View>

                              {isEditing ? (
                                <View className="mt-1">
                                  <TextInput
                                    className="bg-neutral-950 border border-neutral-800 text-white rounded-lg p-2 font-mono text-xs min-h-[40px] mb-2"
                                    value={editInputText}
                                    onChangeText={setEditInputText}
                                    multiline
                                  />
                                  <View className="flex-row gap-2 justify-end">
                                    <Pressable 
                                      onPress={() => { setEditActiveId(null); setEditInputText(''); }}
                                      className="px-2 py-1 bg-neutral-950 border border-neutral-800 rounded"
                                    >
                                      <Text className="text-neutral-500 font-mono text-[9px] font-bold">CANCEL</Text>
                                    </Pressable>
                                    <Pressable 
                                      onPress={async () => {
                                        if (!editInputText.trim()) return;
                                        try {
                                          await updateProfileCommentMutation.mutateAsync({
                                            commentId: item.id,
                                            content: editInputText
                                          });
                                          setEditActiveId(null);
                                          setEditInputText('');
                                        } catch (e) {
                                          Alert.alert('Error', 'Failed to update comment');
                                        }
                                      }}
                                      className="px-2 py-1 bg-amber-600/10 border border-amber-600/50 rounded"
                                    >
                                      <Text className="text-amber-500 font-mono text-[9px] font-bold">SAVE</Text>
                                    </Pressable>
                                  </View>
                                </View>
                              ) : (
                                <Text className="text-neutral-300 font-mono text-xs leading-5">{item.content}</Text>
                              )}

                              {!isEditing && (
                                <View className="flex-row items-center gap-4 mt-2">
                                  <Pressable onPress={() => { setReplyActiveId(replyActiveId === item.id ? null : item.id); }} className="flex-row items-center">
                                    <Ionicons name="arrow-undo-outline" size={10} color="#737373" style={{ marginRight: 3 }} />
                                    <Text className="text-neutral-500 font-mono text-[9px] font-bold">REPLY</Text>
                                  </Pressable>

                                  {isCommentAuthor && (
                                    <Pressable onPress={() => { setEditActiveId(item.id); setEditInputText(item.content); }} className="flex-row items-center">
                                      <Ionicons name="create-outline" size={10} color="#737373" style={{ marginRight: 3 }} />
                                      <Text className="text-neutral-500 font-mono text-[9px] font-bold">EDIT</Text>
                                    </Pressable>
                                  )}

                                  {canDelete && (
                                    <Pressable 
                                      onPress={() => {
                                        Alert.alert('Delete Comment', 'Are you sure you want to delete this comment?', [
                                          { text: 'Cancel', style: 'cancel' },
                                          { 
                                            text: 'Delete', 
                                            style: 'destructive',
                                            onPress: async () => {
                                              try {
                                                await deleteProfileCommentMutation.mutateAsync({ commentId: item.id, profileId: id! });
                                              } catch (e) {
                                                Alert.alert('Error', 'Failed to delete comment');
                                              }
                                            }
                                          }
                                        ]);
                                      }} 
                                      className="flex-row items-center"
                                    >
                                      <Ionicons name="trash-outline" size={10} color="#ef4444" style={{ marginRight: 3 }} />
                                      <Text className="text-red-500/80 font-mono text-[9px] font-bold">DELETE</Text>
                                    </Pressable>
                                  )}
                                </View>
                              )}

                              {/* Inline Reply input */}
                              {replyActiveId === item.id && (
                                <View className="mt-3 bg-neutral-950/60 p-2 rounded-lg border border-neutral-800">
                                  <TextInput
                                    className="bg-neutral-950 border border-neutral-900 text-white rounded p-2 font-mono text-[10px] min-h-[30px] mb-2"
                                    placeholder="Write a reply..."
                                    placeholderTextColor="#444"
                                    value={replyInputMap[item.id] || ''}
                                    onChangeText={text => setReplyInputMap(prev => ({ ...prev, [item.id]: text }))}
                                  />
                                  <View className="flex-row justify-end gap-2">
                                    <Pressable onPress={() => setReplyActiveId(null)} className="px-2 py-1 bg-neutral-950 border border-neutral-900 rounded">
                                      <Text className="text-neutral-600 font-mono text-[8px] font-bold">CANCEL</Text>
                                    </Pressable>
                                    <Pressable 
                                      disabled={!replyInputMap[item.id]?.trim()}
                                      onPress={async () => {
                                        const rep = replyInputMap[item.id] || '';
                                        if (!rep.trim()) return;
                                        try {
                                          await addProfileCommentMutation.mutateAsync({
                                            profileId: id!,
                                            content: rep,
                                            parentId: item.id
                                          });
                                          setReplyActiveId(null);
                                          setReplyInputMap(prev => ({ ...prev, [item.id]: '' }));
                                        } catch (e) {
                                          Alert.alert('Error', 'Failed to send reply');
                                        }
                                      }}
                                      className="px-2 py-1 bg-amber-600/10 border border-amber-600/50 rounded"
                                    >
                                      <Text className="text-amber-500 font-mono text-[8px] font-bold">REPLY</Text>
                                    </Pressable>
                                  </View>
                                </View>
                              )}

                              {/* Nesting replies list */}
                              {replies.length > 0 && (
                                <View className="mt-3 pl-3 border-l border-neutral-800/80 gap-3">
                                  {replies.map((reply: any, rIdx: number) => {
                                    const rAuthor = reply.author || {};
                                    const isReplyEditing = editActiveId === reply.id;
                                    const canDeleteReply = currentUserId === reply.author_id || isProfileOwner;

                                    return (
                                      <View key={`reply-${reply.id}-${rIdx}`} className="flex-row">
                                        <View className="w-5 h-5 rounded-full overflow-hidden bg-neutral-800 mr-2 border border-neutral-700 items-center justify-center">
                                          {rAuthor.avatar_url ? (
                                            <Image source={{ uri: rAuthor.avatar_url }} style={{ width: '100%', height: '100%' }} />
                                          ) : (
                                            <Ionicons name="person" size={10} color="#525252" />
                                          )}
                                        </View>
                                        <View className="flex-1">
                                          <View className="flex-row items-center justify-between">
                                            <Text className="text-white font-mono text-[10px] font-bold">@{rAuthor.username || 'member'}</Text>
                                            <Text className="text-neutral-600 font-mono text-[7px]">{new Date(reply.created_at).toLocaleDateString()}</Text>
                                          </View>

                                          {isReplyEditing ? (
                                            <View className="mt-1">
                                              <TextInput
                                                className="bg-neutral-950 border border-neutral-800 text-white rounded p-1.5 font-mono text-[10px] min-h-[30px] mb-2"
                                                value={editInputText}
                                                onChangeText={setEditInputText}
                                              />
                                              <View className="flex-row gap-2 justify-end">
                                                <Pressable onPress={() => { setEditActiveId(null); setEditInputText(''); }} className="px-2 py-0.5 bg-neutral-950 border border-neutral-800 rounded">
                                                  <Text className="text-neutral-500 font-mono text-[7px] font-bold">CANCEL</Text>
                                                </Pressable>
                                                <Pressable 
                                                  onPress={async () => {
                                                    if (!editInputText.trim()) return;
                                                    try {
                                                      await updateProfileCommentMutation.mutateAsync({
                                                        commentId: reply.id,
                                                        content: editInputText
                                                      });
                                                      setEditActiveId(null);
                                                      setEditInputText('');
                                                    } catch (e) {
                                                      Alert.alert('Error', 'Failed to update reply');
                                                    }
                                                  }}
                                                  className="px-2 py-0.5 bg-amber-600/10 border border-amber-600/50 rounded"
                                                >
                                                  <Text className="text-amber-500 font-mono text-[7px] font-bold">SAVE</Text>
                                                </Pressable>
                                              </View>
                                            </View>
                                          ) : (
                                            <Text className="text-neutral-400 font-mono text-[11px] leading-4 mt-0.5">{reply.content}</Text>
                                          )}

                                          {!isReplyEditing && (
                                            <View className="flex-row items-center gap-3 mt-1">
                                              {currentUserId === reply.author_id && (
                                                <Pressable onPress={() => { setEditActiveId(reply.id); setEditInputText(reply.content); }}>
                                                  <Text className="text-neutral-500 font-mono text-[8px] font-bold">EDIT</Text>
                                                </Pressable>
                                              )}

                                              {canDeleteReply && (
                                                <Pressable 
                                                  onPress={() => {
                                                    Alert.alert('Delete Reply', 'Are you sure you want to delete this reply?', [
                                                      { text: 'Cancel', style: 'cancel' },
                                                      { 
                                                        text: 'Delete', 
                                                        style: 'destructive',
                                                        onPress: async () => {
                                                          try {
                                                            await deleteProfileCommentMutation.mutateAsync({ commentId: reply.id, profileId: id! });
                                                          } catch (e) {
                                                            Alert.alert('Error', 'Failed to delete reply');
                                                          }
                                                        }
                                                      }
                                                    ]);
                                                  }}
                                                >
                                                  <Text className="text-red-500/80 font-mono text-[8px] font-bold">DELETE</Text>
                                                </Pressable>
                                              )}
                                            </View>
                                          )}
                                        </View>
                                      </View>
                                    );
                                  })}
                                </View>
                              )}
                            </View>
                          </View>
                        </View>
                      );
                    })
                  )}
                </View>
              )}
            </View>
          )}

          {activeTab === 'stacks' && (
            <View className="mt-2 mb-12" style={{ gap: 14 }}>
              {(() => {
                const userCustomLists = getCustomLists(collection);
                if (userCustomLists.length === 0) {
                  return (
                    <View className="items-center justify-center py-16 px-6 bg-neutral-900/30 border border-dashed border-neutral-800 rounded-2xl">
                      <Ionicons name="layers-outline" size={36} color="#525252" />
                      <Text className="text-neutral-500 font-mono text-xs text-center mt-4">
                        No Curated Stacks published yet.
                      </Text>
                    </View>
                  );
                }
                return userCustomLists.map((listName) => {
                  const stackItems = (collection || []).filter(
                    (i: any) => i && i.custom_lists?.includes(listName)
                  );
                  const meta = getStackMeta(collection, listName);
                  const orderMap = new Map<string, number>();
                  (meta.itemOrder || []).forEach((itemId, idx) => orderMap.set(itemId, idx));
                  const ordered = [...stackItems].sort((a: any, b: any) => {
                    const idxA = orderMap.has(a.id) ? orderMap.get(a.id)! : 99999;
                    const idxB = orderMap.has(b.id) ? orderMap.get(b.id)! : 99999;
                    return idxA - idxB;
                  });
                  const previewPosters: string[] = [];
                  const seenMedia = new Set<string>();
                  for (const item of ordered) {
                    const mKey = item.media_type === 'tv'
                      ? `tv-${item.show_id || item.shows?.id || item.id}`
                      : `movie-${item.movie_id || item.movies?.id || item.id}`;
                    if (seenMedia.has(mKey)) continue;
                    seenMedia.add(mKey);
                    const pPath = item.movies?.poster_path || item.shows?.poster_path || null;
                    const uri = item.custom_poster_url || getPosterUrl(pPath, 'w342');
                    if (uri) previewPosters.push(uri);
                    if (previewPosters.length >= 4) break;
                  }
                  const titleCount = seenMedia.size || stackItems.length;

                  return (
                    <Pressable
                      key={listName}
                      onPress={() => {
                        playSound('click');
                        router.push(`/stack/${encodeURIComponent(listName)}?ownerId=${id}` as any);
                      }}
                      className="bg-neutral-900/90 border border-neutral-800 rounded-2xl p-4 flex-row items-center active:opacity-85"
                    >
                      <View style={{ width: 110, height: 84, marginRight: 14, position: 'relative', justifyContent: 'center' }}>
                        {previewPosters.map((uri, idx) => (
                          <View
                            key={`${listName}-${idx}`}
                            style={{
                              position: 'absolute',
                              left: idx * 15,
                              width: 52,
                              height: 76,
                              zIndex: previewPosters.length - idx,
                              transform: [{ rotate: `${(idx - (previewPosters.length - 1) / 2) * 4}deg` }],
                            }}
                            className="rounded overflow-hidden bg-neutral-800 border border-white/15"
                          >
                            <Image source={{ uri }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                          </View>
                        ))}
                      </View>

                      <View style={{ flex: 1, minWidth: 0 }}>
                        <View className="flex-row items-center flex-wrap gap-2 mb-1">
                          <Text className="text-white text-base font-bold uppercase" style={{ fontFamily: 'VCR_OSD_MONO' }} numberOfLines={1}>
                            {listName}
                          </Text>
                          {meta.isRanked && (
                            <View className="bg-amber-500/20 border border-amber-500/50 px-2 py-0.5 rounded-full">
                              <Text className="text-amber-400 font-mono text-[8px] font-bold">RANKED</Text>
                            </View>
                          )}
                        </View>
                        {meta.description ? (
                          <Text className="text-neutral-300 font-mono text-xs mb-2" numberOfLines={2}>
                            "{meta.description}"
                          </Text>
                        ) : null}
                        <Text className="text-amber-500 font-mono text-[10px] font-bold">
                          {titleCount} {titleCount === 1 ? 'TITLE' : 'TITLES'} · VIEW STACK →
                        </Text>
                      </View>
                    </Pressable>
                  );
                });
              })()}
            </View>
          )}
        </DesktopContainer>

      </ScrollView>
      <ReorderShelfModal
        visible={reorderModalVisible}
        onClose={() => setReorderModalVisible(false)}
        items={reorderType === 'display' ? onDisplayItems : grails}
        userId={id!}
        type={reorderType}
      />

      <ShareModal
        visible={shareModalVisible}
        onClose={() => setShareModalVisible(false)}
        title={shareTitle}
        messageLink={shareLinkMessage}
        messageText={shareTextMessage}
      />
    </View>
  );
}
