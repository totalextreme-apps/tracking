import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState, useMemo } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, Text, TextInput, View, Share, Linking, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlossyCard } from '@/components/GlossyCard';
import { NoPosterPlaceholder } from '@/components/NoPosterPlaceholder';
import { VHSCard } from '@/components/VHSCard';

import { ImageCropModal } from '@/components/ImageCropModal';
import { MultipackModal } from '@/components/MultipackModal';
import { ShareableCard } from '@/components/ShareableCard';
import { useAuth } from '@/context/AuthContext';
import { useSound } from '@/context/SoundContext';
import { useThriftMode } from '@/context/ThriftModeContext';
import { useAddToCollection, useBulkUpdateCustomLists, useCollection, useDeleteCollectionItem, useUpdateCollectionItem, useUpdateManualMovie, useLogWatchEvent, useDecrementWatchEvent, useUpdateMovieFranchise } from '@/hooks/useCollection';
import { STALE_TIMES, setCachedMovie } from '@/lib/query-client';
import { useCreatePost } from '@/hooks/useSocial';
import { ReviewSection } from '@/components/ReviewSection';
import { CommentSection } from '@/components/CommentSection';
import { CelebrationOverlay } from '@/components/CelebrationOverlay';
import { deleteFromCloudinary, uploadToCloudinary } from '@/lib/cloudinary';
import { getCustomLists, getExistingMultipacks, getItemCustomTitle, getItemDisplayTitle, getItemMultipack, withItemMetadata } from '@/lib/collection-utils';
import { supabase } from '@/lib/supabase';
import { fetchEbaySoldValue, getEbaySearchUrl, isErrantShippingPrice } from '@/lib/pricing';
import { useReactions } from '@/hooks/useReactions';
import { ReactionSummary } from '@/components/ReactionSummary';
import { ReactionPicker } from '@/components/ReactionPicker';

import { getBackdropUrl, getPosterUrl } from '@/lib/dummy-data';
import { getMovieById } from '@/lib/tmdb';
import type { MovieFormat } from '@/types/database';
import { useQuery } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import ViewShot from 'react-native-view-shot';

const getTrailerUrl = (movieData: any) => {
    const videos = movieData?.videos?.results;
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

function MovieDetailReactionSection({ collectionItemId, userId }: { collectionItemId: string; userId?: string }) {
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

export default function MovieDetailScreen() {
    const { id, itemId: paramItemId, fromStack, ownerId, from } = useLocalSearchParams<{ id: string; itemId?: string; fromStack?: string; ownerId?: string; from?: string }>();
    const router = useRouter();
    const { userId } = useAuth();
    const { thriftMode } = useThriftMode();
    const { playSound } = useSound();
    const { width: windowWidth } = useWindowDimensions();
    const isDesktop = Platform.OS === 'web' && windowWidth >= 768;
    const insets = useSafeAreaInsets();
    const [selectedItemId, setSelectedItemId] = useState<string | null>(paramItemId || null);
    const [ejecting, setEjecting] = useState(false);
    const [showShareModal, setShowShareModal] = useState(false);
    const [localNotes, setLocalNotes] = useState<Record<string, string>>({});
    const [localEditions, setLocalEditions] = useState<Record<string, string>>({});
    const [localCustomTitles, setLocalCustomTitles] = useState<Record<string, string>>({});
    const [localIsMultipack, setLocalIsMultipack] = useState<Record<string, boolean>>({});
    const [localMultipacks, setLocalMultipacks] = useState<Record<string, string>>({});
    const [localBootlegs, setLocalBootlegs] = useState<Record<string, boolean>>({});
    const [localValues, setLocalValues] = useState<Record<string, string>>({});
    const [localForSale, setLocalForSale] = useState<Record<string, boolean>>({});
    const [localForTrade, setLocalForTrade] = useState<Record<string, boolean>>({});
    const [localFranchise, setLocalFranchise] = useState<string | undefined>(undefined);
    const [localFranchiseOrder, setLocalFranchiseOrder] = useState<string | undefined>(undefined);
    const [localSortingTags, setLocalSortingTags] = useState<string | undefined>(undefined);
    const [localCustomGenre, setLocalCustomGenre] = useState<string | undefined>(undefined);
    const [persistedMovie, setPersistedMovie] = useState<any>(null);
    const viewShotRef = useRef<ViewShot>(null);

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
    const [modalCustomTitle, setModalCustomTitle] = useState('');
    const [modalIsMultipack, setModalIsMultipack] = useState(false);
    const [modalMultipackName, setModalMultipackName] = useState('');
    const [activeMultipackModalName, setActiveMultipackModalName] = useState<string | null>(null);
    const [editNoteModalVisible, setEditNoteModalVisible] = useState(false);
    const [editingNoteForFormat, setEditingNoteForFormat] = useState<string | null>(null);
    const [noteDraft, setNoteDraft] = useState('');
    const [isGeneratingValue, setIsGeneratingValue] = useState<Record<string, boolean>>({});

    // Ref to reference ScrollView for scroll reset
    const scrollViewRef = useRef<ScrollView>(null);

    // Curated Stacks State
    const [showNewStackInput, setShowNewStackInput] = useState(false);
    const [newStackName, setNewStackName] = useState('');

    // Bulletin Board State
    const [showPostModal, setShowPostModal] = useState(false);
    const [postContent, setPostContent] = useState('');
    const createPostMutation = useCreatePost(userId);
    
    // Edit Manual State
    const [showEditManualModal, setShowEditManualModal] = useState(false);
    const [editManualOverview, setEditManualOverview] = useState('');
    const [editManualCast, setEditManualCast] = useState('');
    const [showWatchDateModal, setShowWatchDateModal] = useState(false);
    const [customWatchDateText, setCustomWatchDateText] = useState('');
    const updateManualMovie = useUpdateManualMovie(userId);
    const [showCelebration, setShowCelebration] = useState(false);
    const [celebratedItem, setCelebratedItem] = useState<any | null>(null);

    const handleCreatePost = () => {
        if (!postContent.trim()) return;
        createPostMutation.mutate({
            content: postContent,
            collection_item_id: movieItems[0]?.id,
            movie_id: movieId,
            rating: movieItems[0]?.rating || null,
        }, {
            onSuccess: () => {
                setShowPostModal(false);
                setPostContent('');
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            }
        });
    };

    // We use the main collection query and filter. 
    // In a generic app we might want a specific query for just this movie, 
    // but since we load the whole collection on home, this is cached and fast.
    const targetUserId = ownerId && typeof ownerId === 'string' ? ownerId : userId;
    const isReadOnly = !!ownerId && ownerId !== userId;
    
    // Only load the full collection for the logged-in user; for read-only views of another user's item,
    // use a lightweight single-movie query below instead of downloading their entire collection,
    // while still reading the logged-in user's own cached collection to check ownership/wishlist status.
    const { data: myCollection, refetch: refetchMyCollection } = useCollection(userId, !!userId);
    const collection = isReadOnly ? undefined : myCollection;
    const refetch = refetchMyCollection;
    const updateMutation = useUpdateCollectionItem(userId);
    const bulkUpdateCustomLists = useBulkUpdateCustomLists(userId);
    const updateMovieFranchiseMutation = useUpdateMovieFranchise(userId);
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

    const movieId = typeof id === 'string' && /^\d+$/.test(id) ? parseInt(id, 10) : undefined;
    const itemUuid = (typeof id === 'string' && !/^\d+$/.test(id) ? id : null) || (typeof paramItemId === 'string' ? paramItemId : null);

    const collectionMovieItems = collection?.filter((item: any) => 
        (movieId !== undefined && item.movie_id === movieId) || 
        (itemUuid !== null && item.id === itemUuid)
    ) ?? [];

    const { data: ownerScopedItems } = useQuery({
        queryKey: ['collection-owner-movie', targetUserId, movieId, itemUuid],
        queryFn: async () => {
            if (!targetUserId) return [];
            let q = supabase
                .from('collection_items')
                .select('*, movies(*)')
                .eq('user_id', targetUserId);
            if (movieId !== undefined) {
                q = q.eq('movie_id', movieId);
            } else if (itemUuid) {
                q = q.eq('id', itemUuid);
            } else {
                return [];
            }
            const { data } = await q;
            return data || [];
        },
        enabled: isReadOnly && collectionMovieItems.length === 0 && !!(movieId || itemUuid),
        staleTime: STALE_TIMES.COLLECTION,
    });

    const { data: directItem } = useQuery({
        queryKey: ['collection-item-direct', itemUuid],
        queryFn: async () => {
            if (!itemUuid) return null;
            const { data, error } = await supabase
                .from('collection_items')
                .select('*, movies(*)')
                .eq('id', itemUuid)
                .single();
            if (error) return null;
            return data;
        },
        enabled: !!itemUuid && collectionMovieItems.length === 0 && (!ownerScopedItems || ownerScopedItems.length === 0),
        staleTime: 1000 * 60 * 5,
    });

    const movieItems = collectionMovieItems.length > 0
        ? collectionMovieItems
        : (ownerScopedItems && ownerScopedItems.length > 0)
            ? ownerScopedItems
            : (directItem ? [directItem] : []);

    const FORMAT_PRIORITY = ['4K', 'BluRay', 'DVD', 'VHS', 'Digital'];

    // Derive activeItem and activeFormat
    const activeItem = (selectedItemId && movieItems.some((i: any) => i.id === selectedItemId))
        ? movieItems.find((i: any) => i.id === selectedItemId)
        : (movieItems.length > 0
            ? [...movieItems].sort((a, b) => FORMAT_PRIORITY.indexOf(a.format) - FORMAT_PRIORITY.indexOf(b.format))[0]
            : null);

    const activeFormat: string | null = activeItem ? activeItem.format : null;

    const internalMovie = activeItem?.movies || movieItems[0]?.movies;
    const { data: dbMovie, isFetched: dbMovieFetched } = useQuery({
        queryKey: ['movies-db-detail', movieId || internalMovie?.id],
        staleTime: STALE_TIMES.MEDIA_DETAIL,
        queryFn: async () => {
            const targetId = movieId || internalMovie?.id;
            if (!targetId) return null;
            const { data, error } = await supabase
                .from('movies')
                .select('*')
                .eq('id', targetId)
                .maybeSingle();
            if (error) throw error;
            if (data) setCachedMovie(data as any);
            return data;
        },
        enabled: !!(movieId || internalMovie?.id) && !directItem?.movies?.movie_cast,
    });
    const resolvedInternalMovie = dbMovie || internalMovie;
    const commentActiveItem = activeItem || movieItems[0] || (itemUuid ? { id: itemUuid } : null);

    const activeMovie = resolvedInternalMovie || persistedMovie;
    // Only fall back to raw movieId as a TMDB ID if the DB lookup finished and found no internal movie row
    const tmdbIdToUse = activeMovie?.tmdb_id || (dbMovieFetched && !activeMovie && movieId && movieId > 0 ? movieId : null);

    const { data: tmdbMovie, isLoading: tmdbLoading } = useQuery({
        queryKey: ['tmdb', tmdbIdToUse],
        staleTime: STALE_TIMES.MEDIA_DETAIL,
        queryFn: async () => {
            if (!tmdbIdToUse) return null;
            return getMovieById(tmdbIdToUse);
        },
        enabled: !!tmdbIdToUse,
    });

    // Final movie object to use for display
    const movie = resolvedInternalMovie || tmdbMovie || persistedMovie;

    useEffect(() => {
        scrollViewRef.current?.scrollTo({ y: 0, animated: false });
        setLocalFranchise(undefined);
        setLocalFranchiseOrder(undefined);
        setLocalSortingTags(undefined);
        setLocalCustomGenre(undefined);
        if (paramItemId) {
            setSelectedItemId(paramItemId);
        }
    }, [movieId, paramItemId]);

    // Load custom art from only the active collection item for this movie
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
        console.log(`Upload custom ${type} clicked`, Platform.OS);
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
        if (!activeItem?.id) {
            Alert.alert('Error', `No collection item found to attach this ${customArtType} to.`);
            return;
        }
        console.log(`Starting custom ${customArtType} save process...`);

        try {
            // Find existing art to delete later
            const oldUrl = customArtType === 'poster' ? customArtUrl : customBackdropUrl;

            let finalImageToUpload: any;

            if (Platform.OS === 'web') {
                // croppedDataUrl from cropToRatio is already resized and compressed to JPEG
                finalImageToUpload = croppedDataUrl;
            } else {
                console.log('Using native image file uri...');
                finalImageToUpload = croppedDataUrl;
            }

            // Upload to Cloudinary
            console.log('Uploading to Cloudinary...');
            const { url: uploadUrl } = await uploadToCloudinary(finalImageToUpload);
            console.log('Cloudinary upload success:', uploadUrl);

            // Save to Supabase
            console.log('Saving URL to Supabase...');
            const updates: any = {};
            if (customArtType === 'poster') updates.custom_poster_url = uploadUrl;
            else updates.custom_backdrop_url = uploadUrl;

            await updateMutation.mutateAsync({
                itemId: activeItem.id,
                updates
            });

            // Cleanup: Delete old art from Cloudinary if it existed
            if (oldUrl) {
                console.log('Cleaning up old image from Cloudinary:', oldUrl);
                deleteFromCloudinary(oldUrl); // Run in background
            }

            // Update UI
            setCropModalVisible(false);
            if (pendingImageUri && pendingImageUri.startsWith('blob:')) {
                URL.revokeObjectURL(pendingImageUri);
            }
            setPendingImageUri(null);

            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            console.log(`Custom ${customArtType} save complete!`);
        } catch (e: any) {
            console.error(`Failed to save custom ${customArtType}:`, e);
            setCropModalVisible(false);
            const errorMsg = e.message || JSON.stringify(e);
            Alert.alert('Upload Error', `Failed to save custom ${customArtType}. Error: ${errorMsg}`);
        }
    };

    const handleRemoveCustomArt = async (type: 'poster' | 'backdrop' = 'poster') => {
        if (!activeItem?.id) return;

        const confirmRemove = async () => {
            const oldUrl = type === 'poster' ? customArtUrl : customBackdropUrl;

            const updates: any = {};
            if (type === 'poster') updates.custom_poster_url = null;
            else updates.custom_backdrop_url = null;

            await updateMutation.mutateAsync({
                itemId: activeItem.id,
                updates
            });

            if (oldUrl) {
                console.log(`Deleting custom ${type} from Cloudinary:`, oldUrl);
                deleteFromCloudinary(oldUrl);
            }

            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        };


        if (Platform.OS === 'web') {
            if (window.confirm(`Remove custom ${type === 'poster' ? 'cover' : 'background'}? This will restore the default.`)) {
                confirmRemove();
            }
        } else {
            Alert.alert(
                `Remove Custom ${type === 'poster' ? 'Cover' : 'Background'}`,
                'This will restore the default.',
                [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Remove', style: 'destructive', onPress: confirmRemove },
                ]
            );
        }
    };

    const handleToggleStack = async (listName: string) => {
        playSound('click');
        const isInStack = movieItems.some((i: any) => i.custom_lists?.includes(listName));
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        try {
            await bulkUpdateCustomLists.mutateAsync({
                itemIds: movieItems.map((i: any) => i.id),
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
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    };

    const handleGenerateValue = async (itemId: string, format: string, edition?: string | null) => {
        try {
            setIsGeneratingValue(prev => ({ ...prev, [itemId]: true }));
            const apiKey = await AsyncStorage.getItem('firecrawl_api_key');
            
            const itemObj = movieItems.find((i: any) => i.id === itemId);
            const targetTitle = 
                itemObj?.movies?.title ||
                movie?.title || 
                activeMovie?.title || 
                (movie as any)?.name || 
                '';

            if (!targetTitle) {
                Alert.alert("Error", "Could not determine title for price lookup.");
                return;
            }

            // 1. Initial search with edition if provided
            let res = await fetchEbaySoldValue(targetTitle, format, edition, undefined, apiKey || undefined);
            
            // 2. Fallback: Retry without edition if initial search yielded no data
            if ((!res || res?.value == null) && edition) {
                res = await fetchEbaySoldValue(targetTitle, format, null, undefined, apiKey || undefined);
            }

            if (res && res.value != null) {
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
            console.error('handleGenerateValue error:', e);
            Alert.alert("Error", e.message || "Failed to fetch market value.");
        } finally {
            setIsGeneratingValue(prev => ({ ...prev, [itemId]: false }));
        }
    };

    // Calculate rating stats
    const stats = useMemo(() => {
        // ... (implementation hidden for brevity)
        return {};
    }, [movieItems]);

    const resolvedMovieId = movieId || activeItem?.movie_id || movieItems[0]?.movie_id;
    const resolvedMovieTmdbId = activeMovie?.tmdb_id ?? tmdbMovie?.id ?? null;

    const myMovieItems = useMemo(() => {
        if (!userId || !myCollection) return [];
        return myCollection.filter((item: any) => {
            if (item.media_type && item.media_type !== 'movie') return false;
            if (resolvedMovieId && item.movie_id === resolvedMovieId) return true;
            if (resolvedMovieTmdbId && item.movies?.tmdb_id === resolvedMovieTmdbId) return true;
            return false;
        });
    }, [userId, myCollection, resolvedMovieId, resolvedMovieTmdbId]);

    const userOwnsMovie = myMovieItems.some((i: any) => i.status === 'owned');
    const userHasOnWishlist = myMovieItems.some((i: any) => i.status === 'wishlist');

    const isCollectionLoading = !isReadOnly && !collection && movieItems.length === 0;
    const isInitialLoading = !activeMovie && ((!resolvedMovieId && isCollectionLoading) || (resolvedMovieId && !dbMovieFetched && tmdbLoading));

    if (isInitialLoading || (resolvedMovieId && tmdbLoading && !activeMovie)) {
        return (
            <View className="flex-1 bg-neutral-950 items-center justify-center">
                <ActivityIndicator color="#f59e0b" />
            </View>
        );
    }

    if (!resolvedMovieId && collection) {
        return (
            <View className="flex-1 bg-neutral-950 items-center justify-center p-6">
                <Text style={{ color: '#fff', fontFamily: 'SpaceMono', fontSize: 14, textAlign: 'center', marginBottom: 16 }}>Item Not Found</Text>
                <Pressable onPress={() => router.back()} style={{ backgroundColor: '#f59e0b', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 4 }}>
                    <Text style={{ color: '#000', fontFamily: 'SpaceMono', fontSize: 12, fontWeight: 'bold' }}>GO BACK</Text>
                </Pressable>
            </View>
        );
    }

    const displayMovie = { ...tmdbMovie, ...activeMovie }; // DB data should override TMDB data

    const franchiseValue = localFranchise !== undefined ? localFranchise : (movieItems[0]?.franchise || '');
    const franchiseOrderValue = localFranchiseOrder !== undefined ? localFranchiseOrder : (movieItems[0]?.franchise_order?.toString() || '');
    const sortingTagsValue = localSortingTags !== undefined ? localSortingTags : (displayMovie?.sorting_tags || '');
    const customGenreValue = localCustomGenre !== undefined ? localCustomGenre : (displayMovie?.custom_genre || '');


    // Resolve movie cast & director
    const resolvedCast = displayMovie?.movie_cast || (tmdbMovie?.credits?.cast ? [
        ...(tmdbMovie.credits.crew?.filter((c: any) => c.job === 'Director').map((c: any) => ({
            id: c.id,
            name: c.name,
            character: 'Director',
            profile_path: c.profile_path
        })) || []),
        ...tmdbMovie.credits.cast.slice(0, 25).map((c: any) => ({
            id: c.id,
            name: c.name,
            character: c.character,
            profile_path: c.profile_path
        }))
    ] : []);

    // Use displayMovie for standard fields
    const backdropUrl = getBackdropUrl(displayMovie.backdrop_path);
    const posterUrl = getPosterUrl(displayMovie.poster_path);

    const ownedFormats: string[] = movieItems.filter((i: any) => i.status === 'owned').map((i: any) => i.format);
    const isGrail = activeItem?.is_grail || false;
    const isWishlist = movieItems.every((i: any) => i.status === 'wishlist');

    const isBootleg = (activeItem && localBootlegs[activeItem.id] !== undefined)
        ? localBootlegs[activeItem.id]
        : (activeItem?.is_bootleg || false);

    // Logic to toggle format
    const toggleFormat = async (format: MovieFormat) => {
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        const existingItems = movieItems.filter((i: any) => i.format === format);

        try {
            if (existingItems.length > 0) {
                // Remove format in a single batched delete
                await deleteMutation.mutateAsync(existingItems.map((i: any) => i.id));
            } else {
                // Add format
                const result = await addMutation.mutateAsync({
                    tmdbItem: {
                        id: activeMovie.tmdb_id,
                        title: activeMovie.title,
                        release_date: activeMovie.release_date ?? '',
                        poster_path: activeMovie.poster_path,
                        backdrop_path: activeMovie.backdrop_path,
                        overview: (activeMovie as any).overview ?? '',
                    } as any,
                    formats: [format],
                    status: 'owned',
                });
                if (result?.insertedIds && result.insertedIds.length > 0) {
                    setSelectedItemId(result.insertedIds[0]);
                }
            }
        } catch (e) {
            Alert.alert('Error', 'Could not update format');
        }
    };

    const existingMultipacks = useMemo(() => getExistingMultipacks(myCollection), [myCollection]);

    // Play sound when toggling format
    const handleFormatPress = async (fmt: MovieFormat) => {
        // Show edition modal for adding format
        setPendingFormat(fmt);
        setEditionInput('');
        setModalCustomTitle('');
        setModalIsMultipack(false);
        setModalMultipackName('');
        setModalStatus(thriftMode ? 'wishlist' : 'owned');
        setShowEditionModal(true);
        playSound('click');
    };

    const openAddModal = (targetStatus: 'owned' | 'wishlist') => {
        const defaultFormat = (activeItem?.format as MovieFormat) || 'DVD';
        setPendingFormat(defaultFormat);
        setEditionInput('');
        setModalCustomTitle('');
        setModalIsMultipack(false);
        setModalMultipackName('');
        setModalStatus(targetStatus);
        setShowEditionModal(true);
        playSound('click');
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    };

    const handleConfirmAddFormat = async () => {
        const targetMovie = displayMovie || activeMovie;
        if (!pendingFormat || !targetMovie) return;

        const isDuplicate = myMovieItems.some((item: any) => item.format === pendingFormat);

        // Validate: Edition or Custom Title required if duplicate
        if (isDuplicate && !editionInput.trim() && !modalCustomTitle.trim() && !(modalIsMultipack && modalMultipackName.trim())) {
            Alert.alert('Edition or Custom Title Required', 'Please enter an edition name, custom title, or multi-pack name for this duplicate format.');
            return;
        }

        const tmdbId = targetMovie.tmdb_id ?? tmdbMovie?.id ?? null;

        try {
            // Add the format with edition, custom title, and multipack
            const result = await addMutation.mutateAsync({
                tmdbItem: {
                    id: tmdbId,
                    title: targetMovie.title,
                    release_date: targetMovie.release_date ?? '',
                    poster_path: targetMovie.poster_path,
                    backdrop_path: targetMovie.backdrop_path,
                    overview: (targetMovie as any).overview ?? '',
                    media_type: 'movie',
                } as any,
                formats: [pendingFormat as MovieFormat],
                status: modalStatus,
                edition: editionInput.trim() || null,
                customTitle: modalCustomTitle.trim() || null,
                multipack: modalIsMultipack && modalMultipackName.trim() ? modalMultipackName.trim() : null,
                existingInternalId: !tmdbId ? (targetMovie.id ?? resolvedMovieId ?? null) : null,
            });

            // Play sound
            if (pendingFormat === 'VHS') {
                playSound('insert');
            } else {
                playSound('click');
            }

            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

            // Switch active format to the one just added when viewing own collection
            if (!isReadOnly && result?.insertedIds && result.insertedIds.length > 0) {
                setSelectedItemId(result.insertedIds[0]);
            }

            // Close modal and reset
            setShowEditionModal(false);
            setEditingNoteForFormat(null);
            setPendingFormat(null);
            setEditionInput('');
            setModalCustomTitle('');
            setModalIsMultipack(false);
            setModalMultipackName('');
        } catch (e: any) {
            const msg = e?.message || String(e);
            if (msg.startsWith('WISHLIST_CONFLICT:::')) {
                const [, conflictId, formatName] = msg.split(':::');
                const title = targetMovie.title;
                if (Platform.OS === 'web') {
                  if (window.confirm(`${title} (${formatName}) is on your wishlist. Do you want to mark it as acquired?`)) {
                    const conflictItem = myMovieItems.find((i: any) => i.id === conflictId);
                    if (conflictItem) {
                      setCelebratedItem({ ...conflictItem, movies: targetMovie });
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
                      const conflictItem = myMovieItems.find((i: any) => i.id === conflictId);
                      if (conflictItem) {
                        setCelebratedItem({ ...conflictItem, movies: targetMovie });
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

    // Alias for compatibility with JSX
    const handleFormatToggle = handleFormatPress;

    const handleFormatLongPress = async (fmt: MovieFormat) => {
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        const targetItem = movieItems.find((i: any) => i.format === fmt);
        if (targetItem) {
            setSelectedItemId(targetItem.id);
        }
    };

    const toggleGrail = async () => {
        if (!activeItem) return;
        try {
            const newGrail = !isGrail;
            await updateMutation.mutateAsync({ itemId: activeItem.id, updates: { is_grail: newGrail } });
        } catch (e) {
            Alert.alert('Error', 'Could not update Grail status');
        }
    };
    
    const handleConfirmDelete = async () => {
        try {
            setShowDeleteModal(false);
            setEjecting(true);
            playSound('eject');
            await new Promise(resolve => setTimeout(resolve, 2000));

            if (movieItems.length > 0) {
                await deleteMutation.mutateAsync(movieItems.map((item: any) => item.id));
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
            console.error('Error deleting movie:', e);
            Alert.alert('Error', 'Could not delete movie');
        }
    };

    const deleteMovie = () => {
        setShowDeleteModal(true);
    };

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
                                if (activeFormat && ['DVD', 'BluRay', '4K'].includes(activeFormat)) return <GlossyCard posterUrl={finalPosterUrl} format={activeFormat as MovieFormat} isCustom={isCustom} style={{ width: '100%' }} />;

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
                            {movieItems.length > 0 && !isReadOnly && (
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
                                {getItemCustomTitle(activeItem) || displayMovie.title} {displayMovie.release_date ? `(${displayMovie.release_date.slice(0, 4)})` : ''}
                            </Text>
                            {getItemCustomTitle(activeItem) && displayMovie.title && getItemCustomTitle(activeItem)?.toLowerCase() !== displayMovie.title.toLowerCase() && (
                                <Text className="text-neutral-400 font-mono text-[10px] mb-0.5">
                                    Original Title: {displayMovie.title}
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
                            {movieItems[0]?.franchise ? (
                                <View className="bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 rounded-md self-start flex-row items-center mt-1 mb-0.5">
                                    <Ionicons name="film-outline" size={10} color="#f59e0b" style={{ marginRight: 4 }} />
                                    <Text className="text-amber-500 font-mono text-[9px] font-bold uppercase">
                                        {movieItems[0].franchise} {movieItems[0].franchise_order !== null && movieItems[0].franchise_order !== undefined ? `#${movieItems[0].franchise_order}` : ''}
                                    </Text>
                                </View>
                            ) : null}
                            {displayMovie.genres && Array.isArray(displayMovie.genres) && displayMovie.genres.length > 0 && (
                                <Text className="text-neutral-500 font-mono text-[10px] mt-1 uppercase tracking-wider">
                                    {displayMovie.genres.map((g: any) => g?.name).filter(Boolean).join('  •  ')}
                                </Text>
                            )}
                            <View className="flex-row items-center gap-2 mt-2.5 flex-wrap">
                                {displayMovie.tmdb_id && (
                                    <Pressable
                                        onPress={() => Linking.openURL(`https://letterboxd.com/tmdb/${displayMovie.tmdb_id}`)}
                                        className="flex-row items-center bg-neutral-900/80 border border-neutral-800/80 px-2.5 py-1 rounded-full active:bg-neutral-800"
                                    >
                                        <Ionicons name="link-outline" size={10} color="#f59e0b" />
                                        <Text className="text-amber-500 font-mono text-[8px] ml-1.5 uppercase font-bold tracking-wider">
                                            LETTERBOXD
                                        </Text>
                                    </Pressable>
                                )}
                                {(() => {
                                    const trailerUrl = getTrailerUrl(tmdbMovie || displayMovie);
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
                        {!isReadOnly && movieItems.length > 0 && (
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
                                                movies: activeMovie,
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
                                    onPress={deleteMovie}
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
                                
                                {/* EDIT MANUAL RECORD */}
                                {activeMovie && activeMovie.tmdb_id === null && !isReadOnly && (
                                    <Pressable 
                                        onPress={() => {
                                            setEditManualOverview(activeMovie.overview || '');
                                            setEditManualCast((activeMovie.movie_cast || []).map((c: any) => c.name).join(', '));
                                            setShowEditManualModal(true);
                                        }}
                                        className="bg-purple-600/10 px-4 rounded-lg border border-purple-600/40 items-center justify-center flex-1"
                                    >
                                        <Text className="text-purple-500 font-mono text-[10px] font-bold tracking-widest text-center">EDIT REC</Text>
                                    </Pressable>
                                )}
                            </>
                        )}

                        {/* Add to Collection / Add to Wishlist when viewing a movie or another user's item we don't own */}
                        {userId && ((!isReadOnly && movieItems.length === 0) || (isReadOnly && !userOwnsMovie)) && (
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

                                {userHasOnWishlist ? (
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

                        {userId && isReadOnly && userOwnsMovie && (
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
                            movieId={activeMovie.id}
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
                            {tmdbMovie?.overview || (displayMovie as any)?.overview || "No overview available."}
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
                            {(localFranchise !== (movieItems[0]?.franchise || '') || 
                              localFranchiseOrder !== (movieItems[0]?.franchise_order?.toString() || '') ||
                              localSortingTags !== (displayMovie?.sorting_tags || '') ||
                              localCustomGenre !== (displayMovie?.custom_genre || '')) && (
                                <Pressable
                                    disabled={updateMovieFranchiseMutation.isPending}
                                    onPress={async () => {
                                        try {
                                            if (displayMovie?.id) {
                                                const franchiseOrderToSave = franchiseOrderValue.trim() === '' ? null : parseFloat(franchiseOrderValue);
                                                await updateMovieFranchiseMutation.mutateAsync({
                                                    movieId: activeMovie?.id || displayMovie.id,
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
                                    {updateMovieFranchiseMutation.isPending ? (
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
                        movieItems.length > 0 && !isReadOnly && (
                            <View className="mt-6">
                                <Text className="text-white font-bold mb-2">Release Details & Format Notes</Text>
                                {movieItems.map((item: any) => {
                                    const currentCustomTitle = localCustomTitles[item.id] !== undefined ? localCustomTitles[item.id] : (getItemCustomTitle(item) || '');
                                    const savedMultipack = getItemMultipack(item);
                                    const isPackChecked = localIsMultipack[item.id] !== undefined ? localIsMultipack[item.id] : !!savedMultipack;
                                    const currentMultipackName = localMultipacks[item.id] !== undefined ? localMultipacks[item.id] : (savedMultipack || '');
                                    const currentEdition = localEditions[item.id] !== undefined ? localEditions[item.id] : (item.edition || '');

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
                                                <Text className="text-white font-mono text-xs font-bold">{item.format === 'BluRay' ? 'Blu-ray' : item.format}</Text>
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
                                            <Text className="text-neutral-500 font-mono text-[9px] ml-auto uppercase font-bold">
                                                Added: {new Date(item.created_at).toLocaleDateString()} {new Date(item.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                            </Text>
                                        </View>

                                        <Text className="text-neutral-500 font-mono text-[10px] font-bold uppercase mb-1">
                                            Custom Display Title (Overrides TMDB Title for this copy)
                                        </Text>
                                        <TextInput
                                            className="bg-neutral-900 text-white p-3 rounded-lg border border-neutral-800 font-mono text-sm mb-2"
                                            placeholder={`Custom Title (e.g. Dead Alive, ${displayMovie.title || 'Alternate Title'})`}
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
                                             placeholder="Edition (Theatrical, Unrated, Director's Cut, etc.)"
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
                                                        placeholder="Multi-pack Name (e.g. 4 Movie Midnight Marathon Pack: Aliens)"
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
                                            placeholder={`Add notes for your ${item.format === 'BluRay' ? 'Blu-ray' : item.format} copy...`}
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
                                                                const targetTitle = item.movies?.title || movie?.title || activeMovie?.title || '';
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
                                            disabled={updateMutation.isPending || updateMovieFranchiseMutation.isPending}
                                            onPress={async () => {
                                                try {
                                                    for (const copy of movieItems) {
                                                        const copyNote = localNotes[copy.id] !== undefined ? localNotes[copy.id] : (copy.notes || '');
                                                        const copyEdition = localEditions[copy.id] !== undefined ? localEditions[copy.id] : (copy.edition || '');
                                                        const copyCustomTitle = (localCustomTitles[copy.id] !== undefined ? localCustomTitles[copy.id] : (getItemCustomTitle(copy) || '')).trim();
                                                        const copySavedMultipack = getItemMultipack(copy);
                                                        const copyPackChecked = localIsMultipack[copy.id] !== undefined ? localIsMultipack[copy.id] : !!copySavedMultipack;
                                                        const copyMultipack = copyPackChecked
                                                            ? (localMultipacks[copy.id] !== undefined ? localMultipacks[copy.id] : (copySavedMultipack || '')).trim()
                                                            : '';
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
                                                            localBootlegs[copy.id] !== undefined ||
                                                            localValues[copy.id] !== undefined;

                                                        if (isTargetCopy || hasUnsavedChanges) {
                                                            await updateMutation.mutateAsync({
                                                                itemId: copy.id,
                                                                updates: {
                                                                    notes: copyNote,
                                                                    edition: copyEdition || null,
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
                                                {updateMutation.isPending ? 'SAVING...' : `SAVE ${item.format === 'BluRay' ? 'Blu-ray' : item.format}`}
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
                                        const isInStack = movieItems.some((i: any) => i.custom_lists?.includes(listName));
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
                        movieItems.length > 0 && (
                            <View className="mt-8">
                                <Text className="text-white font-bold mb-3">
                                    {movieItems.every((i: any) => i.status === 'wishlist')
                                        ? 'Wishlist Formats'
                                        : movieItems.every((i: any) => i.status === 'owned')
                                            ? 'Owned Formats'
                                            : 'Formats in Library'}
                                </Text>
                                <View className="gap-2">
                                    {movieItems.map((item: any) => {
                                        const isLoaded = activeItem?.id === item.id;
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
                                                                <Text className="text-white font-mono text-xs font-bold">{item.format === 'BluRay' ? 'Blu-ray' : item.format}</Text>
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
                                                            if (movieItems.length <= 1) {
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
                            <Text className="text-white font-bold mb-3">Add Format</Text>
                        <View className="flex-row flex-wrap gap-2">
                            {FORMATS.map(fmt => {
                                const isOwned = ownedFormats.includes(fmt);
                                const baseColor = FORMAT_COLORS[fmt] || 'bg-neutral-800';

                                return (
                                    <Pressable
                                        key={fmt}
                                        onPress={() => handleFormatPress(fmt)}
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
                        <MovieDetailReactionSection collectionItemId={commentActiveItem.id} userId={userId} />
                        <CommentSection collectionItemId={commentActiveItem.id} />
                    </View>
                )}

                {/* FORCE REMOVE (For Orphans/Bugs) */}
                {!isReadOnly && movieItems.length > 0 && (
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
                                                    for (const item of movieItems) {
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
                        <ShareableCard media={displayMovie} items={movieItems} />
                    </ViewShot>

                    <View className="flex-row gap-4 mt-8">
                        <Pressable
                            onPress={() => setShowShareModal(false)}
                            className="bg-neutral-800 px-6 py-3 rounded-full border border-neutral-700"
                        >
                            <Text className="text-white font-mono">Close</Text>
                        </Pressable>
                        <Pressable
                            onPress={() => Share.share({ message: `Check out ${displayMovie.title} on Tracking!\n\nhttps://mediatracking.app/movie/${id}${ownerId ? `?ownerId=${ownerId}` : ''}` })}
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
                            {myMovieItems.some((i: any) => i.format === pendingFormat)
                                ? '⚠️ Edition required (duplicate format)'
                                : 'Choose format and optional edition details'}
                        </Text>

                        {/* Format Selection inside Modal */}
                        <View className="flex-row flex-wrap gap-2 mb-4">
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
                        <View className="flex-row gap-2 mb-4">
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

                        <TextInput
                            nativeID="modal-custom-title-input"
                            className="bg-neutral-800 text-white p-3 rounded-lg border border-neutral-700 font-mono text-sm mb-2"
                            placeholder="Custom Display Title (optional, e.g., Dead Alive)"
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
                            placeholder="Edition (e.g., Theatrical, Unrated)"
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
                                        placeholder="Multi-pack Name (e.g. 4 Movie Midnight Marathon Pack)"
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
            <Modal visible={showEditManualModal} animationType="slide" transparent>
                <View className="flex-1 bg-black/90 justify-center items-center px-4">
                    <View className="bg-neutral-900 w-full max-w-sm rounded-xl border border-neutral-800 p-6">
                        <Text className="text-white font-mono text-lg font-bold mb-4 uppercase text-center">Edit Manual Record</Text>
                        
                        <Text className="text-neutral-400 font-mono text-[10px] mb-2 uppercase tracking-widest">Overview</Text>
                        <TextInput
                            className="bg-black text-white p-3 rounded-lg font-mono text-sm border border-neutral-800 mb-4 h-24"
                            multiline
                            textAlignVertical="top"
                            value={editManualOverview}
                            onChangeText={setEditManualOverview}
                            placeholder="Enter movie overview..."
                            placeholderTextColor="#525252"
                        />
                        
                        <Text className="text-neutral-400 font-mono text-[10px] mb-2 uppercase tracking-widest">Cast (Comma Separated)</Text>
                        <TextInput
                            className="bg-black text-white p-3 rounded-lg font-mono text-sm border border-neutral-800 mb-6"
                            value={editManualCast}
                            onChangeText={setEditManualCast}
                            placeholder="e.g. John Doe, Jane Smith"
                            placeholderTextColor="#525252"
                        />
                        
                        <View className="flex-row gap-3">
                            <Pressable 
                                onPress={() => setShowEditManualModal(false)}
                                className="flex-1 bg-neutral-800 p-4 rounded-lg items-center"
                            >
                                <Text className="text-white font-mono text-xs font-bold uppercase">Cancel</Text>
                            </Pressable>
                            <Pressable 
                                onPress={() => {
                                    if (!activeMovie.id) return;
                                    updateManualMovie.mutate({
                                        movieId: activeMovie.id,
                                        overview: editManualOverview,
                                        castStr: editManualCast
                                    }, {
                                        onSuccess: () => {
                                            setShowEditManualModal(false);
                                            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                                        }
                                    });
                                }}
                                disabled={updateManualMovie.isPending}
                                className={`flex-1 p-4 rounded-lg items-center ${updateManualMovie.isPending ? 'bg-amber-600/50' : 'bg-amber-600'}`}
                            >
                                <Text className="text-black font-mono text-xs font-bold uppercase">
                                    {updateManualMovie.isPending ? 'Saving...' : 'Save'}
                                </Text>
                            </Pressable>
                        </View>
                    </View>
                </View>
            </Modal>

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
                        const showId = selected.show_id || selected.shows?.id;
                        if (showId) router.push({ pathname: '/show/[id]', params: { id: showId, season: selected.season_number ?? 1, itemId: selected.id } } as any);
                    } else {
                        const mId = selected.movie_id || selected.movies?.id;
                        if (mId) router.push({ pathname: '/movie/[id]', params: { id: mId, itemId: selected.id } } as any);
                    }
                }}
            />
        </View >
    );
}
