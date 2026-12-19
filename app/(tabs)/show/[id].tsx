import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState, useMemo } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, Text, TextInput, View, Share, Linking, useWindowDimensions } from 'react-native';
import * as Sharing from 'expo-sharing';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlossyCard } from '@/components/GlossyCard';
import { NoPosterPlaceholder } from '@/components/NoPosterPlaceholder';
import { VHSCard } from '@/components/VHSCard';

import { ImageCropModal } from '@/components/ImageCropModal';
import { MultipackModal } from '@/components/MultipackModal';
import { useAuth } from '@/context/AuthContext';
import { useSound } from '@/context/SoundContext';
import { useThriftMode } from '@/context/ThriftModeContext';
import { useAddToCollection, useBulkUpdateCustomLists, useCollection, useDeleteCollectionItem, useUpdateCollectionItem, useLogWatchEvent, useDecrementWatchEvent, useUpdateShowFranchise } from '@/hooks/useCollection';
import { STALE_TIMES, setCachedShow } from '@/lib/query-client';
import { useCreatePost } from '@/hooks/useSocial';
import { ReviewSection } from '@/components/ReviewSection';
import { CommentSection } from '@/components/CommentSection';
import { CelebrationOverlay } from '@/components/CelebrationOverlay';
import { deleteFromCloudinary, uploadToCloudinary } from '@/lib/cloudinary';
import { getCustomLists, getExistingMultipacks, getItemCustomTitle, getItemDisplayTitle, getItemMultipack, isSpecialSeason, withItemMetadata } from '@/lib/collection-utils';
import { supabase } from '@/lib/supabase';
import { fetchEbaySoldValue, getEbaySearchUrl, isErrantShippingPrice } from '@/lib/pricing';
import { useReactions } from '@/hooks/useReactions';
import { ReactionSummary } from '@/components/ReactionSummary';
import { ReactionPicker } from '@/components/ReactionPicker';

import { getBackdropUrl, getPosterUrl } from '@/lib/dummy-data';
import { getTvShowById } from '@/lib/tmdb';
import type { MovieFormat } from '@/types/database';
import { useQuery } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { ShareableCard } from '@/components/ShareableCard';
import ViewShot from 'react-native-view-shot';

const getTrailerUrl = (showData: any) => {
    const videos = showData?.videos?.results;
    if (!videos || !Array.isArray(videos)) return null;
    
    const trailer = videos.find(
        (v: any) => v.site === 'YouTube' && v.type === 'Trailer'
    ) || videos.find(
        (v: any) => v.site === 'YouTube' && v.type === 'Teaser'
    ) || videos[0];
    
    if (trailer && trailer.site === 'YouTube' && trailer.key) {
        return `https://www.youtube.com/watch?v=${trailer.key}`;
    }
    return null;
};

const FORMATS: MovieFormat[] = ['VHS', 'DVD', 'BluRay', '4K', 'Digital'];

const FORMAT_COLORS: Record<string, string> = {
    '4K': 'bg-yellow-500',
    BluRay: 'bg-blue-500',
    DVD: 'bg-purple-500',
    VHS: 'bg-red-500',
    Digital: 'bg-green-500',
};

function ShowDetailReactionSection({ collectionItemId, userId }: { collectionItemId: string; userId?: string }) {
  const { playSound } = useSound();
  const { reactions = [], toggleReaction } = useReactions('collection_item_id', collectionItemId);
  const [pickerVisible, setPickerVisible] = useState(false);

  if (!userId) return null;

  return (
    <View style={{ marginBottom: 16 }}>
      <ReactionSummary
        reactions={reactions}
        currentUserId={userId}
        onReact={(emoji) => toggleReaction({ userId, emoji })}
        onShowPicker={() => setPickerVisible(true)}
      />
      <ReactionPicker
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
        onSelect={(emoji) => toggleReaction({ userId, emoji })}
        currentReaction={reactions.find(r => r.user_id === userId)?.reaction_type}
      />
    </View>
  );
}

export default function ShowDetailScreen() {
    const { id, itemId: paramItemId, fromStack, ownerId, from } = useLocalSearchParams<{ id: string; itemId?: string; fromStack?: string; ownerId?: string; from?: string }>();
    const router = useRouter();
    const { userId } = useAuth();
    const { thriftMode } = useThriftMode();
    const { playSound } = useSound();
    const { width: windowWidth } = useWindowDimensions();
    const isDesktop = Platform.OS === 'web' && windowWidth >= 768;
    const insets = useSafeAreaInsets();
    const [selectedFormat, setSelectedFormat] = useState<string | null>(null);
    const [ejecting, setEjecting] = useState(false);
    const [showShareModal, setShowShareModal] = useState(false);
    const [localNotes, setLocalNotes] = useState<Record<string, string>>({});
    const [localEditions, setLocalEditions] = useState<Record<string, string>>({});
    const [localCustomTitles, setLocalCustomTitles] = useState<Record<string, string>>({});
    const [localIsMultipack, setLocalIsMultipack] = useState<Record<string, boolean>>({});
    const [localMultipacks, setLocalMultipacks] = useState<Record<string, string>>({});
    const [localSeasons, setLocalSeasons] = useState<Record<string, string>>({});
    const [localBootlegs, setLocalBootlegs] = useState<Record<string, boolean>>({});
    const [localValues, setLocalValues] = useState<Record<string, string>>({});
    const [localForSale, setLocalForSale] = useState<Record<string, boolean>>({});
    const [localForTrade, setLocalForTrade] = useState<Record<string, boolean>>({});
    const [localFranchise, setLocalFranchise] = useState<string | undefined>(undefined);
    const [localFranchiseOrder, setLocalFranchiseOrder] = useState<string | undefined>(undefined);
    const [localSortingTags, setLocalSortingTags] = useState<string | undefined>(undefined);
    const [localCustomGenre, setLocalCustomGenre] = useState<string | undefined>(undefined);
    const [persistedShow, setPersistedShow] = useState<any>(null);
    const viewShotRef = useRef<ViewShot>(null);
    const scrollViewRef = useRef<ScrollView>(null);

    // Custom art state
    const [customArtUri, setCustomArtUri] = useState<string | null>(null);
    const [customArtType, setCustomArtType] = useState<'poster' | 'backdrop'>('poster');
    const [backdropFocal, setBackdropFocal] = useState<'top' | 'center' | 'bottom'>('top');
    const [cropModalVisible, setCropModalVisible] = useState(false);
    const [pendingImageUri, setPendingImageUri] = useState<string | null>(null);
    const [showEditionModal, setShowEditionModal] = useState(false);
    const [modalStatus, setModalStatus] = useState<'owned' | 'wishlist'>('owned');
    const [showDeleteModal, setShowDeleteModal] = useState(false);
    const [pendingFormat, setPendingFormat] = useState<string | null>(null);
    const [editionInput, setEditionInput] = useState('');
    const [seasonInput, setSeasonInput] = useState('');
    const [modalIsSpecial, setModalIsSpecial] = useState(false);
    const [modalCustomTitle, setModalCustomTitle] = useState('');
    const [modalIsMultipack, setModalIsMultipack] = useState(false);
    const [modalMultipackName, setModalMultipackName] = useState('');
    const [activeMultipackModalName, setActiveMultipackModalName] = useState<string | null>(null);
    const [isGeneratingValue, setIsGeneratingValue] = useState<Record<string, boolean>>({});
    const [selectedItemId, setSelectedItemId] = useState<string | null>(paramItemId || null);

    // Curated Stacks State
    const [showNewStackInput, setShowNewStackInput] = useState(false);
    const [newStackName, setNewStackName] = useState('');

    // Bulletin Board State
    const [showPostModal, setShowPostModal] = useState(false);
    const [postContent, setPostContent] = useState('');
    const [showWatchDateModal, setShowWatchDateModal] = useState(false);
    const [customWatchDateText, setCustomWatchDateText] = useState('');
    const createPostMutation = useCreatePost(userId);
    const [showCelebration, setShowCelebration] = useState(false);
    const [celebratedItem, setCelebratedItem] = useState<any | null>(null);

    const handleCreatePost = () => {
        if (!postContent.trim()) return;
        createPostMutation.mutate({
            content: postContent,
            collection_item_id: showItems[0]?.id,
            show_id: showIdNum,
            rating: showItems[0]?.rating || null,
        }, {
            onSuccess: () => {
                setShowPostModal(false);
                setPostContent('');
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            }
        });
    };

    const targetUserId = ownerId && typeof ownerId === 'string' ? ownerId : userId;
    const isReadOnly = !!ownerId && ownerId !== userId;
    
    // Only load the full collection for the logged-in user; for read-only views of another user's show,
    // use a lightweight single-show query below instead of downloading their entire collection,
    // while still reading the logged-in user's own cached collection to check ownership/wishlist status.
    const { data: myCollection, refetch: refetchMyCollection } = useCollection(userId, !!userId);
    const collection = isReadOnly ? undefined : myCollection;
    const refetch = refetchMyCollection;
    const updateMutation = useUpdateCollectionItem(userId);
    const bulkUpdateCustomLists = useBulkUpdateCustomLists(userId);
    const updateShowFranchiseMutation = useUpdateShowFranchise(userId);
    const deleteMutation = useDeleteCollectionItem(userId);
    const addMutation = useAddToCollection(userId);
    const logWatchEventMutation = useLogWatchEvent(userId);
    const decrementWatchEventMutation = useDecrementWatchEvent(userId);

    const genresInUse = useMemo(() => {
        const set = new Set<string>();
        collection?.forEach((item: any) => {
            const media = item.movies || item.shows;
            media?.genres?.forEach((g: any) => {
                if (g?.name) set.add(g.name);
            });
            if (media?.custom_genre) {
                set.add(media.custom_genre);
            }
        });
        const fallbackGenres = ['Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'Fantasy', 'History', 'Horror', 'Music', 'Mystery', 'Romance', 'Science Fiction', 'Thriller', 'War', 'Western'];
        fallbackGenres.forEach(g => set.add(g));
        return Array.from(set).sort();
    }, [collection]);

    const handleLogWatch = async () => {
        if (!activeItem) return;
        playSound('peel');
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        try {
            await logWatchEventMutation.mutateAsync({
                itemId: activeItem.id,
                currentWatchCount: activeItem.watch_count || 0,
            });
        } catch (e) {
            Alert.alert('Error', 'Failed to log watch event');
        }
    };

    const handleDecrementWatch = async () => {
        if (!activeItem) return;
        playSound('click');
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        try {
            await decrementWatchEventMutation.mutateAsync({
                itemId: activeItem.id,
                currentWatchCount: activeItem.watch_count || 0,
            });
        } catch (e) {
            Alert.alert('Error', 'Failed to decrement watch event');
        }
    };

    const handleResetWatch = async () => {
        if (!activeItem) return;
        playSound('click');
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        try {
            await updateMutation.mutateAsync({
                itemId: activeItem.id,
                updates: {
                    watch_count: 0,
                    last_watched_at: null
                }
            });
        } catch (e) {
            Alert.alert('Error', 'Failed to reset watch info');
        }
    };

    const handleUpdateWatchDate = async (newDate: string | null) => {
        if (!activeItem) return;
        playSound('click');
        try {
            await updateMutation.mutateAsync({
                itemId: activeItem.id,
                updates: {
                    last_watched_at: newDate ? new Date(newDate).toISOString() : null
                }
            });
            setShowWatchDateModal(false);
        } catch (e) {
            Alert.alert('Error', 'Failed to update watch date. Make sure format is correct.');
        }
    };

    const toggleGrail = async () => {
        if (!activeItem) return;
        const newGrail = !activeItem.is_grail;
        // Haptics...
        await updateMutation.mutateAsync({ itemId: activeItem.id, updates: { is_grail: newGrail } });
    };

    // For TV shows, we group by show_id and season_number.
    const showIdNum = typeof id === 'string' && /^\d+$/.test(id) ? parseInt(id, 10) : undefined;
    const itemUuid = (typeof id === 'string' && !/^\d+$/.test(id) ? id : null) || (typeof paramItemId === 'string' ? paramItemId : null);
    const { season: seasonQuery } = useLocalSearchParams<{ season?: string }>();
    const seasonNumber = seasonQuery && seasonQuery !== 'undefined' && seasonQuery !== 'null' ? parseInt(seasonQuery, 10) : 1;

    // Find items matching this show and season locally first
    const collectionShowItems = collection?.filter((item: any) => {
        const itemShowId = item.show_id;
        return (
            (showIdNum !== undefined && (itemShowId === showIdNum || item.shows?.id === showIdNum)) ||
            (itemUuid !== null && item.id === itemUuid)
        );
    }) ?? [];

    const { data: ownerScopedItems } = useQuery({
        queryKey: ['collection-owner-show', targetUserId, showIdNum, itemUuid],
        queryFn: async () => {
            if (!targetUserId) return [];
            let q = supabase
                .from('collection_items')
                .select('*, shows(*)')
                .eq('user_id', targetUserId);
            if (showIdNum !== undefined) {
                q = q.eq('show_id', showIdNum);
            } else if (itemUuid) {
                q = q.eq('id', itemUuid);
            } else {
                return [];
            }
            const { data } = await q;
            return data || [];
        },
        enabled: isReadOnly && collectionShowItems.length === 0 && !!(showIdNum || itemUuid),
        staleTime: STALE_TIMES.COLLECTION,
    });

    const { data: directItem } = useQuery({
        queryKey: ['collection-item-direct', itemUuid],
        queryFn: async () => {
            if (!itemUuid) return null;
            const { data, error } = await supabase
                .from('collection_items')
                .select('*, shows(*)')
                .eq('id', itemUuid)
                .single();
            if (error) return null;
            return data;
        },
        enabled: !!itemUuid && collectionShowItems.length === 0 && (!ownerScopedItems || ownerScopedItems.length === 0),
        staleTime: 1000 * 60 * 5,
    });

    const showItems = collectionShowItems.length > 0
        ? collectionShowItems
        : (ownerScopedItems && ownerScopedItems.length > 0)
            ? ownerScopedItems
            : (directItem ? [directItem] : []);

    const FORMAT_PRIORITY = ['4K', 'BluRay', 'DVD', 'VHS', 'Digital'];

    // Derive activeItem and activeFormat (respecting selectedItemId, paramItemId, or seasonQuery)
    const activeItem = useMemo(() => {
        if (selectedItemId && showItems.some((i: any) => i.id === selectedItemId)) {
            return showItems.find((i: any) => i.id === selectedItemId);
        }
        if (paramItemId && showItems.some((i: any) => i.id === paramItemId)) {
            return showItems.find((i: any) => i.id === paramItemId);
        }
        if (seasonQuery !== undefined && seasonQuery !== 'undefined' && seasonQuery !== 'null') {
            const matchingSeasonItems = showItems.filter((i: any) => (i.season_number ?? 1) === seasonNumber);
            if (matchingSeasonItems.length > 0) {
                return [...matchingSeasonItems].sort((a, b) => FORMAT_PRIORITY.indexOf(a.format) - FORMAT_PRIORITY.indexOf(b.format))[0];
            }
        }
        return showItems.length > 0
            ? [...showItems].sort((a, b) => FORMAT_PRIORITY.indexOf(a.format) - FORMAT_PRIORITY.indexOf(b.format))[0]
            : null;
    }, [selectedItemId, paramItemId, seasonQuery, seasonNumber, showItems]);

    const activeFormat: string | null = activeItem ? activeItem.format : null;
    const commentActiveItem = activeItem || showItems[0] || (itemUuid ? { id: itemUuid } : null);

    useEffect(() => {
        setLocalFranchise(undefined);
        setLocalFranchiseOrder(undefined);
    }, [activeItem?.id]);

    const showFromDb = showItems[0]?.shows;
    const { data: dbShow, isFetched: dbShowFetched } = useQuery({
        queryKey: ['shows-db-detail', showIdNum || showFromDb?.id],
        staleTime: STALE_TIMES.MEDIA_DETAIL,
        queryFn: async () => {
            const targetId = showIdNum || showFromDb?.id;
            if (!targetId) return null;
            const { data, error } = await supabase
                .from('shows')
                .select('*')
                .eq('id', targetId)
                .maybeSingle();
            if (error) throw error;
            if (data) setCachedShow(data as any);
            return data;
        },
        enabled: !!(showIdNum || showFromDb?.id) && !directItem?.shows?.show_cast,
    });
    const resolvedShow = dbShow || showFromDb;

    const tmdbShowIdToUse = resolvedShow?.tmdb_id || (dbShowFetched && !resolvedShow && showIdNum ? showIdNum : null);

    const { data: tmdbShow, isLoading: tmdbLoading } = useQuery({
        queryKey: ['tmdb-show', tmdbShowIdToUse],
        staleTime: STALE_TIMES.MEDIA_DETAIL,
        queryFn: async () => {
            if (!tmdbShowIdToUse) return null;
            return getTvShowById(tmdbShowIdToUse);
        },
        enabled: !!tmdbShowIdToUse,
    });


    const show = resolvedShow;
    const activeShow = show || persistedShow || tmdbShow;

    const [isNotFound, setIsNotFound] = useState(false);

    useEffect(() => {
        scrollViewRef.current?.scrollTo({ y: 0, animated: false });
        setLocalFranchise(undefined);
        setLocalFranchiseOrder(undefined);
        setLocalSortingTags(undefined);
        setLocalCustomGenre(undefined);
        if (paramItemId) {
            setSelectedItemId(paramItemId);
        }
    }, [id, seasonQuery, paramItemId]);

    useEffect(() => {
        if (show && !persistedShow) {
            setPersistedShow(show);
        }
        // If collection is loaded and we still have no show, it's not found
        if (collection && showItems.length === 0 && !persistedShow && !activeShow) {
            const timer = setTimeout(() => setIsNotFound(true), 3000);
            return () => clearTimeout(timer);
        } else {
            setIsNotFound(false);
        }
    }, [show, persistedShow, collection, showItems.length]);


    const seasonPosterPath = activeItem?.season_number !== null && activeItem?.season_number !== undefined && !isSpecialSeason(activeItem.season_number) && tmdbShow?.seasons 
        ? tmdbShow.seasons.find((s: any) => s.season_number === activeItem.season_number)?.poster_path 
        : undefined;

    const customArtUrl = activeItem?.custom_poster_url;
    const customBackdropUrl = activeItem?.custom_backdrop_url;

    const launchLibrary = async (type: 'poster' | 'backdrop') => {
        try {
            const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
            if (status !== 'granted') {
                Alert.alert('Permission Denied', 'We need permission to access your photos to upload custom art.');
                return;
            }

            const result = await ImagePicker.launchImageLibraryAsync({
                mediaTypes: ['images'],
                allowsEditing: true,
                aspect: type === 'poster' ? [2, 3] : [16, 9],
                quality: 0.8,
            });

            if (!result.canceled && result.assets[0]) {
                setPendingImageUri(result.assets[0].uri);
                setCropModalVisible(true);
            }
        } catch (error) {
            console.error('Library launch error:', error);
            Alert.alert('Error', 'Could not open image library');
        }
    };

    const launchCamera = async (type: 'poster' | 'backdrop') => {
        try {
            const { status } = await ImagePicker.requestCameraPermissionsAsync();
            if (status !== 'granted') {
                Alert.alert('Permission Denied', 'We need permission to access your camera to take a photo.');
                return;
            }

            const result = await ImagePicker.launchCameraAsync({
                mediaTypes: ['images'],
                allowsEditing: true,
                aspect: type === 'poster' ? [2, 3] : [16, 9],
                quality: 0.8,
            });

            if (!result.canceled && result.assets[0]) {
                setPendingImageUri(result.assets[0].uri);
                setCropModalVisible(true);
            }
        } catch (error) {
            console.error('Camera launch error:', error);
            Alert.alert('Error', 'Could not open camera');
        }
    };

    const handleUploadCustomArt = async (type: 'poster' | 'backdrop' = 'poster') => {
        setCustomArtType(type);

        if (Platform.OS === 'web') {
            launchLibrary(type);
        } else {
            Alert.alert(
                'Upload Art',
                'Choose a source for your custom image:',
                [
                    { text: 'Take Photo', onPress: () => launchCamera(type) },
                    { text: 'Choose from Library', onPress: () => launchLibrary(type) },
                    { text: 'Cancel', style: 'cancel' }
                ]
            );
        }
    };

    // Removed handleWebFileChange as we now use ImagePicker for web too

    const handleSaveCustomArt = async (croppedDataUrl: string) => {
        const targetItemId = activeItem?.id || showItems[0]?.id;
        if (!targetItemId) {
            Alert.alert('Error', 'Could not find collection item for upload');
            return;
        }
        try {
            const oldUrl = customArtType === 'poster' ? customArtUrl : customBackdropUrl;
            const { url: uploadUrl } = await uploadToCloudinary(croppedDataUrl);
            const updates: any = {};
            if (customArtType === 'poster') updates.custom_poster_url = uploadUrl;
            else updates.custom_backdrop_url = uploadUrl;

            await updateMutation.mutateAsync({ itemId: targetItemId, updates });
            if (oldUrl) deleteFromCloudinary(oldUrl);

            setCropModalVisible(false);
            setPendingImageUri(null);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        } catch (e: any) {
            console.error('Cloudinary upload failure:', e);
            Alert.alert('Upload Error', e.message || 'Failed to save custom art');
        }
    };

    const handleRemoveCustomArt = async (type: 'poster' | 'backdrop' = 'poster') => {
        const targetItemId = activeItem?.id || showItems[0]?.id;
        if (!targetItemId) return;
        const confirmRemove = async () => {
            const oldUrl = type === 'poster' ? customArtUrl : customBackdropUrl;
            const updates: any = {};
            if (type === 'poster') updates.custom_poster_url = null;
            else updates.custom_backdrop_url = null;
            await updateMutation.mutateAsync({ itemId: targetItemId, updates });
            if (oldUrl) deleteFromCloudinary(oldUrl);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        };
        if (Platform.OS === 'web') {
            if (window.confirm('Remove custom art?')) confirmRemove();
        } else {
            Alert.alert('Remove Custom Art', 'Restore default art?', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Remove', style: 'destructive', onPress: confirmRemove },
            ]);
        }
    };

    const handleToggleStack = async (listName: string) => {
        playSound('click');
        const isInStack = showItems.some((i: any) => i.custom_lists?.includes(listName));
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        try {
            await bulkUpdateCustomLists.mutateAsync({
                itemIds: showItems.map((i: any) => i.id),
                listName,
                isAdding: !isInStack,
            });
        } catch (e) {
            Alert.alert('Error', 'Failed to update curated stack.');
        }
    };

    const handleCreateStack = async () => {
        if (!newStackName.trim()) return;
        await handleToggleStack(newStackName.trim());
        setNewStackName('');
        setShowNewStackInput(false);
    };

    const handleConfirmDelete = async () => {
        try {
            setShowDeleteModal(false);
            setEjecting(true);
            playSound('eject');
            await new Promise(resolve => setTimeout(resolve, 2000));
            if (showItems.length > 0) {
                await deleteMutation.mutateAsync(showItems.map((item: any) => item.id));
            }

            setEjecting(false);

            if (fromStack) {
                router.replace(`/stack/${fromStack}` as any);
            } else if (router.canGoBack()) {
                router.back();
            } else {
                router.replace('/' as any);
            }
        } catch (e) {
            setEjecting(false);
            Alert.alert('Error', 'Could not delete show');
        }
    };

    const deleteShow = () => {
        setShowDeleteModal(true);
    };

    if (isNotFound) {
        return (
            <View className="flex-1 bg-neutral-950 items-center justify-center p-8">
                <Ionicons name="alert-circle-outline" size={48} color="#ef4444" />
                <Text className="text-white font-bold text-lg mt-4 text-center">Show Not Found</Text>
                <Text className="text-neutral-500 text-center mt-2">Could not find this show in your collection.</Text>
                <Pressable onPress={() => router.back()} className="mt-8 bg-neutral-800 px-6 py-3 rounded-lg">
                    <Text className="text-white font-bold">GO BACK</Text>
                </Pressable>
            </View>
        );
    }

    const resolvedShowId = showIdNum || showItems[0]?.show_id || showFromDb?.id;
    const isCollectionLoading = !isReadOnly && !collection && showItems.length === 0;
    const isInitialLoading = !activeShow && ((!resolvedShowId && isCollectionLoading) || (resolvedShowId && !dbShowFetched && tmdbLoading));

    if (isInitialLoading || (resolvedShowId && tmdbLoading && !activeShow)) {
        return (
            <View className="flex-1 bg-neutral-950 items-center justify-center">
                <ActivityIndicator size="large" color="#f59e0b" />
                <Text className="text-amber-500 font-mono text-xs mt-4 uppercase tracking-widest">Fetching Signal...</Text>
            </View>
        );
    }

    if (!resolvedShowId && collection) {
        return (
            <View className="flex-1 bg-neutral-950 items-center justify-center p-8">
                <Ionicons name="alert-circle-outline" size={48} color="#ef4444" />
                <Text className="text-white font-bold text-lg mt-4 text-center">Show Not Found</Text>
                <Text className="text-neutral-500 text-center mt-2">Could not find this show in your collection.</Text>
                <Pressable onPress={() => router.back()} className="mt-8 bg-neutral-800 px-6 py-3 rounded-lg">
                    <Text className="text-white font-bold">GO BACK</Text>
                </Pressable>
            </View>
        );
    }

    if (!activeShow) {
        return (
            <View className="flex-1 bg-neutral-950 items-center justify-center p-8">
                <Ionicons name="alert-circle-outline" size={48} color="#ef4444" />
                <Text className="text-white font-bold text-lg mt-4 text-center">Metadata Lost</Text>
                <Text className="text-neutral-500 text-center mt-2">Could not synchronize metadata for this frequency.</Text>
                <Pressable onPress={() => router.back()} className="mt-8 bg-neutral-800 px-6 py-3 rounded-lg">
                    <Text className="text-white font-bold">RE-TUNE</Text>
                </Pressable>
            </View>
        );
    }

    const displayShow = { ...activeShow, ...tmdbShow };
    const resolvedShowTmdbId = activeShow?.tmdb_id ?? tmdbShow?.id ?? null;

    const myShowItems = (userId && myCollection)
        ? myCollection.filter((item: any) => {
            if (item.media_type && item.media_type !== 'tv') return false;
            if (resolvedShowId && (item.show_id === resolvedShowId || item.shows?.id === resolvedShowId)) return true;
            if (resolvedShowTmdbId && item.shows?.tmdb_id === resolvedShowTmdbId) return true;
            return false;
        })
        : [];

    const myMatchingShowItems = (isReadOnly && activeItem?.season_number !== null && activeItem?.season_number !== undefined)
        ? myShowItems.filter((item: any) => item.season_number === activeItem.season_number)
        : myShowItems;

    const userOwnsShow = myMatchingShowItems.some((i: any) => i.status === 'owned');
    const userHasShowOnWishlist = myMatchingShowItems.some((i: any) => i.status === 'wishlist');

    const franchiseValue = localFranchise !== undefined ? localFranchise : (activeItem?.franchise || '');
    const franchiseOrderValue = localFranchiseOrder !== undefined ? localFranchiseOrder : (activeItem?.franchise_order?.toString() || '');
    const sortingTagsValue = localSortingTags !== undefined ? localSortingTags : (displayShow?.sorting_tags || '');
    const customGenreValue = localCustomGenre !== undefined ? localCustomGenre : (displayShow?.custom_genre || '');

    const backdropUrl = getBackdropUrl(displayShow.backdrop_path);
    const posterUrl = getPosterUrl(seasonPosterPath || displayShow.poster_path);

    // Resolve show cast & director
    const resolvedShowCast = displayShow?.show_cast || (tmdbShow?.credits?.cast ? tmdbShow.credits.cast.slice(0, 25).map((c: any) => ({
        id: c.id,
        name: c.name,
        character: c.character,
        profile_path: c.profile_path
    })) : []);

    const ownedFormats = showItems.map((i: any) => i.format);
    const isGrail = showItems.some((i: any) => i.is_grail);


    const isBootleg = (activeItem && localBootlegs[activeItem.id] !== undefined)
        ? localBootlegs[activeItem.id]
        : (activeItem?.is_bootleg || false);

    const handleGenerateValue = async (itemId: string, format: string, edition?: string | null) => {
        try {
            setIsGeneratingValue(prev => ({ ...prev, [itemId]: true }));
            const apiKey = await AsyncStorage.getItem('firecrawl_api_key');
            
            const itemObj = showItems.find((i: any) => i.id === itemId);
            const showName = itemObj?.shows?.name || activeShow?.name || (activeShow as any)?.title || '';
            const customItemTitle = getItemCustomTitle(itemObj);
            const seasonPart = !customItemTitle && itemObj?.season_number && !isSpecialSeason(itemObj.season_number) ? `Season ${itemObj.season_number}` : '';
            const targetTitle = (customItemTitle || `${showName} ${seasonPart}`).trim();

            if (!targetTitle) {
                Alert.alert("Error", "Could not determine show title for price lookup.");
                return;
            }

            let res = await fetchEbaySoldValue(targetTitle, format, edition, undefined, apiKey || undefined);
            
            if ((res.value === null || res.value === undefined) && edition) {
                res = await fetchEbaySoldValue(targetTitle, format, null, undefined, apiKey || undefined);
            }

            if (res.value !== null && res.value !== undefined) {
                const valStr = res.value.toFixed(2);
                setLocalValues(prev => ({ ...prev, [itemId]: valStr }));
                await updateMutation.mutateAsync({
                    itemId,
                    updates: { value_estimate: res.value }
                });
                playSound('peel');
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                if (Platform.OS === 'web') {
                    window.alert(`Market Value Found: Estimated value of $${valStr} assigned.`);
                } else {
                    Alert.alert("Market Value Found", `Estimated market value of $${valStr} assigned based on recent eBay sales.`);
                }
            } else {
                setLocalValues(prev => ({ ...prev, [itemId]: '' }));
                await updateMutation.mutateAsync({
                    itemId,
                    updates: { value_estimate: null }
                });
                if (Platform.OS === 'web') {
                    window.alert(`No eBay sales found for "${targetTitle}" (${format}). Value reset.`);
                } else {
                    Alert.alert(
                        "No Price Found", 
                        `Could not find recent completed sales for "${targetTitle}" (${format}) on eBay.\n\nYou can manually enter an estimated value in the field below.`
                    );
                }
            }
        } catch (e: any) {
            console.error('handleGenerateValue show error:', e);
            Alert.alert("Error", e.message || "Failed to fetch market value.");
        } finally {
            setIsGeneratingValue(prev => ({ ...prev, [itemId]: false }));
        }
    };

    const existingMultipacks = useMemo(() => getExistingMultipacks(myCollection), [myCollection]);

    const openAddModal = (targetStatus: 'owned' | 'wishlist') => {
        const defaultFormat = (activeItem?.format as MovieFormat) || 'DVD';
        const defaultSeason = activeItem?.season_number ?? seasonNumber ?? 1;
        const isSpec = isSpecialSeason(defaultSeason);
        setPendingFormat(defaultFormat);
        setEditionInput('');
        setModalIsSpecial(isSpec);
        setSeasonInput(isSpec ? '0' : String(defaultSeason));
        setModalCustomTitle('');
        setModalIsMultipack(false);
        setModalMultipackName('');
        setModalStatus(targetStatus);
        setShowEditionModal(true);
        playSound('click');
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    };

    const handleConfirmAddFormat = async () => {
        const targetShow = displayShow || activeShow;
        if (!pendingFormat || !targetShow) return;
        const parsedSeason = modalIsSpecial ? 0 : parseInt(seasonInput, 10);
        const resolvedSeason = !isNaN(parsedSeason) ? parsedSeason : 1;
        const tmdbId = targetShow.tmdb_id ?? tmdbShow?.id ?? null;
        try {
            const result = await addMutation.mutateAsync({
                tmdbItem: {
                    ...targetShow,
                    id: tmdbId,
                    name: targetShow.name || (targetShow as any).title,
                    media_type: 'tv',
                } as any,
                formats: [pendingFormat as MovieFormat],
                status: modalStatus,
                edition: editionInput.trim() || null,
                seasonNumber: resolvedSeason,
                customTitle: modalCustomTitle.trim() || null,
                multipack: modalIsMultipack && modalMultipackName.trim() ? modalMultipackName.trim() : null,
                existingInternalId: !tmdbId ? (targetShow.id ?? resolvedShowId ?? null) : null,
            });
            playSound(pendingFormat === 'VHS' ? 'insert' : 'click');
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            if (!isReadOnly && result?.insertedIds && result.insertedIds.length > 0) {
                setSelectedItemId(result.insertedIds[0]);
            }
            setShowEditionModal(false);
            setPendingFormat(null);
            setEditionInput('');
            setSeasonInput('');
            setModalIsSpecial(false);
            setModalCustomTitle('');
            setModalIsMultipack(false);
            setModalMultipackName('');
        } catch (e: any) {
            const msg = e?.message || String(e);
            if (msg.startsWith('WISHLIST_CONFLICT:::')) {
                const [, conflictId, formatName] = msg.split(':::');
                const title = targetShow.name;
                if (Platform.OS === 'web') {
                  if (window.confirm(`${title} (${formatName}) is on your wishlist. Do you want to mark it as acquired?`)) {
                    const conflictItem = myShowItems.find((i: any) => i.id === conflictId);
                    if (conflictItem) {
                      setCelebratedItem({ ...conflictItem, shows: targetShow });
                      setShowCelebration(true);
                    }
                    updateMutation.mutate({ itemId: conflictId, updates: { status: 'owned', is_grail: false, created_at: new Date().toISOString() } });
                    setShowEditionModal(false);
                    setPendingFormat(null);
                  }
                } else {
                  Alert.alert('On Wishlist', `${title} (${formatName}) is on your wishlist. Do you want to mark it as acquired?`, [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Mark as Acquired', onPress: () => {
                      const conflictItem = myShowItems.find((i: any) => i.id === conflictId);
                      if (conflictItem) {
                        setCelebratedItem({ ...conflictItem, shows: targetShow });
                        setShowCelebration(true);
                      }
                      updateMutation.mutate({ itemId: conflictId, updates: { status: 'owned', is_grail: false, created_at: new Date().toISOString() } });
                      setShowEditionModal(false);
                      setPendingFormat(null);
                    }}
                  ]);
                }
                return;
            }
            Alert.alert('Error', 'Failed to add format');
        }
    };

    
    const resolvedCast = resolvedShowCast;
return (
        <View className="flex-1 bg-neutral-950">
            <StatusBar style="light" />
            <Stack.Screen options={{ headerShown: false }} />

            {/* Hidden file input replaced by ImagePicker for better mobile compatibility */}

            <ScrollView
                ref={scrollViewRef}
                className="flex-1"
                contentContainerStyle={{
                    paddingBottom: insets.bottom + 120,
                    paddingHorizontal: 0,
                    width: '100%'
                }}
            >
                {/* Backdrop */}
                <View style={{ height: isDesktop ? 540 : 300 }} className="relative w-full overflow-hidden">
                    {customBackdropUrl || backdropUrl ? (
                        <Image
                            source={{ uri: customBackdropUrl || backdropUrl }}
                            style={{ width: '100%', height: '100%' }}
                            contentFit="cover"
                            contentPosition={
                                backdropFocal === 'top'
                                    ? { top: '10%', left: '50%' }
                                    : backdropFocal === 'bottom'
                                    ? { bottom: '10%', left: '50%' }
                                    : 'center'
                            }
                        />
                    ) : (
                        <NoPosterPlaceholder width="100%" height="100%" />
                    )}
                    {/* Top gradient for header button legibility */}
                    <LinearGradient
                        colors={['rgba(10,10,10,0.7)', 'rgba(10,10,10,0.15)', 'transparent']}
                        style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 90 }}
                    />
                    {/* Bottom gradient for smooth fade into page content */}
                    <LinearGradient
                        colors={['transparent', 'rgba(10,10,10,0.3)', 'rgba(10,10,10,0.85)', '#0a0a0a']}
                        locations={[0, 0.4, 0.8, 1]}
                        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: isDesktop ? 220 : 160 }}
                    />

                    <Pressable
                        onPress={() => {
                            if (from === 'community' || from === 'swap') {
                                router.push('/community' as any);
                            } else if (fromStack) {
                                router.replace(`/stack/${encodeURIComponent(String(fromStack))}${ownerId ? `?ownerId=${ownerId}` : ''}` as any);
                            } else if (ownerId) {
                                router.push({ pathname: `/profile/${ownerId}`, params: { from: 'community' } } as any);
                            } else {
                                router.back();
                            }
                        }}
                        style={{ top: Math.max(insets.top, 16) }}
                        className="absolute right-4 bg-black/50 p-2 rounded-full z-10"
                    >
                        <Ionicons name="close" size={24} color="white" />
                    </Pressable>

                    {/* Share Button */}
                    <Pressable
                        onPress={() => setShowShareModal(true)}
                        style={{ top: Math.max(insets.top, 16) }}
                        className="absolute right-16 bg-black/50 p-2 rounded-full z-10"
                    >
                        <Ionicons name="share-outline" size={24} color="white" />
                    </Pressable>
                </View>

                <View className="max-w-7xl mx-auto w-full px-4 md:px-8 -mt-20">
                    <View className="flex-row items-start">
                        {/* Poster */}
                        <View className="w-24 rounded-lg shadow-xl relative" style={{ elevation: 12, shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 12 }}>
                            {(() => {
                                const finalPosterUrl = customArtUrl || posterUrl;
                                const isCustom = !!customArtUrl;

                                if (activeFormat === 'VHS') return <VHSCard posterUrl={finalPosterUrl} isCustom={isCustom} style={{ width: '100%' }} />;
                                if (activeFormat && ['DVD', 'BluRay', '4K'].includes(activeFormat)) return <GlossyCard posterUrl={finalPosterUrl} format={activeFormat as any} isCustom={isCustom} style={{ width: '100%' }} />;

                                const ratio = isCustom
                                    ? (activeFormat === 'VHS' ? 2 / 3.5 : (activeFormat === 'BluRay' || activeFormat === '4K') ? 0.78 : 0.71)
                                    : 2 / 3;

                                if (!finalPosterUrl) {
                                    return <NoPosterPlaceholder width="100%" height="100%" style={{ aspectRatio: ratio, borderRadius: 8 }} />;
                                }

                                return <Image source={{ uri: finalPosterUrl }} style={{ width: '100%', aspectRatio: ratio, borderRadius: 8 }} contentFit="cover" />;
                            })()}

                            {/* Bootleg Sticker - TOP LEVEL */}
                            {isBootleg && (
                                <View style={{ position: 'absolute', bottom: 4, left: 4, zIndex: 9999 }}>
                                    <Image
                                        source={require('@/assets/images/overlays/boot_sticker.png')}
                                        style={{ width: 38, height: 38 }}
                                        contentFit="contain"
                                    />
                                </View>
                            )}
                        </View>

                        {/* Controls + Title Info */}
                        <View className="flex-1 ml-4 pt-1">
                            {/* Art Controls (Matching Attachment 2) */}
                            {showItems.length > 0 && !isReadOnly && (
                                <View className="flex-row items-center gap-2 mb-3 flex-wrap">
                                    <View className="flex-row items-center">
                                        <Pressable
                                            onPress={() => handleUploadCustomArt('poster')}
                                            className="bg-amber-600/10 border border-amber-600/30 px-3 py-2 rounded flex-row items-center"
                                        >
                                            <Ionicons name="image-outline" size={12} color="#f59e0b" />
                                            <Text className="ml-1.5 font-mono text-[10px] font-bold text-amber-500">
                                                {customArtUrl ? 'CHANGE COVER' : 'UPLOAD COVER'}
                                            </Text>
                                        </Pressable>
                                        {customArtUrl && (
                                            <Pressable
                                                onPress={() => handleRemoveCustomArt('poster')}
                                                className="ml-1.5 bg-red-900/20 px-2 py-2 rounded border border-red-900/40 items-center justify-center"
                                            >
                                                <Ionicons name="trash-outline" size={14} color="#ef4444" />
                                            </Pressable>
                                        )}
                                    </View>

                                    <View className="flex-row items-center">
                                        <Pressable
                                            onPress={() => handleUploadCustomArt('backdrop')}
                                            className="bg-blue-600/10 border border-blue-600/30 px-3 py-2 rounded flex-row items-center"
                                        >
                                            <Ionicons name="images-outline" size={12} color="#60a5fa" />
                                            <Text className="ml-1.5 font-mono text-[10px] font-bold text-blue-400">
                                                {customBackdropUrl ? 'CHANGE BACKDROP' : 'UPLOAD BACKDROP'}
                                            </Text>
                                        </Pressable>
                                        {customBackdropUrl && (
                                            <Pressable
                                                onPress={() => handleRemoveCustomArt('backdrop')}
                                                className="ml-1.5 bg-red-900/20 px-2 py-2 rounded border border-red-900/40 items-center justify-center"
                                            >
                                                <Ionicons name="trash-outline" size={14} color="#ef4444" />
                                            </Pressable>
                                        )}
                                    </View>

                                    {(customBackdropUrl || backdropUrl) && (
                                        <Pressable
                                            onPress={() => {
                                                playSound('click');
                                                setBackdropFocal(prev => (prev === 'top' ? 'center' : prev === 'center' ? 'bottom' : 'top'));
                                            }}
                                            className="bg-purple-600/10 border border-purple-600/30 px-3 py-2 rounded flex-row items-center"
                                        >
                                            <Ionicons name="scan-outline" size={12} color="#c084fc" />
                                            <Text className="ml-1.5 font-mono text-[10px] font-bold text-purple-400">
                                                FOCAL: {backdropFocal.toUpperCase()}
                                            </Text>
                                        </Pressable>
                                    )}
                                </View>
                            )}

                            <Text className="text-white font-bold text-xl leading-6 mb-0.5">
                                {getItemDisplayTitle(activeItem) || displayShow.name || displayShow.title} {(displayShow.first_air_date || displayShow.release_date) ? `(${(displayShow.first_air_date || displayShow.release_date).slice(0, 4)})` : ''}
                            </Text>
                            {getItemDisplayTitle(activeItem) && (displayShow.name || displayShow.title) && getItemDisplayTitle(activeItem)?.toLowerCase() !== (displayShow.name || displayShow.title || '').toLowerCase() && (
                                <Text className="text-neutral-400 font-mono text-[10px] mb-0.5">
                                    Series: {displayShow.name || displayShow.title} • {isSpecialSeason(activeItem?.season_number) ? 'Special / Volume' : `Season ${activeItem?.season_number ?? 1}`}
                                </Text>
                            )}
                            {getItemMultipack(activeItem) && (
                                <Pressable
                                    onPress={() => {
                                        playSound('click');
                                        setActiveMultipackModalName(getItemMultipack(activeItem));
                                    }}
                                    className="bg-amber-500/15 border border-amber-500/40 px-2.5 py-1 rounded-md self-start flex-row items-center mt-1 mb-0.5 active:bg-amber-500/25"
                                >
                                    <Ionicons name="albums-outline" size={11} color="#f59e0b" style={{ marginRight: 5 }} />
                                    <Text className="text-amber-400 font-mono text-[9px] font-bold uppercase">
                                        MULTI-PACK: {getItemMultipack(activeItem)} ›
                                    </Text>
                                </Pressable>
                            )}
                            {/* Franchise Tag Badge */}
                            {showItems[0]?.franchise ? (
                                <View className="bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 rounded-md self-start flex-row items-center mt-1 mb-0.5">
                                    <Ionicons name="film-outline" size={10} color="#f59e0b" style={{ marginRight: 4 }} />
                                    <Text className="text-amber-500 font-mono text-[9px] font-bold uppercase">
                                        {showItems[0].franchise} {showItems[0].franchise_order !== null && showItems[0].franchise_order !== undefined ? `#${showItems[0].franchise_order}` : ''}
                                    </Text>
                                </View>
                            ) : null}
                            {displayShow.genres && Array.isArray(displayShow.genres) && displayShow.genres.length > 0 && (
                                <Text className="text-neutral-500 font-mono text-[10px] mt-1 uppercase tracking-wider">
                                    {displayShow.genres.map((g: any) => g?.name).filter(Boolean).join('  •  ')}
                                </Text>
                            )}
                            <View className="flex-row items-center gap-2 mt-2.5 flex-wrap">
                                {displayShow.tmdb_id && (
                                    <Pressable
                                        onPress={() => Linking.openURL(`https://letterboxd.com/tmdb/${displayShow.tmdb_id}`)}
                                        className="flex-row items-center bg-neutral-900/80 border border-neutral-800/80 px-2.5 py-1 rounded-full active:bg-neutral-800"
                                    >
                                        <Ionicons name="link-outline" size={10} color="#f59e0b" />
                                        <Text className="text-amber-500 font-mono text-[8px] ml-1.5 uppercase font-bold tracking-wider">
                                            LETTERBOXD
                                        </Text>
                                    </Pressable>
                                )}
                                {(() => {
                                    const trailerUrl = getTrailerUrl(tmdbShow || displayShow);
                                    if (!trailerUrl) return null;
                                    return (
                                        <Pressable
                                            onPress={() => Linking.openURL(trailerUrl)}
                                            className="flex-row items-center bg-amber-500/10 border border-amber-500/30 px-2.5 py-1 rounded-full active:bg-amber-500/20"
                                        >
                                            <Ionicons name="play-outline" size={10} color="#f59e0b" />
                                            <Text className="text-amber-500 font-mono text-[8px] ml-1.5 uppercase font-bold tracking-wider">
                                                PLAY TRAILER
                                            </Text>
                                        </Pressable>
                                    );
                                })()}
                            </View>
                        </View>
                    </View>
                    {/* Actions Bar (Full width style from attachment 2) */}
                    <View className="max-w-7xl mx-auto w-full px-4 md:px-8 flex-row mt-4 gap-2">
                        {!isReadOnly && showItems.length > 0 && (
                            <>
                                {activeItem && activeItem.status === 'wishlist' ? (
                                    <Pressable
                                        onPress={async () => {
                                            playSound('peel');
                                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                                            setTimeout(() => {
                                                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                                            }, 100);
                                            setTimeout(() => {
                                                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                                            }, 250);

                                            const itemToCelebrate = {
                                                ...activeItem,
                                                movies: activeShow,
                                            };
                                            setCelebratedItem(itemToCelebrate);
                                            setShowCelebration(true);

                                            await updateMutation.mutateAsync({
                                                itemId: activeItem.id,
                                                updates: {
                                                    status: 'owned',
                                                    created_at: new Date().toISOString()
                                                }
                                            });
                                            refetch();
                                        }}
                                        className="flex-1 flex-row items-center justify-center p-3 rounded-lg border bg-green-600/10 border-green-500 active:bg-green-600/20"
                                    >
                                        <Ionicons name="checkmark-circle-outline" size={16} color="#10b981" />
                                        <Text className="ml-2 font-mono text-xs font-bold tracking-widest text-green-500 uppercase">
                                            MARK ACQUIRED
                                        </Text>
                                    </Pressable>
                                ) : thriftMode || isGrail ? (
                                    <Pressable
                                        onPress={toggleGrail}
                                        className={`flex-1 flex-row items-center justify-center p-3 rounded-lg border ${isGrail ? 'bg-amber-500/10 border-amber-500' : 'bg-neutral-900 border-neutral-800'}`}
                                    >
                                        <Ionicons name={isGrail ? "trophy" : "trophy-outline"} size={16} color={isGrail ? "#f59e0b" : "#404040"} />
                                        <Text className={`ml-2 font-mono text-xs font-bold tracking-widest ${isGrail ? 'text-amber-500' : 'text-neutral-600'}`}>
                                            {isGrail ? 'GRAIL' : 'MAKE GRAIL'}
                                        </Text>
                                    </Pressable>
                                ) : (
                                    <Pressable
                                        onPress={async () => {
                                            if (!activeItem) return;
                                            const isOnDisplay = activeItem.is_on_display || false;
                                            await updateMutation.mutateAsync({ itemId: activeItem.id, updates: { is_on_display: !isOnDisplay } });
                                            playSound('click');
                                        }}
                                        className={`flex-1 flex-row items-center justify-center p-3 rounded-lg border ${activeItem?.is_on_display ? 'bg-indigo-500/10 border-indigo-500' : 'bg-neutral-900 border-neutral-800'}`}
                                    >
                                        <Ionicons name={activeItem?.is_on_display ? "star" : "star-outline"} size={16} color={activeItem?.is_on_display ? "#6366f1" : "#404040"} />
                                        <Text className={`ml-2 font-mono text-xs font-bold tracking-widest ${activeItem?.is_on_display ? 'text-indigo-500' : 'text-neutral-600'}`}>
                                            {activeItem?.is_on_display ? 'STAFF PICK' : 'MAKE STAFF PICK'}
                                        </Text>
                                    </Pressable>
                                )}

                                <Pressable
                                    onPress={deleteShow}
                                    className="bg-red-900/10 px-4 rounded-lg border border-red-900/40 items-center justify-center"
                                >
                                    <Ionicons name="trash-outline" size={20} color="#ef4444" />
                                </Pressable>

                                {/* PIN TO BULLETIN BOARD */}
                                {!thriftMode && (
                                    <Pressable 
                                        onPress={() => setShowPostModal(true)}
                                        className="bg-amber-600/10 px-4 rounded-lg border border-amber-600/40 items-center justify-center"
                                    >
                                        <Ionicons name="pin" size={20} color="#f59e0b" />
                                    </Pressable>
                                )}
                                
                                {/* LOG WATCH EVENT */}
                                {!thriftMode && activeItem && activeItem.status === 'owned' && (
                                    <Pressable 
                                        onPress={handleLogWatch}
                                        className="bg-green-600/10 px-4 rounded-lg border border-green-600/40 items-center justify-center"
                                    >
                                        <Ionicons name="eye" size={20} color="#10b981" />
                                    </Pressable>
                                )}
                                
                                {/* EDIT MANUAL RECORD REMOVED */}
                            </>
                        )}

                        {/* Add to Collection / Add to Wishlist when viewing a show or another user's item we don't own */}
                        {userId && ((!isReadOnly && showItems.length === 0) || (isReadOnly && !userOwnsShow)) && (
                            <>
                                <Pressable
                                    onPress={() => openAddModal('owned')}
                                    className="flex-1 flex-row items-center justify-center p-3 rounded-lg border bg-amber-600/15 border-amber-500 active:bg-amber-600/25"
                                >
                                    <Ionicons name="add-circle-outline" size={16} color="#f59e0b" />
                                    <Text className="ml-2 font-mono text-xs font-bold tracking-wider text-amber-500 uppercase">
                                        ADD TO COLLECTION
                                    </Text>
                                </Pressable>

                                {userHasShowOnWishlist ? (
                                    <View className="flex-row items-center justify-center px-3 py-3 rounded-lg border bg-indigo-500/10 border-indigo-500/40">
                                        <Ionicons name="heart" size={15} color="#818cf8" />
                                        <Text className="ml-1.5 font-mono text-xs font-bold tracking-wider text-indigo-400 uppercase">
                                            ON WISHLIST
                                        </Text>
                                    </View>
                                ) : (
                                    <Pressable
                                        onPress={() => openAddModal('wishlist')}
                                        className="flex-1 flex-row items-center justify-center p-3 rounded-lg border bg-indigo-600/15 border-indigo-500 active:bg-indigo-600/25"
                                    >
                                        <Ionicons name="heart-outline" size={16} color="#818cf8" />
                                        <Text className="ml-2 font-mono text-xs font-bold tracking-wider text-indigo-400 uppercase">
                                            ADD TO WISHLIST
                                        </Text>
                                    </Pressable>
                                )}
                            </>
                        )}

                        {userId && isReadOnly && userOwnsShow && (
                            <View className="flex-1 flex-row items-center justify-center p-3 rounded-lg border bg-emerald-600/10 border-emerald-500/40">
                                <Ionicons name="checkmark-circle" size={16} color="#10b981" />
                                <Text className="ml-2 font-mono text-xs font-bold tracking-widest text-emerald-400 uppercase">
                                    IN YOUR COLLECTION
                                </Text>
                            </View>
                        )}
                    </View>

                    {/* Retro Watch Tracker Section */}
                    {activeItem && activeItem.status === 'owned' && (
                        <View className="max-w-7xl mx-auto w-full px-4 md:px-8 mt-6">
                            <View className="bg-neutral-900/60 rounded-xl border border-neutral-800 p-4 shadow-lg shadow-black">
                                <View className="flex-row justify-between items-center border-b border-neutral-850 pb-2 mb-3">
                                    <View className="flex-row items-center gap-2">
                                        <Ionicons name="eye" size={16} color="#10b981" />
                                        <Text className="text-emerald-500 font-bold font-mono tracking-widest uppercase text-xs" style={{ fontFamily: 'VCR_OSD_MONO' }}>
                                            WATCH TRACKER
                                        </Text>
                                    </View>
                                    <View className="bg-emerald-950 px-2 py-0.5 rounded border border-emerald-500/20">
                                        <Text className="text-emerald-400 font-mono text-[8px] font-bold">OSD ACTIVE</Text>
                                    </View>
                                </View>

                                <View className="flex-row flex-wrap gap-4 items-center justify-between mb-4">
                                    <View>
                                        <Text className="text-neutral-500 font-mono text-[8px] uppercase tracking-wider">TOTAL VIEWS</Text>
                                        <Text className="text-white font-mono text-lg font-bold">{activeItem.watch_count || 0}x</Text>
                                    </View>

                                    <View className="flex-1 ml-4">
                                        <Text className="text-neutral-500 font-mono text-[8px] uppercase tracking-wider">LAST WATCHED</Text>
                                        <Text className="text-white font-mono text-xs font-semibold leading-tight">
                                            {activeItem.last_watched_at 
                                                ? new Date(activeItem.last_watched_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
                                                : 'NEVER WATCHED'}
                                        </Text>
                                    </View>
                                </View>

                                {!isReadOnly && (
                                    <View className="flex-row flex-wrap gap-2 pt-2 border-t border-neutral-850">
                                        <Pressable
                                            onPress={handleLogWatch}
                                            className="flex-1 bg-green-950/80 border border-green-800/40 py-2.5 px-3 rounded-lg items-center justify-center flex-row gap-1.5 active:bg-green-900/80"
                                        >
                                            <Ionicons name="add-circle" size={14} color="#10b981" />
                                            <Text className="text-green-400 font-mono text-[9px] font-bold tracking-wider">LOG VIEW</Text>
                                        </Pressable>

                                        {activeItem.watch_count > 0 && (
                                            <Pressable
                                                onPress={handleDecrementWatch}
                                                className="flex-1 bg-neutral-800 border border-neutral-700 py-2.5 px-3 rounded-lg items-center justify-center flex-row gap-1.5 active:bg-neutral-750"
                                            >
                                                <Ionicons name="remove-circle" size={14} color="#a3a3a3" />
                                                <Text className="text-neutral-300 font-mono text-[9px] font-bold tracking-wider">DECREMENT</Text>
                                            </Pressable>
                                        )}

                                        <Pressable
                                            onPress={() => {
                                                setCustomWatchDateText(
                                                    activeItem.last_watched_at 
                                                        ? new Date(activeItem.last_watched_at).toLocaleDateString()
                                                        : new Date().toLocaleDateString()
                                                );
                                                setShowWatchDateModal(true);
                                            }}
                                            className="bg-neutral-800 border border-neutral-700 p-2.5 rounded-lg items-center justify-center active:bg-neutral-700"
                                            style={{ minWidth: 40 }}
                                        >
                                            <Ionicons name="calendar-outline" size={14} color="#a3a3a3" />
                                        </Pressable>

                                        {activeItem.watch_count > 0 && (
                                            <Pressable
                                                onPress={handleResetWatch}
                                                className="bg-red-950/60 border border-red-900/30 p-2.5 rounded-lg items-center justify-center active:bg-red-900/30"
                                                style={{ minWidth: 40 }}
                                            >
                                                <Ionicons name="trash-outline" size={14} color="#f87171" />
                                            </Pressable>
                                        )}
                                    </View>
                                )}
                            </View>
                        </View>
                    )}

                    {/* Rating and Review Section (Bulletin Board Sync) */}
                    {activeItem && (
                        <ReviewSection 
                            showId={activeShow.id}
                            collectionItemId={activeItem.id}
                            initialRating={activeItem.rating}
                            initialReview={activeItem.review}
                        />
                    )}

                    {/* Cast Section */}
                    {resolvedCast && resolvedCast.length > 0 && (
                        <View className="mt-4 mb-2 px-4 md:px-8">
                            <View className="flex-row items-center justify-between mb-3">
                                <Text className="text-amber-500 font-bold text-xl font-mono uppercase tracking-widest" style={{ fontFamily: 'VCR_OSD_MONO' }}>STARRING</Text>
                                <Text className="text-neutral-500 font-mono text-[9px] uppercase tracking-wider">TAP TO VIEW IN COLLECTION</Text>
                            </View>
                            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                                {resolvedCast.map((member: any, idx: number) => {
                                    const isDirector = (member.character || '').toLowerCase() === 'director';
                                    return (
                                        <Pressable
                                            key={`${member.id || member.name}-${idx}`}
                                            onPress={() => {
                                                playSound('click');
                                                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                                                router.push({
                                                    pathname: '/',
                                                    params: isDirector
                                                        ? { director: member.name, ...(member.id ? { personId: String(member.id) } : {}) }
                                                        : { actor: member.name, ...(member.id ? { personId: String(member.id) } : {}) },
                                                } as any);
                                            }}
                                            className="mr-4 items-center w-20 active:opacity-75"
                                        >
                                            <View className="w-16 h-16 rounded-full overflow-hidden bg-neutral-800 mb-2 border border-neutral-700">
                                                {member.profile_path ? (
                                                    <Image
                                                        source={{ uri: `https://image.tmdb.org/t/p/w185${member.profile_path}` }}
                                                        style={{ width: '100%', height: '100%' }}
                                                        contentFit="cover"
                                                    />
                                                ) : (
                                                    <View className="flex-1 items-center justify-center">
                                                        <Ionicons name="person" size={24} color="#525252" />
                                                    </View>
                                                )}
                                            </View>
                                            <Text className="text-amber-400 text-[10px] text-center font-bold leading-3 mb-0.5 underline" numberOfLines={2}>
                                                {member.name}
                                            </Text>
                                            <Text className="text-neutral-500 text-[9px] text-center leading-3" numberOfLines={2}>
                                                {member.character}
                                            </Text>
                                        </Pressable>
                                    );
                                })}
                            </ScrollView>
                        </View>
                    )}

                    {/* Overview */}
                    <View className="mt-6">
                        <Text className="text-amber-500 font-bold text-xl mb-2 font-mono uppercase tracking-widest" style={{ fontFamily: 'VCR_OSD_MONO' }}>Overview</Text>
                        <Text className="text-neutral-400 leading-6">
                            {tmdbShow?.overview || (displayShow as any)?.overview || "No overview available."}
                        </Text>
                    </View>


                    {/* Franchise & Sorting Details (Global for Movie) */}
                    {!isReadOnly && ownedFormats.length > 0 && (
                        <View className="mt-6">
                            <Text className="text-white font-bold mb-2">Franchise & Sorting Tags</Text>
                            <View className="flex-row gap-2 mb-2">
                                <View className="flex-1">
                                    <TextInput
                                        className="bg-neutral-900 text-white p-3 rounded-lg border border-neutral-800 font-mono text-sm"
                                        placeholder="Franchise (e.g. Terminator)"
                                        placeholderTextColor="#525252"
                                        value={franchiseValue}
                                        onChangeText={(text) => setLocalFranchise(text)}
                                        autoCapitalize="words"
                                        autoCorrect={false}
                                    />
                                </View>
                                <View className="w-1/3">
                                    <TextInput
                                        className="bg-neutral-900 text-white p-3 rounded-lg border border-neutral-800 font-mono text-sm"
                                        placeholder="Order #"
                                        placeholderTextColor="#525252"
                                        keyboardType="numeric"
                                        value={franchiseOrderValue}
                                        onChangeText={(text) => setLocalFranchiseOrder(text)}
                                    />
                                </View>
                            </View>
                            <View className="mb-2">
                                <TextInput
                                    className="bg-neutral-900 text-white p-3 rounded-lg border border-neutral-800 font-mono text-sm"
                                    placeholder="Sorting Tags (comma separated)"
                                    placeholderTextColor="#525252"
                                    value={sortingTagsValue}
                                    onChangeText={(text) => setLocalSortingTags(text)}
                                    autoCapitalize="none"
                                    autoCorrect={false}
                                />
                            </View>
                            <View className="mb-2">
                                <TextInput
                                    className="bg-neutral-900 text-white p-3 rounded-lg border border-neutral-800 font-mono text-sm"
                                    placeholder="Custom Primary Genre (e.g. Documentary)"
                                    placeholderTextColor="#525252"
                                    value={customGenreValue}
                                    onChangeText={(text) => setLocalCustomGenre(text)}
                                    autoCapitalize="words"
                                    autoCorrect={false}
                                />
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} className="flex-row mt-2" contentContainerStyle={{ paddingVertical: 4 }}>
                                    {genresInUse.map(g => (
                                        <Pressable
                                            key={g}
                                            onPress={() => {
                                                playSound('click');
                                                if (customGenreValue.toLowerCase() === g.toLowerCase()) {
                                                    setLocalCustomGenre('');
                                                } else {
                                                    setLocalCustomGenre(g);
                                                }
                                            }}
                                            className={`mr-2 px-3 py-1.5 rounded-full border ${customGenreValue.toLowerCase() === g.toLowerCase() ? 'bg-amber-600 border-amber-500' : 'bg-neutral-900 border-neutral-800'}`}
                                        >
                                            <Text className={`font-mono text-xs ${customGenreValue.toLowerCase() === g.toLowerCase() ? 'text-white font-bold' : 'text-neutral-400'}`}>
                                                {g}
                                            </Text>
                                        </Pressable>
                                    ))}
                                </ScrollView>
                            </View>
                            {(localFranchise !== (activeItem?.franchise || '') || 
                              localFranchiseOrder !== (activeItem?.franchise_order?.toString() || '') ||
                              localSortingTags !== (displayShow?.sorting_tags || '') ||
                              localCustomGenre !== (displayShow?.custom_genre || '')) && (
                                <Pressable
                                    disabled={updateShowFranchiseMutation.isPending}
                                    onPress={async () => {
                                        try {
                                            if (displayShow?.id) {
                                                const franchiseOrderToSave = franchiseOrderValue.trim() === '' ? null : parseFloat(franchiseOrderValue);
                                                await updateShowFranchiseMutation.mutateAsync({
                                                    showId: activeShow?.id || displayShow.id,
                                                    seasonNumber: activeItem?.season_number || 1,
                                                    franchise: franchiseValue || null,
                                                    franchiseOrder: isNaN(franchiseOrderToSave as any) ? null : franchiseOrderToSave,
                                                    sortingTags: sortingTagsValue || null,
                                                    customGenre: customGenreValue || null
                                                });
                                                playSound('click');
                                                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                                            }
                                        } catch (e: any) {
                                            console.error('Franchise save error:', e);
                                            Alert.alert('Error', 'Failed to save settings: ' + (e?.message || e));
                                        }
                                    }}
                                    className="bg-amber-600/10 border border-amber-600/50 p-3 rounded-lg items-center mt-1"
                                >
                                    {updateShowFranchiseMutation.isPending ? (
                                        <ActivityIndicator size="small" color="#f59e0b" />
                                    ) : (
                                        <Text className="text-amber-500 font-mono text-xs font-bold">SAVE TITLE SETTINGS</Text>
                                    )}
                                </Pressable>
                            )}
                        </View>
                    )}

                    {/* Format Notes & Release Customization Section */}
                    {
                        showItems.length > 0 && !isReadOnly && (
                            <View className="mt-6">
                                <Text className="text-white font-bold mb-2">Release Details, VHS Volumes & Format Notes</Text>
                                {showItems.map((item: any) => {
                                    const currentCustomTitle = localCustomTitles[item.id] !== undefined ? localCustomTitles[item.id] : (getItemCustomTitle(item) || '');
                                    const savedMultipack = getItemMultipack(item);
                                    const isPackChecked = localIsMultipack[item.id] !== undefined ? localIsMultipack[item.id] : !!savedMultipack;
                                    const currentMultipackName = localMultipacks[item.id] !== undefined ? localMultipacks[item.id] : (savedMultipack || '');
                                    const currentEdition = localEditions[item.id] !== undefined ? localEditions[item.id] : (item.edition || '');
                                    const defaultSeasonStr = isSpecialSeason(item.season_number) ? '0' : String(item.season_number ?? 1);
                                    const currentSeasonStr = localSeasons[item.id] !== undefined ? localSeasons[item.id] : defaultSeasonStr;
                                    const parsedCurrentSeason = parseInt(currentSeasonStr, 10);
                                    const isSpecialCopy = currentSeasonStr === '0' || (!isNaN(parsedCurrentSeason) && parsedCurrentSeason <= 0);
                                    const seasonLabel = isSpecialSeason(item.season_number) ? 'SPECIAL / VOL' : `S${item.season_number || 1}`;

                                    return (
                                    <View key={item.id} className="mb-5 bg-neutral-900/40 border border-neutral-800/80 rounded-xl p-3">
                                        <View className="flex-row items-center flex-wrap mb-2.5">
                                            <Pressable 
                                                onPress={() => {
                                                    setSelectedItemId(item.id);
                                                    playSound('click');
                                                }}
                                                className={`px-2 py-1 rounded shrink-0 ${FORMAT_COLORS[item.format] || 'bg-neutral-800'}`}
                                            >
                                                <Text className="text-white font-mono text-xs font-bold">{`${seasonLabel} • ${item.format === 'BluRay' ? 'Blu-ray' : item.format}`}</Text>
                                            </Pressable>
                                            {item.status === 'wishlist' && (
                                                <View className="border border-dashed border-neutral-500 px-1.5 py-0.5 rounded-sm ml-2">
                                                    <Text className="text-neutral-400 font-mono text-[9px] font-bold uppercase tracking-wider">WISHLIST</Text>
                                                </View>
                                            )}
                                            {item.value_estimate !== null && item.value_estimate !== undefined && !isErrantShippingPrice(item.value_estimate) && (
                                                <View className="bg-neutral-800 border border-neutral-700/50 px-2 py-0.5 rounded ml-2">
                                                    <Text className="text-amber-400 font-mono text-[10px] font-bold">
                                                        EST: ${Number(item.value_estimate).toFixed(2)}
                                                    </Text>
                                                </View>
                                            )}
                                            <Pressable
                                                onPress={async () => {
                                                    const isBoot = localBootlegs[item.id] !== undefined ? localBootlegs[item.id] : (item.is_bootleg || false);
                                                    const newVal = !isBoot;
                                                    setLocalBootlegs(prev => ({ ...prev, [item.id]: newVal }));
                                                    playSound('click');
                                                    await updateMutation.mutateAsync({
                                                        itemId: item.id,
                                                        updates: { is_bootleg: newVal }
                                                    });
                                                }}
                                                className={`ml-2 px-2 py-1 rounded border ${(localBootlegs[item.id] !== undefined ? localBootlegs[item.id] : (item.is_bootleg || false)) ? 'bg-red-500 border-red-400' : 'bg-neutral-800 border-neutral-700'}`}
                                            >
                                                <Text className="text-white font-mono text-[10px] font-bold">BOOT</Text>
                                            </Pressable>
                                            <Pressable
                                                onPress={() => {
                                                    setSelectedItemId(item.id);
                                                    setTimeout(() => handleUploadCustomArt('poster'), 50);
                                                }}
                                                className="ml-2 px-2 py-1 rounded border bg-amber-600/15 border-amber-500/40 flex-row items-center gap-1"
                                            >
                                                <Ionicons name="image-outline" size={11} color="#f59e0b" />
                                                <Text className="text-amber-400 font-mono text-[9px] font-bold">
                                                    {item.custom_poster_url ? 'CHANGE COVER' : 'CUSTOM COVER'}
                                                </Text>
                                            </Pressable>
                                            <Text className="text-neutral-500 font-mono text-[9px] ml-auto uppercase font-bold">
                                                Added: {new Date(item.created_at).toLocaleDateString()}
                                            </Text>
                                        </View>

                                        {/* Season vs Special / VHS Volume Toggle */}
                                        <View className="flex-row items-center gap-2 mb-2">
                                            <Pressable
                                                onPress={() => {
                                                    playSound('click');
                                                    setLocalSeasons(prev => ({ ...prev, [item.id]: isSpecialCopy ? '1' : currentSeasonStr }));
                                                }}
                                                className={`flex-1 py-2 px-3 rounded-lg border items-center ${!isSpecialCopy ? 'bg-amber-500/20 border-amber-500/50' : 'bg-neutral-900 border-neutral-800'}`}
                                            >
                                                <Text className={`font-mono text-[10px] font-bold ${!isSpecialCopy ? 'text-amber-400' : 'text-neutral-500'}`}>
                                                    STANDARD SEASON
                                                </Text>
                                            </Pressable>
                                            <Pressable
                                                onPress={() => {
                                                    playSound('click');
                                                    setLocalSeasons(prev => ({ ...prev, [item.id]: '0' }));
                                                }}
                                                className={`flex-1 py-2 px-3 rounded-lg border items-center ${isSpecialCopy ? 'bg-amber-500/20 border-amber-500/50' : 'bg-neutral-900 border-neutral-800'}`}
                                            >
                                                <Text className={`font-mono text-[10px] font-bold ${isSpecialCopy ? 'text-amber-400' : 'text-neutral-500'}`}>
                                                    SPECIAL / VHS VOLUME
                                                </Text>
                                            </Pressable>
                                            {!isSpecialCopy && (
                                                <TextInput
                                                    className="bg-neutral-900 text-white px-3 py-1.5 rounded-lg border border-neutral-800 font-mono text-xs w-20 text-center"
                                                    placeholder="S#"
                                                    placeholderTextColor="#525252"
                                                    keyboardType="numeric"
                                                    value={currentSeasonStr}
                                                    onChangeText={(text) => setLocalSeasons(prev => ({ ...prev, [item.id]: text }))}
                                                />
                                            )}
                                        </View>

                                        <Text className="text-neutral-500 font-mono text-[10px] font-bold uppercase mb-1">
                                            Custom Release Title (Displays as its own title on your shelf)
                                        </Text>
                                        <TextInput
                                            className="bg-neutral-900 text-white p-3 rounded-lg border border-neutral-800 font-mono text-sm mb-2"
                                            placeholder={`e.g. ${displayShow.name || displayShow.title || 'Show'}: Vol. 1`}
                                            placeholderTextColor="#525252"
                                            value={currentCustomTitle}
                                            onChangeText={(text) => setLocalCustomTitles(prev => ({ ...prev, [item.id]: text }))}
                                            autoCapitalize="words"
                                            autoCorrect={false}
                                        />

                                        <Text className="text-neutral-500 font-mono text-[10px] font-bold uppercase mb-1">
                                            Edition / Format Text
                                        </Text>
                                        <TextInput
                                             className="bg-neutral-900 text-white p-3 rounded-lg border border-neutral-800 font-mono text-sm mb-2"
                                             placeholder="Edition (Collector's Edition, Box Set, Volume #, etc.)"
                                             placeholderTextColor="#525252"
                                             value={currentEdition}
                                             onChangeText={(text) => setLocalEditions(prev => ({ ...prev, [item.id]: text }))}
                                             autoCapitalize="words"
                                             autoCorrect={false}
                                         />

                                        {/* Multi-pack / Compilation Checkbox & Input */}
                                        <View className="bg-neutral-900 border border-neutral-800 rounded-lg p-3 mb-2">
                                            <Pressable
                                                onPress={() => {
                                                    playSound('click');
                                                    setLocalIsMultipack(prev => ({ ...prev, [item.id]: !isPackChecked }));
                                                }}
                                                className="flex-row items-center justify-between"
                                            >
                                                <View className="flex-row items-center gap-2 flex-1 pr-2">
                                                    <View className={`w-5 h-5 rounded border items-center justify-center ${isPackChecked ? 'bg-amber-500 border-amber-400' : 'bg-neutral-950 border-neutral-700'}`}>
                                                        {isPackChecked && <Ionicons name="checkmark" size={14} color="#000" />}
                                                    </View>
                                                    <View className="flex-1">
                                                        <Text className="text-white font-mono text-xs font-bold">
                                                            PART OF A COMPILATION / MULTI-PACK
                                                        </Text>
                                                        <Text className="text-neutral-500 font-mono text-[9px]">
                                                            Displays a stacked Multi-pack card in your collection
                                                        </Text>
                                                    </View>
                                                </View>
                                                {currentEdition.trim().length > 0 && (!isPackChecked || !currentMultipackName.trim()) && (
                                                    <Pressable
                                                        onPress={() => {
                                                            playSound('click');
                                                            setLocalIsMultipack(prev => ({ ...prev, [item.id]: true }));
                                                            setLocalMultipacks(prev => ({ ...prev, [item.id]: currentEdition.trim() }));
                                                        }}
                                                        className="bg-amber-500/15 border border-amber-500/40 px-2 py-1 rounded"
                                                    >
                                                        <Text className="text-amber-400 font-mono text-[8px] font-bold">USE EDITION</Text>
                                                    </Pressable>
                                                )}
                                            </Pressable>

                                            {isPackChecked && (
                                                <View className="mt-3 pt-2.5 border-t border-neutral-800">
                                                    <TextInput
                                                        className="bg-neutral-950 text-white p-2.5 rounded-lg border border-neutral-800 font-mono text-xs"
                                                        placeholder="Multi-pack Name (e.g. South Park VHS 3-Pack)"
                                                        placeholderTextColor="#525252"
                                                        value={currentMultipackName}
                                                        onChangeText={(text) => setLocalMultipacks(prev => ({ ...prev, [item.id]: text }))}
                                                        autoCapitalize="words"
                                                        autoCorrect={false}
                                                    />
                                                    {existingMultipacks.length > 0 && (
                                                        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mt-2">
                                                            <View className="flex-row gap-1.5">
                                                                {existingMultipacks.map((pack) => {
                                                                    const isSelected = currentMultipackName.trim().toLowerCase() === pack.toLowerCase();
                                                                    return (
                                                                        <Pressable
                                                                            key={pack}
                                                                            onPress={() => {
                                                                                playSound('click');
                                                                                setLocalMultipacks(prev => ({ ...prev, [item.id]: pack }));
                                                                            }}
                                                                            className={`px-2.5 py-1 rounded-full border ${isSelected ? 'bg-amber-500/20 border-amber-500' : 'bg-neutral-950 border-neutral-800'}`}
                                                                        >
                                                                            <Text className={`font-mono text-[9px] ${isSelected ? 'text-amber-400 font-bold' : 'text-neutral-400'}`}>
                                                                                📦 {pack}
                                                                            </Text>
                                                                        </Pressable>
                                                                    );
                                                                })}
                                                            </View>
                                                        </ScrollView>
                                                    )}
                                                </View>
                                            )}
                                        </View>

                                        <TextInput
                                            className="bg-neutral-900 text-white p-3 rounded-lg border border-neutral-800 font-mono text-sm"
                                            placeholder={`Add notes or episode list for your ${`${seasonLabel} • ${item.format === 'BluRay' ? 'Blu-ray' : item.format}`} copy...`}
                                            placeholderTextColor="#525252"
                                            multiline
                                            value={localNotes[item.id] !== undefined ? localNotes[item.id] : (item.notes || '')}
                                            onChangeText={(text) => setLocalNotes(prev => ({ ...prev, [item.id]: text }))}
                                        />

                                        <View className="mt-2 mb-1">
                                            <View className="flex-row items-center justify-between mb-1">
                                                <Text className="text-neutral-500 font-mono text-[10px] font-bold uppercase">Estimated Market Value ($)</Text>
                                                <View className="flex-row items-center gap-2">
                                                    <Pressable
                                                        onPress={() => handleGenerateValue(item.id, item.format, item.edition)}
                                                        disabled={isGeneratingValue[item.id]}
                                                        className={`bg-neutral-800 px-2 py-1 rounded border border-neutral-700 flex-row items-center gap-1 active:opacity-75 ${isGeneratingValue[item.id] ? 'opacity-50' : ''}`}
                                                    >
                                                        {isGeneratingValue[item.id] ? (
                                                            <ActivityIndicator size={10} color="#10b981" />
                                                        ) : (
                                                            <Ionicons name="sparkles" size={10} color="#10b981" style={{ marginTop: -1 }} />
                                                        )}
                                                        <Text className="text-emerald-500 font-mono text-[9px] font-bold uppercase">
                                                            {isGeneratingValue[item.id] ? 'GENERATING...' : 'AUTO VALUE'}
                                                        </Text>
                                                    </Pressable>
                                                    {Platform.OS === 'web' && (
                                                        <Pressable
                                                            onPress={() => {
                                                                playSound('click');
                                                                const targetTitle = item.shows?.name || activeShow?.name || displayShow?.name || '';
                                                                Linking.openURL(getEbaySearchUrl(targetTitle, item.format, item.edition));
                                                            }}
                                                            className="bg-neutral-800 px-2 py-1 rounded border border-neutral-700 flex-row items-center gap-1 active:opacity-75"
                                                        >
                                                            <Ionicons name="search-outline" size={10} color="#f59e0b" style={{ marginTop: -1 }} />
                                                            <Text className="text-amber-500 font-mono text-[9px] font-bold uppercase">Search eBay</Text>
                                                        </Pressable>
                                                    )}
                                                </View>
                                            </View>
                                            <TextInput
                                                nativeID={`value-input-${item.id}`}
                                                {...({ name: `value-${item.id}` } as any)}
                                                className="bg-neutral-900 text-white p-3 rounded-lg border border-neutral-800 font-mono text-sm"
                                                placeholder="Enter custom value..."
                                                placeholderTextColor="#525252"
                                                keyboardType="decimal-pad"
                                                value={localValues[item.id] !== undefined ? localValues[item.id] : (item.value_estimate && !isErrantShippingPrice(item.value_estimate) ? item.value_estimate.toString() : '')}
                                                onChangeText={(text) => setLocalValues(prev => ({ ...prev, [item.id]: text }))}
                                            />
                                        </View>
                                        
                                        <View className="flex-row gap-2 my-2">
                                            <Pressable
                                                onPress={async () => {
                                                    const isForSale = localForSale[item.id] !== undefined ? localForSale[item.id] : (item.for_sale || false);
                                                    const newVal = !isForSale;
                                                    setLocalForSale(prev => ({ ...prev, [item.id]: newVal }));
                                                    playSound('click');
                                                    await updateMutation.mutateAsync({ itemId: item.id, updates: { for_sale: newVal } });
                                                }}
                                                className={`flex-1 py-3 px-3 rounded-lg flex-row items-center border ${(localForSale[item.id] !== undefined ? localForSale[item.id] : item.for_sale) ? 'bg-emerald-900/30 border-emerald-500/50' : 'bg-neutral-900 border-neutral-800'}`}
                                            >
                                                <Ionicons name="cash-outline" size={14} color={(localForSale[item.id] !== undefined ? localForSale[item.id] : item.for_sale) ? '#10b981' : '#a3a3a3'} />
                                                <Text className={`font-mono font-bold text-[10px] ml-2 ${(localForSale[item.id] !== undefined ? localForSale[item.id] : item.for_sale) ? 'text-emerald-400' : 'text-neutral-500'}`}>FOR SALE</Text>
                                            </Pressable>

                                            <Pressable
                                                onPress={async () => {
                                                    const isForTrade = localForTrade[item.id] !== undefined ? localForTrade[item.id] : (item.for_trade || false);
                                                    const newVal = !isForTrade;
                                                    setLocalForTrade(prev => ({ ...prev, [item.id]: newVal }));
                                                    playSound('click');
                                                    await updateMutation.mutateAsync({ itemId: item.id, updates: { for_trade: newVal } });
                                                }}
                                                className={`flex-1 py-3 px-3 rounded-lg flex-row items-center border ${(localForTrade[item.id] !== undefined ? localForTrade[item.id] : item.for_trade) ? 'bg-blue-900/30 border-blue-500/50' : 'bg-neutral-900 border-neutral-800'}`}
                                            >
                                                <Ionicons name="swap-horizontal-outline" size={14} color={(localForTrade[item.id] !== undefined ? localForTrade[item.id] : item.for_trade) ? '#3b82f6' : '#a3a3a3'} />
                                                <Text className={`font-mono font-bold text-[10px] ml-2 ${(localForTrade[item.id] !== undefined ? localForTrade[item.id] : item.for_trade) ? 'text-blue-400' : 'text-neutral-500'}`}>FOR TRADE</Text>
                                            </Pressable>
                                        </View>

                                        {(localForSale[item.id] !== undefined ? localForSale[item.id] : item.for_sale) && (
                                            <View className="bg-neutral-900 p-3 rounded-lg flex-row items-center border border-neutral-800 mb-2">
                                                <Text className="text-emerald-500 font-mono font-bold mr-2">$</Text>
                                                <TextInput
                                                    className="flex-1 text-white font-mono text-sm h-10"
                                                    placeholder="Asking Price"
                                                    placeholderTextColor="#333"
                                                    keyboardType="numeric"
                                                    defaultValue={item.price?.toString() || ''}
                                                    onEndEditing={async (e) => {
                                                        const p = parseFloat(e.nativeEvent.text);
                                                        await updateMutation.mutateAsync({ itemId: item.id, updates: { price: isNaN(p) ? null : p } });
                                                    }}
                                                />
                                            </View>
                                        )}

                                        <Pressable
                                            disabled={updateMutation.isPending || updateShowFranchiseMutation.isPending}
                                            onPress={async () => {
                                                try {
                                                    // Track used season numbers per format across all copies so multiple Specials/VHS Volumes never collide
                                                    const usedSpecialSeasonsByFormat = new Map<string, Set<number>>();
                                                    for (const copy of showItems) {
                                                        const fmt = copy.format;
                                                        if (!usedSpecialSeasonsByFormat.has(fmt)) {
                                                            usedSpecialSeasonsByFormat.set(fmt, new Set());
                                                        }
                                                    }

                                                    for (const copy of showItems) {
                                                        const copyNote = localNotes[copy.id] !== undefined ? localNotes[copy.id] : (copy.notes || '');
                                                        const copyEdition = localEditions[copy.id] !== undefined ? localEditions[copy.id] : (copy.edition || '');
                                                        const copyCustomTitle = (localCustomTitles[copy.id] !== undefined ? localCustomTitles[copy.id] : (getItemCustomTitle(copy) || '')).trim();
                                                        const copySavedMultipack = getItemMultipack(copy);
                                                        const copyPackChecked = localIsMultipack[copy.id] !== undefined ? localIsMultipack[copy.id] : !!copySavedMultipack;
                                                        const copyMultipack = copyPackChecked
                                                            ? (localMultipacks[copy.id] !== undefined ? localMultipacks[copy.id] : (copySavedMultipack || '')).trim()
                                                            : '';
                                                        const copyDefaultSeasonStr = isSpecialSeason(copy.season_number) ? '0' : String(copy.season_number ?? 1);
                                                        const copySeasonStr = localSeasons[copy.id] !== undefined ? localSeasons[copy.id] : copyDefaultSeasonStr;
                                                        const parsedCopySeason = parseInt(copySeasonStr, 10);
                                                        const wantSpecial = copySeasonStr === '0' || (!isNaN(parsedCopySeason) && parsedCopySeason <= 0);

                                                        let seasonToSave: number;
                                                        if (wantSpecial) {
                                                            const fmtSet = usedSpecialSeasonsByFormat.get(copy.format)!;
                                                            // Prefer keeping its existing non-positive season_number if unused
                                                            if (isSpecialSeason(copy.season_number) && !fmtSet.has(Number(copy.season_number))) {
                                                                seasonToSave = Number(copy.season_number);
                                                            } else {
                                                                let candidate = 0;
                                                                while (fmtSet.has(candidate)) {
                                                                    candidate -= 1;
                                                                }
                                                                seasonToSave = candidate;
                                                            }
                                                            fmtSet.add(seasonToSave);
                                                        } else {
                                                            seasonToSave = !isNaN(parsedCopySeason) && parsedCopySeason > 0
                                                                ? parsedCopySeason
                                                                : (!isSpecialSeason(copy.season_number) ? (copy.season_number ?? 1) : 1);
                                                        }

                                                        const bootToSave = localBootlegs[copy.id] !== undefined ? localBootlegs[copy.id] : (copy.is_bootleg || false);
                                                        const valRaw = localValues[copy.id] !== undefined ? localValues[copy.id] : (copy.value_estimate?.toString() || '');
                                                        const valToSave = valRaw.trim() === '' ? null : parseFloat(valRaw);
                                                        const updatedLists = withItemMetadata(copy.custom_lists, {
                                                            customTitle: copyCustomTitle || null,
                                                            multipack: copyMultipack || null,
                                                        });

                                                        const isTargetCopy = copy.id === item.id;
                                                        const hasUnsavedChanges =
                                                            localNotes[copy.id] !== undefined ||
                                                            localEditions[copy.id] !== undefined ||
                                                            localCustomTitles[copy.id] !== undefined ||
                                                            localIsMultipack[copy.id] !== undefined ||
                                                            localMultipacks[copy.id] !== undefined ||
                                                            localSeasons[copy.id] !== undefined ||
                                                            localBootlegs[copy.id] !== undefined ||
                                                            localValues[copy.id] !== undefined ||
                                                            seasonToSave !== copy.season_number;

                                                        if (isTargetCopy || hasUnsavedChanges) {
                                                            await updateMutation.mutateAsync({
                                                                itemId: copy.id,
                                                                updates: {
                                                                    notes: copyNote,
                                                                    edition: copyEdition || null,
                                                                    season_number: seasonToSave,
                                                                    is_bootleg: bootToSave,
                                                                    value_estimate: isNaN(valToSave as any) ? null : valToSave,
                                                                    custom_lists: updatedLists,
                                                                }
                                                            });
                                                        }
                                                    }

                                                    if (refetch) await refetch();
                                                    playSound('click');
                                                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                                                } catch (e: any) {
                                                    console.error('Failed to save release details:', e);
                                                    Alert.alert('Save Error', e?.message || 'Could not save release details.');
                                                }
                                            }}
                                            className={`mt-2 self-end px-4 py-2 rounded-lg border flex-row items-center ${updateMutation.isPending ? 'bg-neutral-800 border-neutral-700' : 'bg-amber-600/10 border-amber-600/50'}`}
                                        >
                                            {updateMutation.isPending ? (
                                                <ActivityIndicator size="small" color="#f59e0b" style={{ marginRight: 8, transform: [{ scale: 0.8 }] }} />
                                            ) : null}
                                            <Text className="text-amber-500 font-mono text-xs font-bold">
                                                {updateMutation.isPending ? 'SAVING...' : `SAVE ${`${seasonLabel} • ${item.format === 'BluRay' ? 'Blu-ray' : item.format}`}`}
                                            </Text>
                                        </Pressable>
                                    </View>
                                    );
                                })}
                            </View>
                        )
                    }

                    {/* Curated Stacks Section */}
                    {
                        ownedFormats.length > 0 && !isReadOnly && (
                            <View className="mt-8">
                                <Text className="text-white font-bold mb-3">Curated Stacks</Text>
                                <View className="flex-row flex-wrap gap-2 mb-2">
                                    {getCustomLists(collection).map(listName => {
                                        const isInStack = showItems.some((i: any) => i.custom_lists?.includes(listName));
                                        return (
                                            <Pressable
                                                key={listName}
                                                onPress={() => handleToggleStack(listName)}
                                                className={`px-3 py-1.5 border rounded-full flex-row items-center gap-1 ${isInStack ? 'bg-amber-600/20 border-amber-500' : 'bg-neutral-900 border-neutral-700'}`}
                                            >
                                                <Ionicons name={isInStack ? 'checkmark' : 'add'} size={14} color={isInStack ? '#f59e0b' : '#a3a3a3'} />
                                                <Text className={`font-mono text-xs ${isInStack ? 'text-amber-500 font-bold' : 'text-neutral-400'}`}>
                                                    {listName}
                                                </Text>
                                            </Pressable>
                                        );
                                    })}

                                    <Pressable
                                        onPress={() => {
                                            playSound('click');
                                            setShowNewStackInput(!showNewStackInput);
                                        }}
                                        className={`px-3 py-1.5 border rounded-full flex-row items-center gap-1 ${showNewStackInput ? 'bg-neutral-800 border-neutral-600' : 'bg-neutral-900 border-neutral-700 border-dashed'}`}
                                    >
                                        <Ionicons name={showNewStackInput ? 'close' : 'add'} size={14} color={showNewStackInput ? '#fff' : '#a3a3a3'} />
                                        <Text className={`font-mono text-xs ${showNewStackInput ? 'text-white' : 'text-neutral-500'}`}>
                                            {showNewStackInput ? 'CANCEL' : 'NEW STACK'}
                                        </Text>
                                    </Pressable>
                                </View>

                                {showNewStackInput && (
                                    <View className="flex-row items-center gap-2 mt-2">
                                        <TextInput
                                            className="flex-1 bg-neutral-900 text-white px-3 py-2 rounded-lg border border-neutral-800 font-mono text-sm"
                                            placeholder="Stack Name..."
                                            placeholderTextColor="#525252"
                                            value={newStackName}
                                            onChangeText={setNewStackName}
                                            autoFocus
                                            onSubmitEditing={handleCreateStack}
                                            returnKeyType="done"
                                        />
                                        <Pressable
                                            onPress={handleCreateStack}
                                            disabled={!newStackName.trim() || updateMutation.isPending}
                                            className={`px-4 py-2 rounded-lg border ${newStackName.trim() ? 'bg-amber-600/10 border-amber-600/50' : 'bg-neutral-900 border-neutral-800'}`}
                                        >
                                            <Text className={`font-mono text-xs font-bold ${newStackName.trim() ? 'text-amber-500' : 'text-neutral-600'}`}>
                                                SAVE
                                            </Text>
                                        </Pressable>
                                    </View>
                                )}
                            </View>
                        )
                    }

                    {/* Owned Formats Section */}
                    {
                        showItems.length > 0 && (
                            <View className="mt-8">
                                <Text className="text-white font-bold mb-3">
                                    {showItems.every((i: any) => i.status === 'wishlist')
                                        ? 'Wishlist Formats'
                                        : showItems.every((i: any) => i.status === 'owned')
                                            ? 'Owned Formats'
                                            : 'Formats in Library'}
                                </Text>
                                <View className="gap-2">
                                    {showItems.map((item: any) => {
                                        const isLoaded = activeItem?.id === item.id;
                                        const seasonBadge = isSpecialSeason(item.season_number) ? 'SPECIAL / VOL' : `S${item.season_number || 1}`;
                                        return (
                                            <View key={item.id} className={`flex-row items-center justify-between p-3 rounded-lg border ${isLoaded ? 'border-amber-500 bg-neutral-900' : 'border-neutral-800 bg-neutral-900'}`}>
                                                <View className="flex-1 flex-row items-center flex-wrap gap-2 mr-2">
                                                    <Pressable
                                                        className="flex-row items-center gap-2 active:opacity-70"
                                                        onPress={() => {
                                                            setSelectedItemId(item.id);
                                                            playSound('click');
                                                        }}
                                                    >
                                                        <View style={{
                                                            borderWidth: isLoaded ? 2 : 0,
                                                            borderColor: '#fff',
                                                            borderRadius: 6,
                                                            padding: isLoaded ? 1 : 0,
                                                        }}>
                                                            <View className={`px-2 py-1 rounded shrink-0 ${FORMAT_COLORS[item.format] || 'bg-neutral-800'}`}>
                                                                <Text className="text-white font-mono text-xs font-bold">{`${seasonBadge} • ${item.format === 'BluRay' ? 'Blu-ray' : item.format}`}</Text>
                                                            </View>
                                                        </View>
                                                    </Pressable>
                                                    {item.status === 'wishlist' && (
                                                        <View className="border border-dashed border-neutral-500 px-1.5 py-0.5 rounded-sm">
                                                            <Text className="text-neutral-400 font-mono text-[9px] font-bold uppercase tracking-wider">WISHLIST</Text>
                                                        </View>
                                                    )}
                                                    {item.value_estimate !== null && item.value_estimate !== undefined && !isErrantShippingPrice(item.value_estimate) && (
                                                        <View className="bg-neutral-800 border border-neutral-700/50 px-2 py-0.5 rounded ml-2">
                                                            <Text className="text-amber-400 font-mono text-[10px] font-bold">
                                                                EST: ${Number(item.value_estimate).toFixed(2)}
                                                            </Text>
                                                        </View>
                                                    )}
                                                    {getItemCustomTitle(item) && (
                                                        <Text className="text-white font-mono text-xs font-bold" numberOfLines={1}>
                                                            "{getItemCustomTitle(item)}"
                                                        </Text>
                                                    )}
                                                    {item.edition && (
                                                        <Text className="text-neutral-400 font-mono text-sm flex-1" numberOfLines={2}>({item.edition})</Text>
                                                    )}
                                                    {getItemMultipack(item) && (
                                                        <Pressable
                                                            onPress={() => {
                                                                playSound('click');
                                                                setActiveMultipackModalName(getItemMultipack(item));
                                                            }}
                                                            className="bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 rounded"
                                                        >
                                                            <Text className="text-amber-400 font-mono text-[9px] font-bold">
                                                                📦 {getItemMultipack(item)}
                                                            </Text>
                                                        </Pressable>
                                                    )}
                                                </View>
                                                {!isReadOnly && (
                                                    <Pressable
                                                        onPress={async () => {
                                                            await deleteMutation.mutateAsync(item.id);
                                                            playSound('click');
                                                            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                                                            
                                                            // Auto-pop if that was the last format we owned!
                                                            if (showItems.length <= 1) {
                                                                if (fromStack) {
                                                                    router.replace(`/stack/${fromStack}` as any);
                                                                } else if (router.canGoBack()) {
                                                                    router.back();
                                                                } else {
                                                                    router.replace('/' as any);
                                                                }
                                                            }
                                                        }}
                                                        className="bg-red-900/20 px-3 py-1 rounded border border-red-900/50"
                                                    >
                                                        <Text className="text-red-400 font-mono text-xs">Remove</Text>
                                                    </Pressable>
                                                )}
                                            </View>
                                        );
                                    })}
                                </View>
                            </View>
                        )
                    }


                    {/* Add Format Section */}
                    {!isReadOnly && (
                        <View className="mt-8">
                            <Text className="text-white font-bold mb-1">Add Season, Special, or VHS Volume</Text>
                            <Text className="text-neutral-500 font-mono text-[10px] mb-3">
                                Tap a format to log another season or a standalone episode compilation (e.g. VHS Vol. 1, Vol. 2)
                            </Text>
                        <View className="flex-row flex-wrap gap-2">
                            {FORMATS.map(fmt => {
                                const isOwned = ownedFormats.includes(fmt);
                                const baseColor = FORMAT_COLORS[fmt] || 'bg-neutral-800';

                                return (
                                    <Pressable
                                        key={fmt}
                                        onPress={() => {
                                            setPendingFormat(fmt);
                                            setEditionInput('');
                                            setSeasonInput('');
                                            setModalIsSpecial(fmt === 'VHS');
                                            setModalCustomTitle('');
                                            setModalIsMultipack(false);
                                            setModalMultipackName('');
                                            setModalStatus(thriftMode ? 'wishlist' : 'owned');
                                            setShowEditionModal(true);
                                        }}
                                        className={`px-4 py-2 border rounded-full ${baseColor} border-neutral-700`}
                                    >
                                        <Text className="text-white font-mono font-bold">
                                            {fmt === 'BluRay' ? 'Blu-ray' : fmt}
                                        </Text>
                                </Pressable>
                                );
                            })}
                        </View>
                    </View>
                )}

                {commentActiveItem?.id && (
                    <View key={`copy-social-${commentActiveItem.id}`} className="px-4 md:px-8 mb-6">
                        <Text style={{ color: '#fff', fontSize: 11, fontWeight: 'bold', fontFamily: 'SpaceMono', marginBottom: 4, letterSpacing: 2 }}>REACTIONS</Text>
                        <ShowDetailReactionSection collectionItemId={commentActiveItem.id} userId={userId} />
                        <CommentSection collectionItemId={commentActiveItem.id} />
                    </View>
                )}

                {/* FORCE REMOVE (For Orphans/Bugs) */}
                {!isReadOnly && showItems.length > 0 && (
                    <View className="px-4 md:px-8 mb-24 mt-8 pt-8 border-t border-neutral-900">
                        <Pressable
                            onPress={() => {
                                Alert.alert(
                                    'Force Remove All?',
                                    'This will delete every physical copy of this movie from your tracking list. There is no undo.',
                                    [
                                        { text: 'Cancel', style: 'cancel' },
                                        { 
                                            text: 'DELETE ALL', 
                                            style: 'destructive',
                                            onPress: async () => {
                                                setEjecting(true);
                                                try {
                                                    for (const item of showItems) {
                                                        await deleteMutation.mutateAsync(item.id);
                                                    }
                                                    router.back();
                                                } catch (e) {
                                                    Alert.alert('Error', 'Failed to remove some items');
                                                } finally {
                                                    setEjecting(false);
                                                }
                                            }
                                        }
                                    ]
                                );
                            }}
                            className="bg-red-500/10 border border-red-500/20 p-5 rounded-2xl items-center"
                        >
                            <Text className="text-red-500 font-mono font-bold text-xs uppercase tracking-widest">Force Remove ALL from Collection</Text>
                            <Text className="text-red-500/50 font-mono text-[9px] mt-1">Use this if metadata or ID matching is corrupted</Text>
                        </Pressable>
                    </View>
                )}
                </View>
            </ScrollView >

            {/* Custom Watch Date Modal */}
            <Modal
                visible={showWatchDateModal}
                transparent
                animationType="slide"
                onRequestClose={() => setShowWatchDateModal(false)}
            >
                <View className="flex-1 bg-black/95 justify-center items-center px-4">
                    <View className="bg-neutral-900 w-full max-w-sm rounded-xl border border-neutral-800 p-6 shadow-2xl">
                        <Text className="text-emerald-500 font-mono text-lg font-bold mb-4 uppercase text-center" style={{ fontFamily: 'VCR_OSD_MONO' }}>
                            EDIT WATCH DATE
                        </Text>
                        
                        <Text className="text-neutral-500 font-mono text-[9px] mb-3 tracking-widest uppercase">Presets</Text>
                        
                        <View className="flex-row gap-2 mb-3">
                            <Pressable 
                                onPress={() => handleUpdateWatchDate(new Date().toISOString())}
                                className="flex-1 bg-neutral-800 p-3 rounded-lg border border-neutral-705 items-center active:bg-neutral-700"
                            >
                                <Text className="text-white font-mono text-xs font-bold uppercase">TODAY</Text>
                            </Pressable>
                            
                            <Pressable 
                                onPress={() => handleUpdateWatchDate(new Date(Date.now() - 86400000).toISOString())}
                                className="flex-1 bg-neutral-800 p-3 rounded-lg border border-neutral-705 items-center active:bg-neutral-700"
                            >
                                <Text className="text-white font-mono text-xs font-bold uppercase">YESTERDAY</Text>
                            </Pressable>
                        </View>

                        <Pressable 
                            onPress={() => handleUpdateWatchDate(null)}
                            className="bg-neutral-800 p-3 rounded-lg border border-neutral-705 items-center mb-6 active:bg-neutral-700"
                        >
                            <Text className="text-red-400 font-mono text-xs font-bold uppercase">CLEAR WATCH DATE</Text>
                        </Pressable>

                        <Text className="text-neutral-500 font-mono text-[9px] mb-2 tracking-widest uppercase">Custom Date (YYYY-MM-DD or MM/DD/YYYY)</Text>
                        <TextInput
                            className="bg-black text-white p-3 rounded-lg font-mono text-sm border border-neutral-850 mb-6 text-center"
                            value={customWatchDateText}
                            onChangeText={setCustomWatchDateText}
                            placeholder="e.g. 2026-07-04"
                            placeholderTextColor="#444"
                        />

                        <View className="flex-row gap-3">
                            <Pressable 
                                onPress={() => setShowWatchDateModal(false)}
                                className="flex-1 bg-neutral-800 py-3 rounded-lg border border-neutral-705 items-center active:bg-neutral-700"
                            >
                                <Text className="text-neutral-400 font-mono text-xs font-bold uppercase">Cancel</Text>
                            </Pressable>
                            
                            <Pressable 
                                onPress={() => {
                                    if (!customWatchDateText.trim()) return;
                                    const parsedDate = Date.parse(customWatchDateText.trim());
                                    if (isNaN(parsedDate)) {
                                        Alert.alert('Invalid Date', 'Could not parse the date string. Please use YYYY-MM-DD format.');
                                        return;
                                    }
                                    handleUpdateWatchDate(new Date(parsedDate).toISOString());
                                }}
                                className="flex-1 bg-emerald-600 py-3 rounded-lg items-center active:bg-emerald-700"
                            >
                                <Text className="text-white font-mono text-xs font-bold uppercase">Save</Text>
                            </Pressable>
                        </View>
                    </View>
                </View>
            </Modal>

            <Modal
                visible={showShareModal}
                transparent
                animationType="fade"
                onRequestClose={() => setShowShareModal(false)}
            >
                <View className="flex-1 bg-black/90 items-center justify-center p-4">
                    <Text className="text-white font-mono text-lg mb-8">SHARE YOUR STACK</Text>

                    <ViewShot ref={viewShotRef} options={{ format: 'png', quality: 0.9 }}>
                        <ShareableCard media={displayShow} items={showItems} />
                    </ViewShot>

                    <View className="flex-row gap-4 mt-8">
                        <Pressable
                            onPress={() => setShowShareModal(false)}
                            className="bg-neutral-800 px-6 py-3 rounded-full border border-neutral-700"
                        >
                            <Text className="text-white font-mono">Close</Text>
                        </Pressable>
                        <Pressable
                            onPress={() => Share.share({ message: `Check out ${displayShow.title} on Tracking!\n\nhttps://mediatracking.app/movie/${id}${ownerId ? `?ownerId=${ownerId}` : ''}` })}
                            className="bg-blue-600 px-6 py-3 rounded-full"
                        >
                            <Text className="text-white font-mono font-bold">Share Link</Text>
                        </Pressable>
                        <Pressable
                            onPress={async () => {
                                if (viewShotRef.current?.capture) {
                                    try {
                                        const uri = await viewShotRef.current.capture();
                                        await Sharing.shareAsync(uri);
                                    } catch (e) {
                                        Alert.alert('Error', 'Could not share image');
                                    }
                                }
                            }}
                            className="bg-amber-600 px-6 py-3 rounded-full"
                        >
                            <Text className="text-white font-mono font-bold">Share Image</Text>
                        </Pressable>
                    </View>
                </View>
            </Modal>

            {/* EJECTING OVERLAY */}
            {
                ejecting && (
                    <View className="absolute inset-0 z-[100] bg-[#0000AA] items-center justify-center">
                        {/* Scanlines Effect */}
                        <View className="absolute inset-0 opacity-10">
                            {Array.from({ length: 100 }).map((_: any, i: number) => (
                                <View key={i} className="h-[2px] w-full bg-black mb-[2px]" />
                            ))}
                        </View>

                        {/* Text */}
                        <Text className="text-white font-mono text-4xl font-bold tracking-[8px] italic">
                            {'EJECTING >>'}
                        </Text>
                        <Text className="text-white font-mono text-xl mt-4 opacity-80 tracking-[10px]">
                            PLEASE WAIT...
                        </Text>
                    </View>
                )
            }

            {/* Delete Confirmation Modal */}
            <Modal
                visible={showDeleteModal}
                transparent
                animationType="fade"
                onRequestClose={() => setShowDeleteModal(false)}
            >
                <View className="flex-1 bg-black/80 items-center justify-center p-4">
                    <View className="bg-neutral-900 rounded-lg p-6 w-full max-w-sm border border-neutral-800 shadow-xl">
                        <Ionicons name="trash-outline" size={32} color="#ef4444" style={{ alignSelf: 'center', marginBottom: 16 }} />
                        <Text className="text-white font-bold text-center text-xl mb-2">Delete Movie</Text>
                        <Text className="text-neutral-400 font-mono text-center text-sm mb-6">
                            Are you sure you want to remove this movie and all formats from your collection?
                        </Text>
                        <View className="flex-row gap-3">
                            <Pressable 
                                onPress={() => setShowDeleteModal(false)}
                                className="flex-1 bg-neutral-800 py-3 rounded-lg items-center border border-neutral-700"
                            >
                                <Text className="text-white font-mono font-bold">CANCEL</Text>
                            </Pressable>
                            <Pressable 
                                onPress={handleConfirmDelete}
                                className="flex-1 bg-red-600 border border-red-500 py-3 rounded-lg items-center shadow shadow-red-900/50"
                            >
                                <Text className="text-white font-mono font-bold">DELETE</Text>
                            </Pressable>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* Post to Bulletin Board Modal */}
            <Modal
                visible={showPostModal}
                transparent
                animationType="fade"
                onRequestClose={() => setShowPostModal(false)}
            >
                <View className="flex-1 bg-black/80 items-center justify-center p-4">
                    <View className="bg-yellow-100/90 rounded p-4 w-full max-w-sm shadow-xl" style={{ transform: [{ rotate: '-1deg' }] }}>
                        <View className="flex-row items-center justify-between mb-4">
                            <View className="bg-red-500 w-3 h-3 rounded-full" />
                            <Text className="font-mono text-sm font-bold text-neutral-800">RECOMMEND TITLE</Text>
                        </View>
                        <TextInput
                            className="font-mono text-sm text-neutral-900 min-h-[80px]"
                            placeholder="Write a recommendation or review..."
                            placeholderTextColor="#78716c"
                            multiline
                            value={postContent}
                            onChangeText={setPostContent}
                            autoFocus
                        />
                        <View className="flex-row justify-end mt-4 gap-2">
                            <Pressable 
                                onPress={() => setShowPostModal(false)}
                                className="px-4 py-2 border border-neutral-400 rounded"
                            >
                                <Text className="font-mono font-bold text-xs text-neutral-700">CANCEL</Text>
                            </Pressable>
                            <Pressable 
                                onPress={handleCreatePost}
                                disabled={createPostMutation.isPending || !postContent.trim()}
                                className={`px-4 py-2 bg-neutral-900 rounded ${!postContent.trim() ? 'opacity-50' : ''}`}
                            >
                                <Text className="text-white font-mono font-bold text-xs">
                                    {createPostMutation.isPending ? 'PINNING...' : 'PIN TO BOARD'}
                                </Text>
                            </Pressable>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* Edition Input Modal */}
            <Modal
                visible={showEditionModal}
                transparent
                animationType="fade"
                onRequestClose={() => setShowEditionModal(false)}
            >
                <View className="flex-1 bg-black/80 items-center justify-center p-4">
                    <View className="bg-neutral-900 rounded-lg p-6 w-full max-w-md border border-neutral-800">
                        <Text className="text-white font-bold text-lg mb-2">
                            {modalStatus === 'wishlist' ? 'Add to Wishlist' : 'Add to Collection'}{pendingFormat ? ` (${pendingFormat === 'BluRay' ? 'Blu-ray' : pendingFormat})` : ''}
                        </Text>
                        <Text className="text-neutral-400 font-mono text-xs mb-3">
                            Log a full season or an individual VHS / episode compilation
                        </Text>

                        {/* Format Selection inside Modal */}
                        <View className="flex-row flex-wrap gap-2 mb-3">
                            {FORMATS.map((fmt) => {
                                const isSelected = pendingFormat === fmt;
                                const activeColor = FORMAT_COLORS[fmt] || 'bg-amber-600';
                                return (
                                    <Pressable
                                        key={fmt}
                                        onPress={() => {
                                            playSound('click');
                                            setPendingFormat(fmt);
                                        }}
                                        className={`px-3 py-1.5 rounded-full border ${isSelected ? `${activeColor} border-white` : 'bg-neutral-800 border-neutral-700'}`}
                                    >
                                        <Text className={`font-mono text-xs font-bold ${isSelected ? 'text-white' : 'text-neutral-400'}`}>
                                            {fmt === 'BluRay' ? 'Blu-ray' : fmt}
                                        </Text>
                                    </Pressable>
                                );
                            })}
                        </View>

                        {/* Owned / Wishlist Selection inside Modal */}
                        <View className="flex-row gap-2 mb-3">
                            <Pressable
                                onPress={() => setModalStatus('owned')}
                                className={`flex-1 py-2 rounded ${modalStatus === 'owned' ? 'bg-amber-600' : 'bg-neutral-800'}`}
                            >
                                <Text className={`font-mono text-sm text-center ${modalStatus === 'owned' ? 'text-white' : 'text-neutral-400'}`}>
                                    OWNED
                                </Text>
                            </Pressable>
                            <Pressable
                                onPress={() => setModalStatus('wishlist')}
                                className={`flex-1 py-2 rounded ${modalStatus === 'wishlist' ? 'bg-amber-600' : 'bg-neutral-800'}`}
                            >
                                <Text className={`font-mono text-sm text-center ${modalStatus === 'wishlist' ? 'text-white' : 'text-neutral-400'}`}>
                                    WISHLIST
                                </Text>
                            </Pressable>
                        </View>

                        {/* Season vs Special / VHS Volume Toggle */}
                        <View className="flex-row gap-2 mb-3">
                            <Pressable
                                onPress={() => setModalIsSpecial(false)}
                                className={`flex-1 py-2 rounded border ${!modalIsSpecial ? 'bg-amber-500/20 border-amber-500' : 'bg-neutral-800 border-neutral-700'}`}
                            >
                                <Text className={`font-mono text-xs font-bold text-center ${!modalIsSpecial ? 'text-amber-400' : 'text-neutral-400'}`}>
                                    STANDARD SEASON
                                </Text>
                            </Pressable>
                            <Pressable
                                onPress={() => {
                                    setModalIsSpecial(true);
                                    setSeasonInput('0');
                                }}
                                className={`flex-1 py-2 rounded border ${modalIsSpecial ? 'bg-amber-500/20 border-amber-500' : 'bg-neutral-800 border-neutral-700'}`}
                            >
                                <Text className={`font-mono text-xs font-bold text-center ${modalIsSpecial ? 'text-amber-400' : 'text-neutral-400'}`}>
                                    SPECIAL / VHS VOLUME
                                </Text>
                            </Pressable>
                        </View>

                        {!modalIsSpecial && (
                            <TextInput
                                nativeID="modal-season-input"
                                className="bg-neutral-800 text-white p-3 rounded-lg border border-neutral-700 font-mono text-sm mb-2"
                                placeholder="Season Number (e.g., 1)"
                                placeholderTextColor="#525252"
                                keyboardType="numeric"
                                value={seasonInput}
                                onChangeText={setSeasonInput}
                            />
                        )}

                        <TextInput
                            nativeID="modal-custom-title-input"
                            className="bg-neutral-800 text-white p-3 rounded-lg border border-neutral-700 font-mono text-sm mb-2"
                            placeholder={`Custom Release Title (e.g. ${displayShow.name || displayShow.title || 'South Park'}: Vol. 1)`}
                            placeholderTextColor="#525252"
                            value={modalCustomTitle}
                            onChangeText={setModalCustomTitle}
                            autoCapitalize="words"
                            autoCorrect={false}
                        />

                        <TextInput
                            nativeID="modal-edition-input"
                            {...({ name: 'modal-edition' } as any)}
                            className="bg-neutral-800 text-white p-3 rounded-lg border border-neutral-700 font-mono text-sm mb-3"
                            placeholder="Edition / Format Notes (optional)"
                            placeholderTextColor="#525252"
                            value={editionInput}
                            onChangeText={setEditionInput}
                            autoCapitalize="words"
                            autoCorrect={false}
                        />

                        {/* Multi-pack checkbox inside Add Format Modal */}
                        <View className="bg-neutral-800/80 border border-neutral-700 rounded-lg p-3 mb-4">
                            <Pressable
                                onPress={() => {
                                    playSound('click');
                                    setModalIsMultipack(!modalIsMultipack);
                                }}
                                className="flex-row items-center gap-2"
                            >
                                <View className={`w-5 h-5 rounded border items-center justify-center ${modalIsMultipack ? 'bg-amber-500 border-amber-400' : 'bg-neutral-900 border-neutral-600'}`}>
                                    {modalIsMultipack && <Ionicons name="checkmark" size={14} color="#000" />}
                                </View>
                                <Text className="text-white font-mono text-xs font-bold">
                                    PART OF A COMPILATION / MULTI-PACK
                                </Text>
                            </Pressable>
                            {modalIsMultipack && (
                                <View className="mt-2.5 pt-2.5 border-t border-neutral-700">
                                    <TextInput
                                        className="bg-neutral-900 text-white p-2.5 rounded-lg border border-neutral-700 font-mono text-xs"
                                        placeholder="Multi-pack Name (e.g. South Park VHS 3-Pack)"
                                        placeholderTextColor="#525252"
                                        value={modalMultipackName}
                                        onChangeText={setModalMultipackName}
                                        autoCapitalize="words"
                                        autoCorrect={false}
                                    />
                                    {existingMultipacks.length > 0 && (
                                        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mt-2">
                                            <View className="flex-row gap-1.5">
                                                {existingMultipacks.map((pack) => {
                                                    const isSelected = modalMultipackName.trim().toLowerCase() === pack.toLowerCase();
                                                    return (
                                                        <Pressable
                                                            key={pack}
                                                            onPress={() => {
                                                                playSound('click');
                                                                setModalMultipackName(pack);
                                                            }}
                                                            className={`px-2.5 py-1 rounded-full border ${isSelected ? 'bg-amber-500/20 border-amber-500' : 'bg-neutral-950 border-neutral-700'}`}
                                                        >
                                                            <Text className={`font-mono text-[9px] ${isSelected ? 'text-amber-400 font-bold' : 'text-neutral-300'}`}>
                                                                📦 {pack}
                                                            </Text>
                                                        </Pressable>
                                                    );
                                                })}
                                            </View>
                                        </ScrollView>
                                    )}
                                </View>
                            )}
                        </View>

                        <View className="flex-row gap-2">
                            <Pressable
                                onPress={() => {
                                    setShowEditionModal(false);
                                    setPendingFormat(null);
                                    setEditionInput('');
                                    setSeasonInput('');
                                    setModalIsSpecial(false);
                                    setModalCustomTitle('');
                                    setModalIsMultipack(false);
                                    setModalMultipackName('');
                                }}
                                className="flex-1 bg-neutral-800 py-3 rounded-lg items-center"
                            >
                                <Text className="text-neutral-400 font-mono text-sm font-bold">CANCEL</Text>
                            </Pressable>
                            <Pressable
                                onPress={handleConfirmAddFormat}
                                disabled={addMutation.isPending || !pendingFormat}
                                className={`flex-1 py-3 rounded-lg items-center flex-row justify-center ${modalStatus === 'wishlist' ? 'bg-indigo-600' : 'bg-amber-600'} ${addMutation.isPending || !pendingFormat ? 'opacity-60' : ''}`}
                            >
                                {addMutation.isPending ? (
                                    <ActivityIndicator size="small" color="#fff" />
                                ) : (
                                    <Text className="text-white font-mono text-xs font-bold uppercase">
                                        {modalStatus === 'wishlist' ? 'ADD TO WISHLIST' : 'ADD TO COLLECTION'}
                                    </Text>
                                )}
                            </Pressable>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* Edit Manual Details Modal */}
            

            {/* Image Crop Modal */}
            {
                pendingImageUri && (
                    <ImageCropModal
                        visible={cropModalVisible}
                        imageUri={pendingImageUri}
                        onClose={() => {
                            setCropModalVisible(false);
                            if (pendingImageUri && pendingImageUri.startsWith('blob:')) {
                                URL.revokeObjectURL(pendingImageUri);
                            }
                            setPendingImageUri(null);
                        }}
                        onSave={handleSaveCustomArt}
                        targetRatio={(() => {
                            if (customArtType === 'backdrop') return 16 / 9;
                            const ratio = activeFormat === 'VHS' ? 2 / 3.5 : (activeFormat === 'BluRay' || activeFormat === '4K') ? 0.78 : 0.71;
                            return ratio;
                        })()}
                    />
                )
            }
            {showCelebration && celebratedItem && (
                <CelebrationOverlay
                    item={celebratedItem}
                    onClose={() => {
                        setShowCelebration(false);
                        setCelebratedItem(null);
                        refetch();
                    }}
                />
            )}
            <MultipackModal
                visible={!!activeMultipackModalName}
                packName={activeMultipackModalName}
                items={collection || []}
                userId={userId}
                isReadOnly={isReadOnly}
                onClose={() => setActiveMultipackModalName(null)}
                onSelectItem={(selected) => {
                    if (selected.media_type === 'tv') {
                        const sId = selected.show_id || selected.shows?.id;
                        if (sId) router.push({ pathname: '/show/[id]', params: { id: sId, season: selected.season_number ?? 1, itemId: selected.id } } as any);
                    } else {
                        const mId = selected.movie_id || selected.movies?.id;
                        if (mId) router.push({ pathname: '/movie/[id]', params: { id: mId, itemId: selected.id } } as any);
                    }
                }}
            />
        </View >
    );

}
