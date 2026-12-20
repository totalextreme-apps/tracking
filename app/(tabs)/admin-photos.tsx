import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import * as Haptics from 'expo-haptics';
import { useAuth } from '@/context/AuthContext';
import { useProfile } from '@/hooks/useProfile';
import {
  getPhotoStorageProvider,
  useAdminBulkDeleteListingPhotos,
  useAdminDeleteListingPhoto,
  useAdminDeleteMarketplaceListing,
  useAdminMarketplaceListings,
} from '@/hooks/useMarketplace';
import { getOptimizedListingImageUrl, type MarketplaceListing } from '@/lib/marketplace';

type PhotoFilter = 'all' | 'active' | 'sold' | 'cloudinary' | 'supabase';

interface FlattenedPhoto {
  key: string;
  listingId: string;
  listingTitle: string;
  listingStatus: 'active' | 'sold';
  listingCreatedAt: string;
  listingImageUrls: string[];
  photoIndex: number;
  imageUrl: string;
  provider: 'cloudinary' | 'supabase' | 'other';
  sellerUsername: string;
  sellerId: string;
  listing: MarketplaceListing;
}

function confirmAction(title: string, message: string, onConfirm: () => void) {
  if (Platform.OS === 'web') {
    if (window.confirm(`${title}\n\n${message}`)) {
      onConfirm();
    }
  } else {
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: onConfirm },
    ]);
  }
}

export default function AdminPhotosScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { userId } = useAuth();
  const { data: profile, isLoading: profileLoading } = useProfile(userId ?? null);

  const isAdmin = !!profile?.is_admin;

  const {
    data: listings = [],
    isLoading: listingsLoading,
    isRefetching,
    refetch,
  } = useAdminMarketplaceListings(isAdmin);

  const deletePhotoMutation = useAdminDeleteListingPhoto();
  const bulkDeleteMutation = useAdminBulkDeleteListingPhotos();
  const deleteListingMutation = useAdminDeleteMarketplaceListing();

  const [filter, setFilter] = useState<PhotoFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [previewPhoto, setPreviewPhoto] = useState<FlattenedPhoto | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const allPhotos = useMemo<FlattenedPhoto[]>(() => {
    const items: FlattenedPhoto[] = [];
    for (const listing of listings) {
      const urls = listing.image_urls || [];
      urls.forEach((url, idx) => {
        if (!url) return;
        items.push({
          key: `${listing.id}::${url}`,
          listingId: listing.id,
          listingTitle: listing.title || 'Untitled Listing',
          listingStatus: listing.status || 'active',
          listingCreatedAt: listing.created_at,
          listingImageUrls: urls,
          photoIndex: idx,
          imageUrl: url,
          provider: getPhotoStorageProvider(url),
          sellerUsername: listing.profiles?.username || 'member',
          sellerId: listing.user_id,
          listing,
        });
      });
    }
    return items;
  }, [listings]);

  const stats = useMemo(() => {
    let cloudinaryCount = 0;
    let supabaseCount = 0;
    let soldPhotoCount = 0;
    const listingsWithPhotos = new Set<string>();

    for (const p of allPhotos) {
      listingsWithPhotos.add(p.listingId);
      if (p.provider === 'cloudinary') cloudinaryCount++;
      if (p.provider === 'supabase') supabaseCount++;
      if (p.listingStatus === 'sold') soldPhotoCount++;
    }

    return {
      totalPhotos: allPhotos.length,
      listingsWithPhotos: listingsWithPhotos.size,
      totalListings: listings.length,
      cloudinaryCount,
      supabaseCount,
      soldPhotoCount,
    };
  }, [allPhotos, listings.length]);

  const filteredPhotos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allPhotos.filter((p) => {
      if (filter === 'active' && p.listingStatus !== 'active') return false;
      if (filter === 'sold' && p.listingStatus !== 'sold') return false;
      if (filter === 'cloudinary' && p.provider !== 'cloudinary') return false;
      if (filter === 'supabase' && p.provider !== 'supabase') return false;
      if (q) {
        const matchTitle = p.listingTitle.toLowerCase().includes(q);
        const matchUser = p.sellerUsername.toLowerCase().includes(q);
        if (!matchTitle && !matchUser) return false;
      }
      return true;
    });
  }, [allPhotos, filter, searchQuery]);

  const toggleSelect = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectAllSold = () => {
    const soldKeys = allPhotos.filter((p) => p.listingStatus === 'sold').map((p) => p.key);
    setSelectedKeys(new Set(soldKeys));
  };

  const selectAllVisible = () => {
    setSelectedKeys(new Set(filteredPhotos.map((p) => p.key)));
  };

  const clearSelection = () => {
    setSelectedKeys(new Set());
  };

  const handleDeleteSinglePhoto = (photo: FlattenedPhoto) => {
    confirmAction(
      'Delete Photo',
      `Permanently delete this photo from "${photo.listingTitle}" (@${photo.sellerUsername}) and remove it from storage?`,
      async () => {
        try {
          await deletePhotoMutation.mutateAsync({
            listingId: photo.listingId,
            imageUrl: photo.imageUrl,
            currentImageUrls: photo.listingImageUrls,
          });
          setSelectedKeys((prev) => {
            const next = new Set(prev);
            next.delete(photo.key);
            return next;
          });
          setPreviewPhoto((curr) => (curr?.key === photo.key ? null : curr));
          setStatusBanner(`Deleted photo from "${photo.listingTitle}".`);
          if (Platform.OS !== 'web') {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          }
        } catch (e: any) {
          const msg = e?.message || 'Failed to delete photo.';
          if (Platform.OS === 'web') window.alert(msg);
          else Alert.alert('Error', msg);
        }
      }
    );
  };

  const handleBulkDelete = () => {
    const targets = allPhotos.filter((p) => selectedKeys.has(p.key));
    if (targets.length === 0) return;

    confirmAction(
      `Delete ${targets.length} Photo${targets.length === 1 ? '' : 's'}`,
      `Permanently delete ${targets.length} selected Swap Meet photo${targets.length === 1 ? '' : 's'} from storage and their listings? This cannot be undone.`,
      async () => {
        try {
          const res = await bulkDeleteMutation.mutateAsync(
            targets.map((t) => ({
              listingId: t.listingId,
              imageUrl: t.imageUrl,
              currentImageUrls: t.listingImageUrls,
            }))
          );
          setSelectedKeys(new Set());
          setStatusBanner(`Deleted ${res.deletedCount} photo${res.deletedCount === 1 ? '' : 's'} from storage.`);
          if (Platform.OS !== 'web') {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          }
        } catch (e: any) {
          const msg = e?.message || 'Bulk deletion failed.';
          if (Platform.OS === 'web') window.alert(msg);
          else Alert.alert('Error', msg);
        }
      }
    );
  };

  const handleDeleteEntireListing = (photo: FlattenedPhoto) => {
    confirmAction(
      'Delete Listing & All Photos',
      `Permanently delete the entire listing "${photo.listingTitle}" by @${photo.sellerUsername} along with all ${photo.listingImageUrls.length} attached photo(s)?`,
      async () => {
        try {
          await deleteListingMutation.mutateAsync({
            id: photo.listingId,
            image_urls: photo.listingImageUrls,
          });
          setPreviewPhoto(null);
          setSelectedKeys((prev) => {
            const next = new Set(prev);
            photo.listingImageUrls.forEach((u) => next.delete(`${photo.listingId}::${u}`));
            return next;
          });
          setStatusBanner(`Deleted listing "${photo.listingTitle}" and its photos.`);
          if (Platform.OS !== 'web') {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          }
        } catch (e: any) {
          const msg = e?.message || 'Failed to delete listing.';
          if (Platform.OS === 'web') window.alert(msg);
          else Alert.alert('Error', msg);
        }
      }
    );
  };

  const isMutating =
    deletePhotoMutation.isPending ||
    bulkDeleteMutation.isPending ||
    deleteListingMutation.isPending;

  const numColumns = width >= 960 ? 4 : width >= 640 ? 3 : 2;
  const cardWidthPercent = numColumns === 4 ? '23.8%' : numColumns === 3 ? '32%' : '48.4%';

  if (profileLoading) {
    return (
      <View style={styles.centerScreen}>
        <ActivityIndicator size="large" color="#f59e0b" />
      </View>
    );
  }

  if (!isAdmin) {
    return (
      <View style={styles.screen}>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.container}>
            <Pressable onPress={() => router.push('/settings' as any)} style={styles.backBtn}>
              <Text style={styles.backBtnText}>BACK</Text>
            </Pressable>

            <View style={styles.restrictedBox}>
              <Ionicons name="lock-closed" size={32} color="#f59e0b" />
              <Text style={styles.restrictedTitle}>ADMIN ACCESS REQUIRED</Text>
              <Text style={styles.restrictedBody}>
                This hub is restricted to administrators. Run the SQL migration{' '}
                `supabase/add-admin-photo-management.sql` and set `is_admin = true` on your profile to unlock photo management.
              </Text>
            </View>
          </View>
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor="#f59e0b" />
        }
      >
        <View style={styles.container}>
          {/* Top Bar */}
          <View style={styles.topRow}>
            <Pressable onPress={() => router.push('/settings' as any)} style={styles.backBtn}>
              <Text style={styles.backBtnText}>BACK</Text>
            </Pressable>
            <Pressable onPress={() => refetch()} disabled={isRefetching} style={styles.refreshBtn}>
              <Ionicons name="refresh" size={14} color="#f59e0b" />
              <Text style={styles.refreshBtnText}>REFRESH</Text>
            </Pressable>
          </View>

          <Text style={styles.pageTitle}>ADMIN HUB // SWAP MEET PHOTOS</Text>
          <Text style={styles.pageSubtitle}>
            INSPECT AND DELETE USER SWAP MEET PHOTOS FROM STORAGE TO KEEP QUOTAS CLEAN.
          </Text>

          {/* Storage Overview */}
          <View style={styles.statsRow}>
            <View style={styles.statCard}>
              <Text style={styles.statNumber}>{stats.totalPhotos}</Text>
              <Text style={styles.statLabel}>TOTAL PHOTOS</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statNumber}>{stats.listingsWithPhotos}</Text>
              <Text style={styles.statLabel}>LISTINGS W/ ART</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={[styles.statNumber, { color: '#60a5fa' }]}>{stats.cloudinaryCount}</Text>
              <Text style={styles.statLabel}>CLOUDINARY</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={[styles.statNumber, { color: '#34d399' }]}>{stats.supabaseCount}</Text>
              <Text style={styles.statLabel}>SUPABASE</Text>
            </View>
          </View>

          {statusBanner && (
            <View style={styles.banner}>
              <Ionicons name="checkmark-circle" size={15} color="#34d399" />
              <Text style={styles.bannerText}>{statusBanner}</Text>
              <Pressable onPress={() => setStatusBanner(null)} hitSlop={8}>
                <Ionicons name="close" size={14} color="#737373" />
              </Pressable>
            </View>
          )}

          {/* Search */}
          <View style={styles.searchWrap}>
            <Ionicons name="search" size={15} color="#737373" />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search by listing title or @username..."
              placeholderTextColor="#525252"
              style={styles.searchInput}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {searchQuery.length > 0 && (
              <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
                <Ionicons name="close-circle" size={15} color="#737373" />
              </Pressable>
            )}
          </View>

          {/* Filters */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
          >
            {(
              [
                { id: 'all', label: `ALL (${stats.totalPhotos})` },
                { id: 'active', label: `ACTIVE (${stats.totalPhotos - stats.soldPhotoCount})` },
                { id: 'sold', label: `SOLD (${stats.soldPhotoCount})` },
                { id: 'cloudinary', label: `CLOUDINARY (${stats.cloudinaryCount})` },
                { id: 'supabase', label: `SUPABASE (${stats.supabaseCount})` },
              ] as const
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <Pressable
                  key={tab.id}
                  onPress={() => setFilter(tab.id)}
                  style={[styles.filterPill, active && styles.filterPillActive]}
                >
                  <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {/* Bulk Action Controls */}
          <View style={styles.bulkRow}>
            <Pressable
              onPress={selectAllSold}
              disabled={stats.soldPhotoCount === 0}
              style={[styles.bulkUtilityBtn, stats.soldPhotoCount === 0 && { opacity: 0.4 }]}
            >
              <Ionicons name="pricetags-outline" size={12} color="#f59e0b" />
              <Text style={styles.bulkUtilityText}>SELECT SOLD ({stats.soldPhotoCount})</Text>
            </Pressable>

            <Pressable
              onPress={selectAllVisible}
              disabled={filteredPhotos.length === 0}
              style={[styles.bulkUtilityBtn, filteredPhotos.length === 0 && { opacity: 0.4 }]}
            >
              <Ionicons name="checkbox-outline" size={12} color="#e5e5e5" />
              <Text style={styles.bulkUtilityText}>SELECT VISIBLE</Text>
            </Pressable>

            {selectedKeys.size > 0 && (
              <Pressable onPress={clearSelection} style={styles.bulkUtilityBtn}>
                <Text style={styles.bulkUtilityText}>CLEAR ({selectedKeys.size})</Text>
              </Pressable>
            )}
          </View>

          {selectedKeys.size > 0 && (
            <Pressable
              onPress={handleBulkDelete}
              disabled={isMutating}
              style={[styles.bulkDeleteBtn, isMutating && { opacity: 0.6 }]}
            >
              {bulkDeleteMutation.isPending ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <>
                  <Ionicons name="trash" size={15} color="#fff" />
                  <Text style={styles.bulkDeleteBtnText}>
                    DELETE {selectedKeys.size} SELECTED PHOTO{selectedKeys.size === 1 ? '' : 'S'}
                  </Text>
                </>
              )}
            </Pressable>
          )}

          {/* Photo Grid */}
          {listingsLoading ? (
            <View style={styles.loadingWrap}>
              <ActivityIndicator size="large" color="#f59e0b" />
              <Text style={styles.loadingText}>SCANNING SWAP MEET PHOTOS...</Text>
            </View>
          ) : filteredPhotos.length === 0 ? (
            <View style={styles.emptyBox}>
              <Ionicons name="images-outline" size={32} color="#525252" />
              <Text style={styles.emptyTitle}>NO PHOTOS FOUND</Text>
              <Text style={styles.emptySub}>
                {stats.totalPhotos === 0
                  ? 'No users currently have uploaded photos on Swap Meet listings.'
                  : 'No photos match your current filter or search.'}
              </Text>
            </View>
          ) : (
            <View style={styles.grid}>
              {filteredPhotos.map((photo) => {
                const isSelected = selectedKeys.has(photo.key);
                const thumbUrl = getOptimizedListingImageUrl(photo.imageUrl, 400) || photo.imageUrl;

                return (
                  <View
                    key={photo.key}
                    style={[
                      styles.card,
                      { width: cardWidthPercent as any },
                      isSelected && styles.cardSelected,
                    ]}
                  >
                    <Pressable onPress={() => setPreviewPhoto(photo)} style={styles.thumbWrap}>
                      <Image
                        source={{ uri: thumbUrl }}
                        style={styles.thumbImage}
                        contentFit="cover"
                        transition={150}
                      />

                      {/* Checkbox overlay */}
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation();
                          toggleSelect(photo.key);
                        }}
                        hitSlop={8}
                        style={[styles.checkbox, isSelected && styles.checkboxSelected]}
                      >
                        {isSelected && <Ionicons name="checkmark" size={12} color="#000" />}
                      </Pressable>

                      {/* Badges */}
                      <View style={styles.badgeStack}>
                        <View
                          style={[
                            styles.badge,
                            photo.provider === 'cloudinary'
                              ? styles.badgeCloud
                              : styles.badgeSupa,
                          ]}
                        >
                          <Text style={styles.badgeText}>
                            {photo.provider === 'cloudinary'
                              ? 'CLD'
                              : photo.provider === 'supabase'
                              ? 'SB'
                              : 'EXT'}
                          </Text>
                        </View>
                        {photo.listingStatus === 'sold' && (
                          <View style={[styles.badge, styles.badgeSold]}>
                            <Text style={styles.badgeText}>SOLD</Text>
                          </View>
                        )}
                      </View>
                    </Pressable>

                    <View style={styles.cardBody}>
                      <Text style={styles.cardTitle} numberOfLines={1}>
                        {photo.listingTitle}
                      </Text>
                      <Text style={styles.cardMeta} numberOfLines={1}>
                        @{photo.sellerUsername} • {new Date(photo.listingCreatedAt).toLocaleDateString()}
                      </Text>

                      <View style={styles.cardActions}>
                        <Pressable
                          onPress={() => setPreviewPhoto(photo)}
                          style={styles.inspectBtn}
                        >
                          <Text style={styles.inspectBtnText}>INSPECT</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => handleDeleteSinglePhoto(photo)}
                          disabled={isMutating}
                          style={styles.deleteIconBtn}
                        >
                          <Ionicons name="trash-outline" size={13} color="#f87171" />
                        </Pressable>
                      </View>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>

      {/* Full-size Photo Preview & Moderation Modal */}
      <Modal
        visible={!!previewPhoto}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewPhoto(null)}
      >
        {previewPhoto && (
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.modalTitle} numberOfLines={1}>
                    {previewPhoto.listingTitle}
                  </Text>
                  <Text style={styles.modalSub}>
                    @{previewPhoto.sellerUsername} • {previewPhoto.listingStatus.toUpperCase()} •{' '}
                    {previewPhoto.provider.toUpperCase()}
                  </Text>
                </View>
                <Pressable onPress={() => setPreviewPhoto(null)} style={styles.modalCloseBtn}>
                  <Ionicons name="close" size={18} color="#fff" />
                </Pressable>
              </View>

              <View style={styles.modalImageWrap}>
                <Image
                  source={{ uri: previewPhoto.imageUrl }}
                  style={styles.modalImage}
                  contentFit="contain"
                />
              </View>

              <Text style={styles.modalUrlText} numberOfLines={2}>
                {previewPhoto.imageUrl}
              </Text>

              <View style={styles.modalActions}>
                <Pressable
                  onPress={() => handleDeleteSinglePhoto(previewPhoto)}
                  disabled={isMutating}
                  style={styles.modalDeletePhotoBtn}
                >
                  <Ionicons name="trash-outline" size={15} color="#fff" />
                  <Text style={styles.modalDeletePhotoText}>DELETE THIS PHOTO</Text>
                </Pressable>

                <Pressable
                  onPress={() => handleDeleteEntireListing(previewPhoto)}
                  disabled={isMutating}
                  style={styles.modalDeleteListingBtn}
                >
                  <Ionicons name="nuclear-outline" size={15} color="#f87171" />
                  <Text style={styles.modalDeleteListingText}>
                    DELETE LISTING ({previewPhoto.listingImageUrls.length} PHOTO
                    {previewPhoto.listingImageUrls.length === 1 ? '' : 'S'})
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        )}
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#0a0a0a',
  },
  centerScreen: {
    flex: 1,
    backgroundColor: '#0a0a0a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 110,
  },
  container: {
    maxWidth: 960,
    width: '100%',
    alignSelf: 'center',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  backBtn: {
    backgroundColor: '#0000FF',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 6,
  },
  backBtnText: {
    color: '#fff',
    fontFamily: 'VCR_OSD_MONO',
    fontSize: 10,
    fontWeight: 'bold',
    letterSpacing: 1.2,
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#262626',
    backgroundColor: '#141414',
  },
  refreshBtnText: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 10,
    fontWeight: 'bold',
  },
  pageTitle: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 15,
    fontWeight: 'bold',
    letterSpacing: 1.5,
  },
  pageSubtitle: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 10,
    marginTop: 4,
    marginBottom: 16,
  },
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  statCard: {
    flex: 1,
    minWidth: 110,
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: '#262626',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  statNumber: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 20,
    fontWeight: 'bold',
  },
  statLabel: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    marginTop: 4,
    letterSpacing: 0.8,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#052e16',
    borderWidth: 1,
    borderColor: '#166534',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 12,
  },
  bannerText: {
    flex: 1,
    color: '#bbf7d0',
    fontFamily: 'SpaceMono',
    fontSize: 10,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: '#262626',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 12,
  },
  searchInput: {
    flex: 1,
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 12,
    paddingVertical: 2,
  },
  filterRow: {
    gap: 8,
    paddingBottom: 12,
  },
  filterPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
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
    fontSize: 10,
    fontWeight: 'bold',
  },
  filterPillTextActive: {
    color: '#000',
  },
  bulkRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  bulkUtilityBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: '#171717',
    borderWidth: 1,
    borderColor: '#2e2e2e',
  },
  bulkUtilityText: {
    color: '#e5e5e5',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
  },
  bulkDeleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#b91c1c',
    borderWidth: 1,
    borderColor: '#ef4444',
    borderRadius: 10,
    paddingVertical: 12,
    marginBottom: 14,
  },
  bulkDeleteBtnText: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 11,
    fontWeight: 'bold',
    letterSpacing: 1,
  },
  loadingWrap: {
    paddingVertical: 60,
    alignItems: 'center',
    gap: 12,
  },
  loadingText: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 10,
  },
  emptyBox: {
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: '#262626',
    borderRadius: 12,
    padding: 36,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    color: '#e5e5e5',
    fontFamily: 'SpaceMono',
    fontSize: 12,
    fontWeight: 'bold',
  },
  emptySub: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 10,
    textAlign: 'center',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  card: {
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: '#262626',
    borderRadius: 10,
    overflow: 'hidden',
  },
  cardSelected: {
    borderColor: '#f59e0b',
    borderWidth: 2,
  },
  thumbWrap: {
    width: '100%',
    aspectRatio: 1,
    backgroundColor: '#000',
    position: 'relative',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  checkbox: {
    position: 'absolute',
    top: 8,
    left: 8,
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#fff',
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxSelected: {
    backgroundColor: '#f59e0b',
    borderColor: '#f59e0b',
  },
  badgeStack: {
    position: 'absolute',
    top: 8,
    right: 8,
    gap: 4,
    alignItems: 'flex-end',
  },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  badgeCloud: {
    backgroundColor: 'rgba(37, 99, 235, 0.9)',
  },
  badgeSupa: {
    backgroundColor: 'rgba(5, 150, 105, 0.9)',
  },
  badgeSold: {
    backgroundColor: 'rgba(185, 28, 28, 0.92)',
  },
  badgeText: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: 'bold',
  },
  cardBody: {
    padding: 8,
  },
  cardTitle: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 10,
    fontWeight: 'bold',
  },
  cardMeta: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    marginTop: 2,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
  },
  inspectBtn: {
    flex: 1,
    backgroundColor: '#1f1f1f',
    borderWidth: 1,
    borderColor: '#333',
    borderRadius: 6,
    paddingVertical: 5,
    alignItems: 'center',
  },
  inspectBtnText: {
    color: '#d4d4d4',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
  },
  deleteIconBtn: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: '#1f1212',
    borderWidth: 1,
    borderColor: '#7f1d1d',
    alignItems: 'center',
    justifyContent: 'center',
  },
  restrictedBox: {
    backgroundColor: '#141414',
    borderWidth: 1,
    borderColor: '#262626',
    borderRadius: 12,
    padding: 28,
    alignItems: 'center',
    gap: 10,
    marginTop: 24,
  },
  restrictedTitle: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 14,
    fontWeight: 'bold',
  },
  restrictedBody: {
    color: '#a3a3a3',
    fontFamily: 'SpaceMono',
    fontSize: 11,
    textAlign: 'center',
    lineHeight: 18,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.88)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 520,
    backgroundColor: '#121212',
    borderWidth: 1,
    borderColor: '#2a2a2a',
    borderRadius: 14,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#262626',
  },
  modalTitle: {
    color: '#f59e0b',
    fontFamily: 'SpaceMono',
    fontSize: 12,
    fontWeight: 'bold',
  },
  modalSub: {
    color: '#737373',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    marginTop: 2,
  },
  modalCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#262626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalImageWrap: {
    width: '100%',
    height: 320,
    backgroundColor: '#000',
  },
  modalImage: {
    width: '100%',
    height: '100%',
  },
  modalUrlText: {
    color: '#525252',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  modalActions: {
    padding: 14,
    gap: 8,
  },
  modalDeletePhotoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#b91c1c',
    borderRadius: 8,
    paddingVertical: 11,
  },
  modalDeletePhotoText: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 11,
    fontWeight: 'bold',
  },
  modalDeleteListingBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#1c1212',
    borderWidth: 1,
    borderColor: '#7f1d1d',
    borderRadius: 8,
    paddingVertical: 10,
  },
  modalDeleteListingText: {
    color: '#f87171',
    fontFamily: 'SpaceMono',
    fontSize: 10,
    fontWeight: 'bold',
  },
});
