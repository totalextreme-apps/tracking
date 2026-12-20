import { ConfirmModal } from '@/components/ConfirmModal';
import { fetchEbaySoldValue } from '@/lib/pricing';
import { TagManagerModal } from '@/components/TagManagerModal';
import { GlobalStatsSection } from '@/components/GlobalStatsSection';
import { MemberCard } from '@/components/MemberCard';
import { StatsSection } from '@/components/StatsSection';
import { useAuth } from '@/context/AuthContext';
import { useSettings } from '@/context/SettingsContext';
import { useSound } from '@/context/SoundContext';
import { useCollection, useRefreshLibrary, useUpdateCollectionItem } from '@/hooks/useCollection';
import { useProfile } from '@/hooks/useProfile';
import { useNotifications } from '@/hooks/useSocial';
import { exportCollection } from '@/lib/export-utils';
import { printInventoryReceipt } from '@/lib/receipt-utils';
import { supabase } from '@/lib/supabase';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import { Ionicons } from '@expo/vector-icons';
import { createAudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { Image as ExpoImage } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useState, useMemo, useRef, useEffect } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, Switch, Text, TextInput, View, Linking, useWindowDimensions } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PreferenceQuizModal } from '@/components/PreferenceQuizModal';
import { TipsAndTricksModal } from '@/components/TipsAndTricksModal';
import { useQueryClient } from '@tanstack/react-query';
import { updateCollectionCacheItems } from '@/lib/query-client';

const logoSource = Platform.OS === 'web'
  ? { uri: '/logo_tracking.png' }
  : require('@/assets/images/logo_tracking.png');

export default function SettingsScreen() {
  const { width: windowWidth } = useWindowDimensions();
  const isDesktop = Platform.OS === 'web' && windowWidth >= 768;
  const { playSound } = useSound();
  const { userId, session } = useAuth();
  const { data: collection, isLoading: isCollectionLoading } = useCollection(userId);
  const refreshLibrary = useRefreshLibrary(userId);
  const { data: profile, isLoading: isProfileLoading, updateProfile, uploadAvatar, isUpdating } = useProfile(userId ?? null);
  const queryClient = useQueryClient();
  const { data: notifications } = useNotifications(userId ?? undefined);
  const unreadCount = notifications?.filter((n: any) => !n.is_read).length || 0;

  const [isExporting, setIsExporting] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [autoValuingActive, setAutoValuingActive] = useState(false);
  const [autoValuingProgress, setAutoValuingProgress] = useState(0);
  const [autoValuingTotal, setAutoValuingTotal] = useState(0);
  const [autoValuingSuccess, setAutoValuingSuccess] = useState(0);
  const [autoValuingFail, setAutoValuingFail] = useState(0);
  const [firecrawlApiKey, setFirecrawlApiKey] = useState('');
  const [showScraperSettings, setShowScraperSettings] = useState(false);
  const cancelAutoValuingRef = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem('firecrawl_api_key').then(val => {
      if (val) setFirecrawlApiKey(val);
    });
  }, []);

  const saveFirecrawlApiKey = async (key: string) => {
    setFirecrawlApiKey(key);
    await AsyncStorage.setItem('firecrawl_api_key', key);
  };

  const updateItemMutation = useUpdateCollectionItem(userId);

  const handleAutoValuation = async (limit: number | null = null) => {
    if (!collection) return;
    playSound('click');

    const unvaluedItems = collection.filter(
      (item: any) =>
        item.status === 'owned' &&
        (item.value_estimate === null || item.value_estimate === undefined || item.value_estimate === 5.39)
    );

    if (unvaluedItems.length === 0) {
      Alert.alert('Finished', 'All items in your collection are already accurately valued!');
      return;
    }

    const itemsToProcess = limit ? unvaluedItems.slice(0, limit) : unvaluedItems;

    setAutoValuingActive(true);
    setAutoValuingProgress(0);
    setAutoValuingTotal(itemsToProcess.length);
    setAutoValuingSuccess(0);
    setAutoValuingFail(0);
    cancelAutoValuingRef.current = false;

    const CONCURRENCY = 1; // Must be 1 to avoid eBay bot protection blocks
    let nextIndex = 0;
    let successCount = 0;
    let failCount = 0;
    // Track updated values locally so we can patch the cached collection in place instead of re-downloading it
    const valuedUpdates = new Map<string, number>();

    const worker = async () => {
      while (nextIndex < itemsToProcess.length && !cancelAutoValuingRef.current) {
        const currentIndex = nextIndex++;
        if (currentIndex >= itemsToProcess.length) break;

        const item = itemsToProcess[currentIndex];
        const media = item.movies || item.shows;
        if (media) {
          const title = item.media_type === 'movie' ? media.title : media.name;
          try {
            const data = await fetchEbaySoldValue(title, item.format, item.edition, undefined, firecrawlApiKey);
            if (data && data.value !== null && data.value !== undefined) {
              // Update Supabase directly to avoid mass query cache invalidation on every item
              await supabase
                .from('collection_items')
                .update({ value_estimate: data.value })
                .eq('id', item.id)
                .eq('user_id', userId);
              valuedUpdates.set(item.id, data.value);
              successCount++;
              setAutoValuingSuccess(successCount);
            } else {
              failCount++;
              setAutoValuingFail(failCount);
            }
          } catch (err) {
            console.error(`Auto-valuing failed for ${title}:`, err);
            failCount++;
            setAutoValuingFail(failCount);
          }
        } else {
          failCount++;
          setAutoValuingFail(failCount);
        }

        setAutoValuingProgress(prev => Math.min(itemsToProcess.length, prev + 1));
        // Add a delay between scrapes to prevent rate limits
        await new Promise(r => setTimeout(r, 1500));
      }
    };

    const numWorkers = Math.min(CONCURRENCY, itemsToProcess.length);
    const workerPromises = [];
    for (let w = 0; w < numWorkers; w++) {
      workerPromises.push(worker());
    }

    await Promise.all(workerPromises);

    // Patch the cached collection in place ONCE at the end (no full collection re-download)
    if (userId && valuedUpdates.size > 0) {
      updateCollectionCacheItems(userId, (old) =>
        old.map((ci: any) => (valuedUpdates.has(ci.id) ? { ...ci, value_estimate: valuedUpdates.get(ci.id) } : ci))
      );
      queryClient.invalidateQueries({ queryKey: ['collection-stats', userId] });
    }
    setAutoValuingActive(false);
    playSound('click');

    // Show summary Alert
    Alert.alert(
      'Finished',
      `Auto-valuation complete!\n\n• Successfully Valued: ${successCount} items\n• Failed/Skipped: ${failCount} items`
    );
  };

  const handleResetFiveThirtyNine = async () => {
    if (!userId || !collection) return;
    playSound('click');
    const itemsToReset = collection.filter((item: any) => item.value_estimate === 5.39);
    if (itemsToReset.length === 0) {
      Alert.alert('No $5.39 Items', 'No items in your collection currently have an errant $5.39 value.');
      return;
    }

    Alert.alert(
      'Reset $5.39 Values',
      `Found ${itemsToReset.length} items with the errant $5.39 price tag. Would you like to reset them to unvalued so they can be re-calculated?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: `Reset ${itemsToReset.length} Items`,
          style: 'destructive',
          onPress: async () => {
            try {
              const ids = itemsToReset.map((i: any) => i.id);
              const { error } = await supabase
                .from('collection_items')
                .update({ value_estimate: null })
                .in('id', ids)
                .eq('user_id', userId);

              if (error) throw error;
              const resetIds = new Set(ids);
              updateCollectionCacheItems(userId, (old) =>
                old.map((ci: any) => (resetIds.has(ci.id) ? { ...ci, value_estimate: null } : ci))
              );
              queryClient.invalidateQueries({ queryKey: ['collection-stats', userId] });
              playSound('peel');
              Alert.alert('Success', `Reset ${ids.length} items! You can now run Auto-Valuation to calculate their true market values.`);
            } catch (err) {
              console.error('Reset failed:', err);
              Alert.alert('Error', 'Failed to reset $5.39 items.');
            }
          }
        }
      ]
    );
  };

  const handleCancelAutoValuation = () => {
    cancelAutoValuingRef.current = true;
    setAutoValuingActive(false);
    playSound('click');
  };
  const [editUsername, setEditUsername] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editLetterboxdUsername, setEditLetterboxdUsername] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);

  // Account Upgrade State
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLinking, setIsLinking] = useState(false);
  const { soundEnabled, setSoundEnabled, staticEnabled, setStaticEnabled, genreStickersEnabled, setGenreStickersEnabled, resetOnboarding } = useSettings();
  const [showQuiz, setShowQuiz] = useState(false);
  const [showTagManager, setShowTagManager] = useState(false);
  const [showTipsModal, setShowTipsModal] = useState(false);

  const router = useRouter();

  // Stats Logic
  const totalMovies = collection?.length || 0;
  const totalGrails = collection?.filter((i: any) => i.is_grail).length || 0;
  // Unique formats count?
  const uniqueFormats = new Set(collection?.map((i: any) => i.format)).size || 0;

  // Valuation Stats Logic
  const FORMAT_COLOR_DOTS: Record<string, string> = {
    '4K': 'bg-yellow-500',
    'BluRay': 'bg-blue-500',
    'Blu-ray': 'bg-blue-500',
    'DVD': 'bg-purple-500',
    'VHS': 'bg-red-500',
    'Digital': 'bg-green-500',
  };

  const valuationStats = useMemo(() => {
    let totalVal = 0;
    let valuedCount = 0;
    const formatStats: Record<string, { sum: number; valued: number; total: number }> = {
      '4K': { sum: 0, valued: 0, total: 0 },
      'BluRay': { sum: 0, valued: 0, total: 0 },
      'DVD': { sum: 0, valued: 0, total: 0 },
      'VHS': { sum: 0, valued: 0, total: 0 },
      'Digital': { sum: 0, valued: 0, total: 0 },
    };

    if (collection) {
      collection.forEach((item: any) => {
        if (item.status !== 'owned') return;

        let fmt = item.format || 'DVD';
        if (fmt === 'Blu-ray') fmt = 'BluRay';

        if (!formatStats[fmt]) {
          formatStats[fmt] = { sum: 0, valued: 0, total: 0 };
        }

        formatStats[fmt].total += 1;

        if (item.value_estimate !== null && item.value_estimate !== undefined) {
          const val = Number(item.value_estimate);
          totalVal += val;
          valuedCount += 1;
          formatStats[fmt].sum += val;
          formatStats[fmt].valued += 1;
        }
      });
    }

    const totalOwned = collection?.filter((item: any) => item.status === 'owned').length || 0;

    return {
      total: totalVal,
      valuedCount,
      totalOwned,
      formatStats
    };
  }, [collection]);

  const handleExport = async () => {
    let itemsToExport = collection || [];
    if (itemsToExport.length === 0) {
      Alert.alert('No items', 'Add items to your collection before exporting.');
      return;
    }
    setIsExporting(true);
    try {
      await exportCollection(itemsToExport);
    } catch (e) {
      Alert.alert('Export Failed', (e as Error).message);
    } finally {
      setIsExporting(false);
    }
  };

  const handleLinkAccount = async () => {
    if (!email || !password) {
      Alert.alert('Error', 'Please enter both email and password.');
      return;
    }
    setIsLinking(true);
    try {
      const { error } = await supabase.auth.updateUser({ email, password });
      if (error) throw error;
      Alert.alert('Success', 'Please check your email to confirm the link.');
      setEmail('');
      setPassword('');
    } catch (e) {
      Alert.alert('Link Failed', (e as Error).message);
    } finally {
      setIsLinking(false);
    }
  };

  const handleSignOut = async () => {
    setShowSignOutConfirm(true);
  };

  const performSignOut = async () => {
    setShowSignOutConfirm(false);
    const { clearAllUserCaches } = await import('@/lib/query-client');
    await clearAllUserCaches();
    await supabase.auth.signOut();
    router.replace('/auth');
  };

  const pickImage = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.5,
        base64: true,
      });

      if (!result.canceled) {
        await uploadAvatar(result.assets[0].uri, result.assets[0].base64);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch (e) {
      Alert.alert('Upload Failed', (e as Error).message);
    }
  };

  const startEditing = () => {
    setEditError(null);
    setEditUsername(profile?.username || '');
    setEditBio(profile?.bio || '');
    setEditLetterboxdUsername(profile?.letterboxd_username || '');
    setIsEditing(true);
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
  };

  const cancelEditing = () => {
    setEditError(null);
    setIsEditing(false);
  };

  const saveProfile = async () => {
    setEditError(null);
    const trimmedUsername = editUsername.trim();
    const trimmedBio = editBio.trim();
    const trimmedLetterboxd = editLetterboxdUsername.trim().replace(/^@/, '');

    if (!trimmedUsername) {
      setEditError('Please enter a username.');
      return;
    }

    try {
      await updateProfile({
        username: trimmedUsername,
        bio: trimmedBio,
        letterboxd_username: trimmedLetterboxd || null,
      } as any);
      setIsEditing(false);
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch (e: any) {
      const message =
        e?.code === '23505'
          ? 'That username is already taken. Please try another.'
          : e?.message || 'Failed to update profile.';
      setEditError(message);
      if (Platform.OS !== 'web') {
        Alert.alert('Update Failed', message);
      }
    }
  };

  const renderEditProfileForm = (extraClassName = '') => (
    <View className={`bg-neutral-900 p-5 rounded-xl border border-amber-500/40 w-full ${extraClassName}`}>
      <Text className="text-amber-500 font-mono text-xs font-bold tracking-widest uppercase mb-4">
        EDIT PROFILE
      </Text>

      <View className="gap-4">
        <View>
          <Text className="text-neutral-400 font-mono text-[10px] font-bold uppercase tracking-wider mb-1.5">
            Username
          </Text>
          <TextInput
            nativeID="edit-username-input"
            value={editUsername}
            onChangeText={(text) => {
              setEditUsername(text);
              if (editError) setEditError(null);
            }}
            className="bg-neutral-950 text-white p-3 rounded-lg text-sm font-mono border border-neutral-800"
            placeholder="Enter username"
            placeholderTextColor="#525252"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={32}
          />
        </View>

        <View>
          <Text className="text-neutral-400 font-mono text-[10px] font-bold uppercase tracking-wider mb-1.5">
            Bio
          </Text>
          <TextInput
            nativeID="edit-bio-input"
            value={editBio}
            onChangeText={setEditBio}
            className="bg-neutral-950 text-white p-3 rounded-lg text-sm font-mono border border-neutral-800"
            placeholder="Tell other collectors about your shelf..."
            placeholderTextColor="#525252"
            multiline
            numberOfLines={3}
            textAlignVertical="top"
            style={{ minHeight: 80 }}
            maxLength={240}
          />
        </View>

        <View>
          <Text className="text-neutral-400 font-mono text-[10px] font-bold uppercase tracking-wider mb-1.5">
            Letterboxd Username (Optional)
          </Text>
          <TextInput
            nativeID="edit-letterboxd-input"
            value={editLetterboxdUsername}
            onChangeText={setEditLetterboxdUsername}
            className="bg-neutral-950 text-white p-3 rounded-lg text-sm font-mono border border-neutral-800"
            placeholder="username (without @)"
            placeholderTextColor="#525252"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={64}
          />
        </View>

        {editError && (
          <View className="bg-red-950/50 border border-red-800/60 p-3 rounded-lg">
            <Text className="text-red-400 font-mono text-xs">{editError}</Text>
          </View>
        )}

        <View className="flex-row gap-3 mt-1">
          <Pressable
            onPress={cancelEditing}
            disabled={isUpdating}
            className="flex-1 bg-neutral-800 border border-neutral-700 py-3 rounded-lg items-center active:bg-neutral-700"
          >
            <Text className="text-neutral-300 font-mono font-bold text-xs uppercase tracking-wider">
              Cancel
            </Text>
          </Pressable>
          <Pressable
            onPress={saveProfile}
            disabled={isUpdating}
            className="flex-1 bg-amber-500 py-3 rounded-lg items-center active:bg-amber-600"
          >
            {isUpdating ? (
              <ActivityIndicator size="small" color="#000" />
            ) : (
              <Text className="text-black font-mono font-bold text-xs uppercase tracking-wider">
                Save Changes
              </Text>
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );

  if (isProfileLoading || isCollectionLoading) {
    return (
      <View className="flex-1 bg-neutral-950 items-center justify-center">
        <ActivityIndicator color="#f59e0b" />
      </View>
    );
  }

  const handleSavePreferences = async (moviePrefs: string[], formatPrefs: string[]) => {
    try {
      await updateProfile({ 
        movie_preferences: moviePrefs, 
        format_preferences: formatPrefs 
      } as any);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      Alert.alert('Update Failed', (e as Error).message);
    }
  };

  return (
    <View className="flex-1 bg-neutral-950">
      <ConfirmModal
        visible={showSignOutConfirm}
        title="Sign Out?"
        message="Are you sure you want to sign out?"
        confirmLabel="Sign Out"
        cancelLabel="Cancel"
        destructive
        onConfirm={performSignOut}
        onCancel={() => setShowSignOutConfirm(false)}
      />
      <PreferenceQuizModal
        visible={showQuiz}
        onClose={() => setShowQuiz(false)}
        onSave={handleSavePreferences}
        initialMoviePrefs={profile?.movie_preferences || []}
        initialFormatPrefs={profile?.format_preferences || []}
      />
      <TagManagerModal
        visible={showTagManager}
        onClose={() => setShowTagManager(false)}
        collection={collection}
        userId={userId}
      />
      <ScrollView
        className="flex-1 bg-neutral-950"
        contentContainerStyle={{
          paddingBottom: 100,
          paddingHorizontal: 32,
          maxWidth: 1200,
          alignSelf: 'center',
          width: '100%'
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* HEADER */}
        <View className="mb-6 items-center">
          <Text className="text-amber-500/90 font-mono text-sm font-bold tracking-widest mb-1">
            MEMBER ID
          </Text>
        </View>

        {/* MEMBER CARD & VALUATION SECTION */}
        {isDesktop ? (
          <View className="mb-8 flex-row items-start justify-center gap-10 w-full max-w-[1200px] mx-auto px-4">
            {/* LEFT COLUMN: Shrunken Card + Username/Bio + Stats Box */}
            <View style={{ width: 400 }} className="items-center">
              <MemberCard
                userId={userId ?? null}
                profile={profile || {}}
                onEditPress={startEditing}
                onAvatarPress={pickImage}
                style={{ width: 400, maxWidth: 400 }}
              />

              {/* Username + Bio */}
              {!isEditing && (
                <View className="mt-5 w-full items-center">
                  <View className="flex-row items-center justify-center gap-2 mb-1">
                    <Text className="text-white font-bold text-3xl tracking-tight italic" style={{ fontFamily: 'sans-serif-condensed' }}>
                      {profile?.username || 'NEW MEMBER'}
                    </Text>
                    <Pressable
                      onPress={startEditing}
                      className="bg-neutral-800 p-2 rounded-full border border-neutral-700"
                    >
                      <FontAwesome name="pencil" size={14} color="#f59e0b" />
                    </Pressable>
                  </View>

                  {profile?.bio && (
                    <Text className="text-neutral-400 font-mono text-sm leading-4 text-center mt-1">
                      {profile.bio}
                    </Text>
                  )}

                  {profile?.letterboxd_username && (
                    <Pressable
                      onPress={() => Linking.openURL(`https://letterboxd.com/${profile.letterboxd_username}`)}
                      className="mt-3 flex-row items-center self-center bg-neutral-900 border border-neutral-800 px-3 py-1.5 rounded-full"
                    >
                      <FontAwesome name="external-link" size={10} color="#f59e0b" />
                      <Text className="text-amber-500 font-mono text-[10px] ml-1.5 uppercase font-bold tracking-wider">
                        LETTERBOXD: @{profile.letterboxd_username}
                      </Text>
                    </Pressable>
                  )}
                </View>
              )}

              {/* Stats Box (Items, Grails, Formats) */}
              {!isEditing && (
                <View className="flex-row gap-3 mt-6 w-full">
                  <View className="flex-1 bg-neutral-900 p-3 rounded-lg border border-neutral-800 items-center">
                    <Text className="text-2xl font-bold text-white font-mono">{totalMovies}</Text>
                    <Text className="text-[10px] text-neutral-500 font-bold tracking-widest uppercase">Items</Text>
                  </View>
                  <View className="flex-1 bg-neutral-900 p-3 rounded-lg border border-neutral-800 items-center">
                    <Text className="text-2xl font-bold text-amber-500 font-mono">{totalGrails}</Text>
                    <Text className="text-[10px] text-neutral-500 font-bold tracking-widest uppercase">Grails</Text>
                  </View>
                  <View className="flex-1 bg-neutral-900 p-3 rounded-lg border border-neutral-800 items-center">
                    <Text className="text-2xl font-bold text-white font-mono">{uniqueFormats}</Text>
                    <Text className="text-[10px] text-neutral-500 font-bold tracking-widest uppercase">Formats</Text>
                  </View>
                </View>
              )}
            </View>

            {/* RIGHT COLUMN: Edit Profile Form or Valuation Stats Card */}
            <View className="flex-1">
              {isEditing && renderEditProfileForm()}
              {!isEditing && valuationStats.totalOwned > 0 && (
                <View className="bg-neutral-900 p-5 rounded-xl border border-neutral-800">
                  <View className="flex-row items-center justify-between mb-3">
                    <Text className="text-amber-500/90 font-mono text-xs font-bold tracking-widest uppercase">
                      VALUATION STATS
                    </Text>
                    <Text className="text-neutral-500 font-mono text-[10px] font-bold">
                      COVERAGE: {valuationStats.valuedCount}/{valuationStats.totalOwned} ITEMS
                    </Text>
                  </View>
                  
                  <View className="flex-row items-baseline mb-4">
                    <Text className="text-white font-mono text-3xl font-bold">
                      ${valuationStats.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </Text>
                    <Text className="text-neutral-500 font-mono text-xs ml-2 uppercase font-bold">Est. Portfolio Value</Text>
                  </View>

                  <View className="border-t border-dashed border-neutral-800 pt-3 gap-2">
                    {Object.entries(valuationStats.formatStats)
                      .filter(([_, stats]) => stats.total > 0)
                      .map(([fmt, stats]) => (
                        <View key={fmt} className="flex-row items-center justify-between">
                          <View className="flex-row items-center gap-2">
                            <View className={`w-2.5 h-2.5 rounded-full ${FORMAT_COLOR_DOTS[fmt] || 'bg-neutral-600'}`} />
                            <Text className="text-neutral-400 font-mono text-xs">
                              {fmt === 'BluRay' ? 'Blu-ray' : fmt}
                              <Text className="text-neutral-600 text-[10px]"> ({stats.valued}/{stats.total} valued)</Text>
                            </Text>
                          </View>
                          <Text className="text-white font-mono text-xs font-bold">
                            ${stats.sum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </Text>
                        </View>
                    ))}
                  </View>

                  {/* Auto Valuation Trigger Button */}
                  {(valuationStats.totalOwned > valuationStats.valuedCount || (collection && collection.some((i: any) => i.value_estimate === 5.39))) && (
                    <View className="mt-4 border-t border-neutral-800 pt-3">
                      {autoValuingActive ? (
                        <View className="flex-row items-center justify-between bg-neutral-950 p-2.5 rounded-lg border border-neutral-800">
                          <View className="flex-row items-center gap-2 flex-1 mr-2">
                            <ActivityIndicator size="small" color="#10b981" />
                            <Text className="text-neutral-400 font-mono text-[10px] uppercase font-bold">
                              VALUING: {autoValuingProgress}/{autoValuingTotal} ({autoValuingSuccess} OK, {autoValuingFail} ERR)...
                            </Text>
                          </View>
                          <Pressable 
                            onPress={handleCancelAutoValuation}
                            className="bg-red-950/40 border border-red-900/50 px-2 py-1 rounded"
                          >
                            <Text className="text-red-400 font-mono text-[9px] font-bold uppercase">CANCEL</Text>
                          </Pressable>
                        </View>
                      ) : (
                        <View className="p-1">
                          <Text className="text-amber-500 font-mono text-[10px] font-bold uppercase tracking-wider text-center mb-3">
                            AUTO-VALUE {collection?.filter((i: any) => i.status === 'owned' && (i.value_estimate === null || i.value_estimate === undefined || i.value_estimate === 5.39)).length || 0} ITEMS
                          </Text>
                          <View className="flex-row flex-wrap gap-2 justify-center">
                            {[10, 50, 100].map(amt => (
                              <Pressable
                                key={amt}
                                onPress={() => handleAutoValuation(amt)}
                                className="bg-amber-600/10 border border-amber-600/40 px-3 py-2 rounded-lg flex-row items-center gap-1.5 active:bg-amber-600/20"
                              >
                                <Ionicons name="sparkles-outline" size={10} color="#f59e0b" />
                                <Text className="text-amber-500 font-mono text-[9px] font-bold">
                                  VALUE {amt}
                                </Text>
                              </Pressable>
                            ))}
                            <Pressable
                              onPress={() => handleAutoValuation(null)}
                              className="bg-amber-600/20 border border-amber-600 px-3 py-2 rounded-lg flex-row items-center gap-1.5 active:bg-amber-600/30"
                            >
                              <Ionicons name="sparkles" size={10} color="#f59e0b" />
                              <Text className="text-amber-500 font-mono text-[9px] font-bold uppercase">
                                VALUE ALL
                              </Text>
                            </Pressable>
                          </View>

                          {collection && collection.some((i: any) => i.value_estimate === 5.39) && (
                            <Pressable
                              onPress={handleResetFiveThirtyNine}
                              className="mt-3 bg-red-950/30 border border-red-800/40 py-2 px-3 rounded-lg flex-row items-center justify-center gap-1.5 active:bg-red-950/50"
                            >
                              <Ionicons name="trash-outline" size={11} color="#f87171" />
                              <Text className="text-red-400 font-mono text-[9px] font-bold uppercase">
                                RESET {collection.filter((i: any) => i.value_estimate === 5.39).length} ERRANT $5.39 TITLES
                              </Text>
                            </Pressable>
                          )}
                        </View>
                      )}
                    </View>
                  )}

                  {/* COLLAPSIBLE SCRAPER SETTINGS */}
                  <View className="mt-4 border-t border-neutral-800 pt-3">
                    <Pressable
                      onPress={() => {
                        playSound('click');
                        setShowScraperSettings(prev => !prev);
                      }}
                      className="flex-row items-center justify-between py-1"
                    >
                      <Text className="text-neutral-500 font-mono text-[10px] font-bold uppercase tracking-wider">
                        Developer Scraper Settings {showScraperSettings ? '▲' : '▼'}
                      </Text>
                    </Pressable>
                    
                    {showScraperSettings && (
                      <View className="mt-3 gap-2 bg-neutral-950 p-3.5 rounded-lg border border-neutral-800/80">
                        <Text className="text-neutral-400 font-mono text-[10px] leading-4">
                          By default, local runs scrape eBay directly. On production servers or to bypass rate limits, you can enter your own free Firecrawl API key below:
                        </Text>
                        <TextInput
                          nativeID="firecrawl-key-input"
                          value={firecrawlApiKey}
                          onChangeText={saveFirecrawlApiKey}
                          className="bg-neutral-900 text-white p-2.5 rounded text-xs font-mono border border-neutral-800 mt-1"
                          placeholder="Firecrawl API Key (fc-...)"
                          placeholderTextColor="#525252"
                          secureTextEntry
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                        <Pressable
                          onPress={() => Linking.openURL('https://firecrawl.dev')}
                          className="self-start mt-1"
                        >
                          <Text className="text-amber-500 font-mono text-[9px] font-bold underline uppercase tracking-wider">
                            Get free API key at firecrawl.dev
                          </Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                </View>
              )}
            </View>
          </View>
        ) : (
          /* MOBILE LAYOUT: Vertical Stack */
          <View className="mb-8 items-center" style={{ width: '100%', alignItems: 'center' }}>
            <MemberCard
              userId={userId ?? null}
              profile={profile || {}}
              onEditPress={startEditing}
              onAvatarPress={pickImage}
            />

            {isEditing && renderEditProfileForm('mt-6')}

            {!isEditing && (
              <View className="mt-6 px-2 w-full items-center">
                <View className="flex-row items-center justify-between mb-2 w-full">
                  <Text className="text-white font-bold text-3xl tracking-tight italic" style={{ fontFamily: 'sans-serif-condensed' }}>
                    {profile?.username || 'NEW MEMBER'}
                  </Text>
                  <Pressable
                    onPress={startEditing}
                    className="bg-neutral-800 p-2 rounded-full border border-neutral-700"
                  >
                    <FontAwesome name="pencil" size={14} color="#f59e0b" />
                  </Pressable>
                </View>

                {profile?.bio && (
                  <Text className="text-neutral-400 font-mono text-sm leading-4 text-center">
                    {profile.bio}
                  </Text>
                )}

                {profile?.letterboxd_username && (
                  <Pressable
                    onPress={() => Linking.openURL(`https://letterboxd.com/${profile.letterboxd_username}`)}
                    className="mt-3 flex-row items-center self-center bg-neutral-900 border border-neutral-800 px-3 py-1.5 rounded-full"
                  >
                    <FontAwesome name="external-link" size={10} color="#f59e0b" />
                    <Text className="text-amber-500 font-mono text-[10px] ml-1.5 uppercase font-bold tracking-wider">
                      LETTERBOXD: @{profile.letterboxd_username}
                    </Text>
                  </Pressable>
                )}
              </View>
            )}

            {/* Stats Row (Below Card) */}
            {!isEditing && (
              <View className="flex-row gap-3 mt-6 w-full">
                <View className="flex-1 bg-neutral-900 p-3 rounded-lg border border-neutral-800 items-center">
                  <Text className="text-2xl font-bold text-white font-mono">{totalMovies}</Text>
                  <Text className="text-[10px] text-neutral-500 font-bold tracking-widest uppercase">Items</Text>
                </View>
                <View className="flex-1 bg-neutral-900 p-3 rounded-lg border border-neutral-800 items-center">
                  <Text className="text-2xl font-bold text-amber-500 font-mono">{totalGrails}</Text>
                  <Text className="text-[10px] text-neutral-500 font-bold tracking-widest uppercase">Grails</Text>
                </View>
                <View className="flex-1 bg-neutral-900 p-3 rounded-lg border border-neutral-800 items-center">
                  <Text className="text-2xl font-bold text-white font-mono">{uniqueFormats}</Text>
                  <Text className="text-[10px] text-neutral-500 font-bold tracking-widest uppercase">Formats</Text>
                </View>
              </View>
            )}

            {/* Valuation Stats Card */}
            {!isEditing && valuationStats.totalOwned > 0 && (
              <View className="mt-6 bg-neutral-900 p-4 rounded-xl border border-neutral-800 w-full">
                <View className="flex-row items-center justify-between mb-3">
                  <Text className="text-amber-500/90 font-mono text-xs font-bold tracking-widest uppercase">
                    VALUATION STATS
                  </Text>
                  <Text className="text-neutral-500 font-mono text-[10px] font-bold">
                    COVERAGE: {valuationStats.valuedCount}/{valuationStats.totalOwned} ITEMS
                  </Text>
                </View>
                
                <View className="flex-row items-baseline mb-4">
                  <Text className="text-white font-mono text-3xl font-bold">
                    ${valuationStats.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </Text>
                  <Text className="text-neutral-500 font-mono text-xs ml-2 uppercase font-bold">Est. Portfolio Value</Text>
                </View>

                <View className="border-t border-dashed border-neutral-800 pt-3 gap-2">
                  {Object.entries(valuationStats.formatStats)
                    .filter(([_, stats]) => stats.total > 0)
                    .map(([fmt, stats]) => (
                      <View key={fmt} className="flex-row items-center justify-between">
                        <View className="flex-row items-center gap-2">
                          <View className={`w-2.5 h-2.5 rounded-full ${FORMAT_COLOR_DOTS[fmt] || 'bg-neutral-600'}`} />
                          <Text className="text-neutral-400 font-mono text-xs">
                            {fmt === 'BluRay' ? 'Blu-ray' : fmt}
                            <Text className="text-neutral-600 text-[10px]"> ({stats.valued}/{stats.total} valued)</Text>
                          </Text>
                        </View>
                        <Text className="text-white font-mono text-xs font-bold">
                          ${stats.sum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </Text>
                      </View>
                  ))}
                </View>
                {/* Auto Valuation Trigger Button */}
                {valuationStats.totalOwned > valuationStats.valuedCount && (
                  <View className="mt-4 border-t border-neutral-800 pt-3">
                    {autoValuingActive ? (
                      <View className="flex-row items-center justify-between bg-neutral-950 p-2.5 rounded-lg border border-neutral-800">
                        <View className="flex-row items-center gap-2 flex-1 mr-2">
                          <ActivityIndicator size="small" color="#10b981" />
                          <Text className="text-neutral-400 font-mono text-[10px] uppercase font-bold">
                            VALUING: {autoValuingProgress}/{autoValuingTotal} ({autoValuingSuccess} OK, {autoValuingFail} ERR)...
                          </Text>
                        </View>
                        <Pressable 
                          onPress={handleCancelAutoValuation}
                          className="bg-red-950/40 border border-red-900/50 px-2 py-1 rounded"
                        >
                          <Text className="text-red-400 font-mono text-[9px] font-bold uppercase">CANCEL</Text>
                        </Pressable>
                      </View>
                    ) : (
                      <View className="p-1">
                        <Text className="text-amber-500 font-mono text-[10px] font-bold uppercase tracking-wider text-center mb-3">
                          AUTO-VALUE {valuationStats.totalOwned - valuationStats.valuedCount} UNESTIMATED ITEMS
                        </Text>
                        <View className="flex-row flex-wrap gap-2 justify-center">
                          {[10, 50, 100].map(amt => (
                            <Pressable
                              key={amt}
                              onPress={() => handleAutoValuation(amt)}
                              className="bg-amber-600/10 border border-amber-600/40 px-3 py-2 rounded-lg flex-row items-center gap-1.5 active:bg-amber-600/20"
                            >
                              <Ionicons name="sparkles-outline" size={10} color="#f59e0b" />
                              <Text className="text-amber-500 font-mono text-[9px] font-bold">
                                VALUE {amt}
                              </Text>
                            </Pressable>
                          ))}
                          <Pressable
                            onPress={() => handleAutoValuation(null)}
                            className="bg-amber-600/20 border border-amber-600 px-3 py-2 rounded-lg flex-row items-center gap-1.5 active:bg-amber-600/30"
                          >
                            <Ionicons name="sparkles" size={10} color="#f59e0b" />
                            <Text className="text-amber-500 font-mono text-[9px] font-bold uppercase">
                              VALUE ALL
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    )}
                  </View>
                )}

                {/* COLLAPSIBLE SCRAPER SETTINGS */}
                <View className="mt-4 border-t border-neutral-800 pt-3">
                  <Pressable
                    onPress={() => {
                      playSound('click');
                      setShowScraperSettings(prev => !prev);
                    }}
                    className="flex-row items-center justify-between py-1"
                  >
                    <Text className="text-neutral-500 font-mono text-[10px] font-bold uppercase tracking-wider">
                      Developer Scraper Settings {showScraperSettings ? '▲' : '▼'}
                    </Text>
                  </Pressable>
                  
                  {showScraperSettings && (
                    <View className="mt-3 gap-2 bg-neutral-950 p-3.5 rounded-lg border border-neutral-800/80">
                      <Text className="text-neutral-400 font-mono text-[10px] leading-4">
                        By default, local runs scrape eBay directly. On production servers or to bypass rate limits, you can enter your own free Firecrawl API key below:
                      </Text>
                      <TextInput
                        nativeID="firecrawl-key-input"
                        value={firecrawlApiKey}
                        onChangeText={saveFirecrawlApiKey}
                        className="bg-neutral-900 text-white p-2.5 rounded text-xs font-mono border border-neutral-800 mt-1"
                        placeholder="Firecrawl API Key (fc-...)"
                        placeholderTextColor="#525252"
                        secureTextEntry
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                      <Pressable
                        onPress={() => Linking.openURL('https://firecrawl.dev')}
                        className="self-start mt-1"
                      >
                        <Text className="text-amber-500 font-mono text-[9px] font-bold underline uppercase tracking-wider">
                          Get free API key at firecrawl.dev
                        </Text>
                      </Pressable>
                    </View>
                  )}
              </View>
            </View>
          )}
          </View>
        )}

          {/* Letterboxd Import Highlight Banner */}
          {!isEditing && (
            <Pressable
              onPress={() => {
                playSound('click');
                router.push('/import' as any);
              }}
              className="mt-6 bg-neutral-900 p-4 rounded-xl border border-amber-500/30 flex-row items-center justify-between active:border-amber-500"
            >
              <View className="flex-1 mr-4">
                <View className="flex-row items-center gap-2 mb-1">
                  <View className="bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/30">
                    <Text className="text-amber-500 font-mono text-[9px] font-bold tracking-widest uppercase">IMPORT</Text>
                  </View>
                  <Text className="text-white font-bold text-base font-mono uppercase tracking-wider">Letterboxd Sync</Text>
                </View>
                <Text className="text-neutral-400 font-mono text-xs leading-4">
                  Import watched films, ratings, and watchlists from your Letterboxd CSV export directly.
                </Text>
              </View>
              <View className="bg-amber-500 p-2.5 rounded-lg">
                <FontAwesome name="upload" size={16} color="#000" />
              </View>
            </Pressable>
          )}

          {/* ACCOUNT UPGRADE (If Anonymous) */}
          {session?.user?.is_anonymous && (
            <View className="mt-8 bg-[#2B4A8C] p-5 rounded-lg border-2 border-white shadow-xl">
              <View className="flex-row items-center mb-3">
                <FontAwesome name="shield" size={18} color="#FFE92F" />
                <Text className="text-[#FFE92F] font-bold ml-2 font-mono text-base uppercase">Secure Your Collection</Text>
              </View>
              <Text className="text-white/80 text-xs mb-5 font-mono leading-4">
                You are currently using a temporary profile. Link an email to ensure your tracking data is never lost.
              </Text>
              <View className="gap-3">
                <TextInput
                  nativeID="link-email-input"
                  {...({ name: 'email' } as any)}
                  value={email}
                  onChangeText={setEmail}
                  className="bg-[#1a3366] text-white p-3 rounded text-sm font-mono border border-white/20"
                  placeholder="Email"
                  placeholderTextColor="#ffffff60"
                  autoCapitalize="none"
                  keyboardType="email-address"
                />
                <TextInput
                  nativeID="link-password-input"
                  {...({ name: 'password' } as any)}
                  value={password}
                  onChangeText={setPassword}
                  className="bg-[#1a3366] text-white p-3 rounded text-sm font-mono border border-white/20"
                  placeholder="Password"
                  placeholderTextColor="#ffffff60"
                  secureTextEntry
                />
                <Pressable
                  onPress={handleLinkAccount}
                  disabled={isLinking}
                  className="bg-[#FFE92F] p-4 rounded-lg items-center mt-2 shadow-md active:bg-[#e6d22a]"
                >
                  {isLinking ? <ActivityIndicator color="#2B4A8C" /> : <Text className="text-[#2B4A8C] font-mono font-bold text-base">LINK EMAIL ACCOUNT</Text>}
                </Pressable>

                {/* Already have an account? Log In (Secondary) */}
                <Pressable
                  onPress={() => {
                    supabase.auth.signOut().then(() => {
                      router.replace('/auth');
                    });
                  }}
                  className="mt-2 py-2 items-center"
                >
                  <Text className="text-white/60 font-mono text-[10px] underline">
                    ALREADY HAVE AN ACCOUNT? LOG IN
                  </Text>
                </Pressable>
              </View>
            </View>
          )}

        {/* DETAILED STATS */}
        {!isEditing && <StatsSection collection={collection} userId={userId} />}

        {/* SETTINGS LIST */}
        <View className="mb-8">
          <Text className="text-amber-500/90 font-mono text-sm font-bold tracking-widest mb-3">
            SETTINGS
          </Text>

          {/* A/V Settings - TV GUIDE STYLE (Verified Clean) */}
          <View
            className="bg-[#2B4A8C] mb-6 border-2 border-white"
            style={{
              borderTopColor: '#ffffff',
              borderLeftColor: '#ffffff',
              borderBottomColor: '#525252',
              borderRightColor: '#525252',
              borderWidth: 2,
            }}
          >

            <View
              className="p-4 flex-row items-center justify-between border-b-2 border-white/20"
            >
              <View className="flex-row items-center">
                <View className="w-8 items-center"><FontAwesome name="volume-up" size={14} color="#FFE92F" /></View>
                <Text className="font-mono text-sm font-bold" style={{ color: '#FFE92F' }}>Sound Effects</Text>
              </View>
              <Switch
                value={soundEnabled}
                onValueChange={setSoundEnabled}
                trackColor={{ false: '#1a3366', true: '#FFE92F' }}
                thumbColor={soundEnabled ? '#ffffff' : '#f4f3f4'}
              />
            </View>
            <View
              className="p-4 flex-row items-center justify-between border-b-2 border-white/20"
            >
              <View className="flex-row items-center">
                <View className="w-8 items-center"><FontAwesome name="tv" size={14} color="#FFE92F" /></View>
                <Text className="font-mono text-sm font-bold" style={{ color: '#FFE92F' }}>Static Transitions</Text>
              </View>
              <Switch
                value={staticEnabled}
                onValueChange={setStaticEnabled}
                trackColor={{ false: '#1a3366', true: '#FFE92F' }}
                thumbColor={staticEnabled ? '#ffffff' : '#f4f3f4'}
              />
            </View>
            <View className="p-4 flex-row items-center justify-between">
              <View className="flex-row items-center">
                <View className="w-8 items-center"><FontAwesome name="tag" size={14} color="#FFE92F" /></View>
                <Text className="font-mono text-sm font-bold" style={{ color: '#FFE92F' }}>Genre Stickers</Text>
              </View>
              <Switch
                value={genreStickersEnabled}
                onValueChange={setGenreStickersEnabled}
                trackColor={{ false: '#1a3366', true: '#FFE92F' }}
                thumbColor={genreStickersEnabled ? '#ffffff' : '#f4f3f4'}
              />
            </View>
          </View>

          <View
            className="bg-[#2B4A8C] mb-6 border-2"
            style={{
              borderTopColor: '#ffffff',
              borderLeftColor: '#ffffff',
              borderBottomColor: '#525252',
              borderRightColor: '#525252',
              borderWidth: 2,
            }}
          >
            {/* NOTIFICATIONS & ALERTS */}
            <Pressable
              onPress={() => {
                playSound('click');
                router.push('/profile/notifications');
              }}
              className="p-4 flex-row items-center justify-between border-b-2 border-white/20 active:bg-[#1a3366]"
            >
              <View className="flex-row items-center flex-1 mr-2">
                <View className="w-8 items-center"><FontAwesome name="bell" size={14} color="#FFE92F" /></View>
                <Text className="font-mono text-sm font-bold" style={{ color: '#FFE92F' }}>Notifications & Alerts</Text>
                {unreadCount > 0 && (
                  <View style={{
                    backgroundColor: '#ef4444',
                    borderRadius: 8,
                    paddingHorizontal: 6,
                    paddingVertical: 1,
                    marginLeft: 8,
                  }}>
                    <Text style={{ color: '#fff', fontFamily: 'SpaceMono', fontSize: 9, fontWeight: 'bold' }}>
                      {unreadCount}
                    </Text>
                  </View>
                )}
              </View>
              <FontAwesome name="chevron-right" size={10} color="white" />
            </Pressable>

            <Pressable
              onPress={handleExport}
              disabled={isExporting || isCollectionLoading}
              className="p-4 flex-row items-center justify-between border-b-2 border-white/20 active:bg-[#1a3366]"
            >
              <View className="flex-row items-center flex-1 mr-2">
                <View className="w-8 items-center"><FontAwesome name="download" size={14} color="#FFE92F" /></View>
                <Text className="font-mono text-sm font-bold flex-1" style={{ color: '#FFE92F' }}>Export Collection (CSV)</Text>
              </View>
              {isExporting ? <ActivityIndicator size="small" color="#FFE92F" /> : <FontAwesome name="chevron-right" size={10} color="white" />}
            </Pressable>
 
            <Pressable
              onPress={() => router.push('/import' as any)}
              className="p-4 flex-row items-center justify-between border-b-2 border-white/20 active:bg-[#1a3366]"
            >
              <View className="flex-row items-center flex-1 mr-2">
                <View className="w-8 items-center"><FontAwesome name="upload" size={14} color="#FFE92F" /></View>
                <View style={{ flex: 1 }}>
                  <Text className="font-mono text-sm font-bold" style={{ color: '#FFE92F' }}>Import Collection /</Text>
                  <Text className="font-mono text-sm font-bold" style={{ color: '#FFE92F' }}>Letterboxd (CSV)</Text>
                </View>
              </View>
              <FontAwesome name="chevron-right" size={10} color="white" />
            </Pressable>
 
            {/* PRINT RECEIPT */}
            <Pressable
              onPress={async () => {
                try {
                  const inventoryItems = collection?.filter((i: any) => i.status === 'owned') || [];
 
                  if (inventoryItems.length === 0) {
                    Alert.alert('No Items', 'No owned items in The Stacks to print.');
                    return;
                  }
 
                  try {
                    const player = createAudioPlayer(require('@/assets/sounds/dotmatrix_noise.mp3'));
                    player?.play();
                  } catch (soundErr) {
                    console.log('Audio playback skipped for receipt print:', soundErr);
                  }

                  await printInventoryReceipt(inventoryItems);
                } catch (e) {
                  Alert.alert('Print Error', (e as Error).message || 'Failed to print receipt.');
                }
              }}
              disabled={isCollectionLoading}
              className="p-4 flex-row items-center justify-between border-b-2 border-white/20 active:bg-[#1a3366]"
            >
              <View className="flex-row items-center flex-1 mr-2">
                <View className="w-8 items-center"><FontAwesome name="print" size={14} color="#FFE92F" /></View>
                <Text className="font-mono text-sm font-bold flex-1" style={{ color: '#FFE92F' }}>Print Inventory Receipt (PDF)</Text>
              </View>
              <FontAwesome name="chevron-right" size={10} color="white" />
            </Pressable>

            <Pressable
              onPress={() => {
                playSound('click');
                setShowTagManager(true);
              }}
              className="p-4 flex-row items-center justify-between border-b-2 border-white/20 active:bg-[#1a3366]"
            >
              <View className="flex-row items-center">
                <View className="w-8 items-center"><FontAwesome name="tags" size={14} color="#FFE92F" /></View>
                <Text className="font-mono text-sm font-bold" style={{ color: '#FFE92F' }}>Manage Sorting Tags</Text>
              </View>
              <FontAwesome name="chevron-right" size={10} color="white" />
            </Pressable>

            <Pressable
              onPress={handleSignOut}
              className="p-4 flex-row items-center justify-between active:bg-[#1a3366]"
            >
              <View className="flex-row items-center">
                <View className="w-8 items-center"><FontAwesome name="sign-out" size={14} color="#FFE92F" /></View>
                <Text className="font-mono text-sm font-bold" style={{ color: '#FFE92F' }}>Sign Out</Text>
              </View>
            </Pressable>
          </View>
        </View>

        {/* MAINTENANCE SECTION */}
        <View className="mb-8">
          <Text className="text-amber-500/90 font-mono text-xs font-bold tracking-widest mb-2 opacity-50">
            MAINTENANCE
          </Text>
          <View
            className="bg-[#2B4A8C] mb-6 border-2"
            style={{
              borderTopColor: '#ffffff',
              borderLeftColor: '#ffffff',
              borderBottomColor: '#525252',
              borderRightColor: '#525252',
              borderWidth: 2,
            }}
          >
            <Pressable
              onPress={() => refreshLibrary.mutate()}
              disabled={refreshLibrary.isPending}
              className="p-4 flex-row items-center justify-between border-b-2 border-white/20 active:bg-[#1a3366]"
            >
              <View className="flex-row items-center">
                <View className="w-8 items-center">
                  {refreshLibrary.isPending ? (
                    <ActivityIndicator size="small" color="#FFE92F" />
                  ) : (
                    <FontAwesome name="refresh" size={14} color="#FFE92F" />
                  )}
                </View>
                <View>
                  <Text className="font-mono text-sm font-bold" style={{ color: '#FFE92F' }}>
                    Refresh Library Metadata
                  </Text>
                  {refreshLibrary.isPending && (
                    <Text className="text-white/50 text-xs font-mono">
                      Updating {refreshLibrary.progress.current} / {refreshLibrary.progress.total}
                    </Text>
                  )}
                </View>
              </View>
              {!refreshLibrary.isPending && <FontAwesome name="chevron-right" size={10} color="white" />}
            </Pressable>

            {profile?.is_admin && (
              <Pressable
                onPress={() => {
                  playSound('click');
                  router.push('/admin-photos' as any);
                }}
                className="p-4 flex-row items-center justify-between active:bg-[#1a3366]"
              >
                <View className="flex-row items-center">
                  <View className="w-8 items-center">
                    <Ionicons name="shield-checkmark" size={15} color="#FFE92F" />
                  </View>
                  <View>
                    <Text className="font-mono text-sm font-bold" style={{ color: '#FFE92F' }}>
                      Admin Hub: Swap Meet Photos
                    </Text>
                    <Text className="text-white/60 text-[10px] font-mono">
                      Manage &amp; delete user listing photos
                    </Text>
                  </View>
                </View>
                <FontAwesome name="chevron-right" size={10} color="white" />
              </Pressable>
            )}
          </View>
        </View>

        {/* GLOBAL COMMUNITY STATS */}
        <GlobalStatsSection />

        {/* INFO / ABOUT */}
        <View className="bg-neutral-900 rounded-lg overflow-hidden mt-6">
          <Pressable
            onPress={() => {
              playSound('click');
              setShowTipsModal(true);
            }}
            className="p-4 flex-row items-center justify-between active:bg-neutral-800 border-t border-neutral-800"
          >
            <View className="flex-row items-center">
              <View className="w-8 items-center"><Ionicons name="bulb-outline" size={15} color="#f59e0b" /></View>
              <Text className="text-amber-500 font-mono text-sm font-bold">Tips, Tricks &amp; Tutorials</Text>
            </View>
            <FontAwesome name="chevron-right" size={10} color="#525252" />
          </Pressable>
          <Pressable
            onPress={() => setShowQuiz(true)}
            className="p-4 flex-row items-center justify-between active:bg-neutral-800 border-t border-neutral-800"
          >
            <View className="flex-row items-center">
              <View className="w-8 items-center"><FontAwesome name="list-alt" size={14} color="#f59e0b" /></View>
              <Text className="text-amber-500 font-mono text-sm">Update Collector Quiz</Text>
            </View>
            <FontAwesome name="chevron-right" size={10} color="#525252" />
          </Pressable>
          <Pressable
            onPress={() => router.push('/about')}
            className="p-4 flex-row items-center justify-between active:bg-neutral-800 border-t border-neutral-800"
          >
            <View className="flex-row items-center">
              <View className="w-8 items-center"><FontAwesome name="info-circle" size={14} color="#d1d5db" /></View>
              <Text className="text-neutral-200 font-mono text-sm">About Tracking</Text>
            </View>
            <FontAwesome name="chevron-right" size={10} color="#525252" />
          </Pressable>
          <Pressable
            onPress={async () => {
              await resetOnboarding();
              setShowTipsModal(true);
            }}
            className="p-4 flex-row items-center justify-between active:bg-neutral-800 border-t border-neutral-800"
          >
            <View className="flex-row items-center">
              <View className="w-8 items-center"><FontAwesome name="question-circle" size={14} color="#525252" /></View>
              <Text className="text-neutral-500 font-mono text-xs">Reset Tutorial Banner</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => router.push('/privacy')}
            className="p-4 flex-row items-center justify-between active:bg-neutral-800 border-t border-neutral-800"
          >
            <View className="flex-row items-center">
              <View className="w-8 items-center"><FontAwesome name="shield" size={14} color="#d1d5db" /></View>
              <Text className="text-neutral-200 font-mono text-sm">Privacy Policy</Text>
            </View>
            <FontAwesome name="chevron-right" size={10} color="#525252" />
          </Pressable>
          <Pressable
            onPress={() => router.push('/developer')}
            className="p-4 flex-row items-center justify-between active:bg-neutral-800 border-t border-neutral-800"
          >
            <View className="flex-row items-center">
              <View className="w-8 items-center"><FontAwesome name="code" size={14} color="#d1d5db" /></View>
              <Text className="text-neutral-200 font-mono text-sm">About the Developer</Text>
            </View>
            <FontAwesome name="chevron-right" size={10} color="#525252" />
          </Pressable>
        </View>

        {/* App Version */}
        <View className="mt-8 mb-32 items-center">
          <View className="bg-neutral-900/50 p-4 rounded-xl border border-neutral-800 items-center">
            <ExpoImage
              source={logoSource}
              style={{ width: 121, height: 40, opacity: 0.8 }}
              contentFit="contain"
            />
            <Pressable onPress={() => router.push('/debug' as any)}>
              <Text className="text-neutral-700 font-mono text-[10px] mt-2">v1.0.0 (Troubleshoot)</Text>
            </Pressable>

            {/* TMDB Attribution */}
            <View className="mt-6 items-center w-full px-4 pt-4 border-t border-neutral-800/50">
              <ExpoImage
                source={require('@/assets/images/tmdb.svg')}
                style={{ width: 60, height: 24, opacity: 0.6 }}
                contentFit="contain"
              />
              <Text className="text-neutral-700 font-mono text-[8px] mt-2 text-center leading-3">
                Tracking uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.
              </Text>
            </View>
          </View>
        </View>
      </ScrollView>
      <TipsAndTricksModal visible={showTipsModal} onClose={() => setShowTipsModal(false)} />
    </View>
  );
}
