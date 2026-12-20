import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSound } from '@/context/SoundContext';
import { useMarketplaceListings } from '@/hooks/useMarketplace';
import {
  FORMAT_COLORS,
  PLATFORM_META,
  formatListingPrice,
  getListingPrimaryImage,
} from '@/lib/marketplace';

interface UserSwapMeetCarouselProps {
  userId?: string | null;
  username?: string | null;
  isOwnProfile?: boolean;
  onSeeFullList?: () => void;
}

const MAX_CAROUSEL_ITEMS = 12;

export function UserSwapMeetCarousel({
  userId,
  username,
  isOwnProfile = false,
  onSeeFullList,
}: UserSwapMeetCarouselProps) {
  const router = useRouter();
  const { playSound } = useSound();

  const { data: listings = [], isLoading } = useMarketplaceListings({
    userId: userId || undefined,
    enabled: !!userId,
  });

  if (isLoading || !listings.length) return null;

  const displayListings = listings.slice(0, MAX_CAROUSEL_ITEMS);
  const sellerLabel = username || listings[0]?.profiles?.username || 'member';

  const handleOpenFullList = () => {
    playSound('click');
    if (onSeeFullList) {
      onSeeFullList();
      return;
    }
    router.push({
      pathname: '/swap-meet',
      params: {
        sellerId: userId || '',
        sellerName: sellerLabel,
      },
    } as any);
  };

  const handleOpenListing = (listingId: string) => {
    playSound('click');
    router.push({
      pathname: '/swap-meet',
      params: {
        listingId,
        sellerId: userId || '',
        sellerName: sellerLabel,
      },
    } as any);
  };

  return (
    <View style={styles.wrapper}>
      <View style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View style={styles.headerTitleRow}>
              <View style={styles.liveTag}>
                <Text style={styles.liveTagText}>SWAP MEET</Text>
              </View>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {isOwnProfile ? 'MY AVAILABLE LISTINGS' : `@${sellerLabel}'S LISTINGS`}
              </Text>
            </View>
            <Text style={styles.headerSub}>
              {listings.length} {listings.length === 1 ? 'ITEM' : 'ITEMS'} FOR SALE OR TRADE
            </Text>
          </View>

          <Pressable onPress={handleOpenFullList} style={styles.seeAllBtn}>
            <Text style={styles.seeAllBtnText}>SEE FULL LIST ({listings.length})</Text>
            <Ionicons name="arrow-forward" size={11} color="#000" />
          </Pressable>
        </View>

        {/* Horizontal Carousel */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.carouselContent}
        >
          {displayListings.map((item) => {
            const imgUrl = getListingPrimaryImage(item, 'w300');
            const platInfo = item.platform ? PLATFORM_META[item.platform] : null;
            const formatColor = FORMAT_COLORS[item.format] || '#f59e0b';

            return (
              <Pressable
                key={item.id}
                onPress={() => handleOpenListing(item.id)}
                style={styles.card}
              >
                <View style={styles.posterWrap}>
                  {imgUrl ? (
                    <Image
                      source={{ uri: imgUrl }}
                      style={styles.posterImage}
                      contentFit="cover"
                      transition={150}
                    />
                  ) : (
                    <View style={styles.posterFallback}>
                      <Ionicons name="videocam-outline" size={22} color="#6b5638" />
                      <Text style={styles.posterFallbackText} numberOfLines={2}>
                        {item.title}
                      </Text>
                    </View>
                  )}

                  {/* Top-left format & trade chips */}
                  <View style={styles.topBadges}>
                    <View style={[styles.formatPill, { backgroundColor: formatColor }]}>
                      <Text style={styles.formatPillText}>
                        {item.format === 'BluRay' ? 'BLU-RAY' : item.format.toUpperCase()}
                      </Text>
                    </View>
                    {item.for_trade && (
                      <View style={styles.tradePill}>
                        <Text style={styles.tradePillText}>TRADE</Text>
                      </View>
                    )}
                  </View>

                  {/* Bottom-right bold eye-grabbing price tag */}
                  {item.for_sale && item.price !== null && (
                    <View style={styles.priceBadge}>
                      <Text style={styles.priceBadgeText}>
                        {formatListingPrice(item.price)}
                      </Text>
                    </View>
                  )}
                </View>

                <View style={styles.cardFooter}>
                  <Text style={styles.cardTitle} numberOfLines={2}>
                    {item.title}
                  </Text>
                  {platInfo && (
                    <Text style={[styles.platformText, { color: platInfo.color }]} numberOfLines={1}>
                      via {platInfo.shortLabel}
                    </Text>
                  )}
                </View>
              </Pressable>
            );
          })}

          {/* Trailing "See Full List" Card */}
          <Pressable onPress={handleOpenFullList} style={styles.viewAllCard}>
            <View style={styles.viewAllIconCircle}>
              <Ionicons name="pricetags" size={22} color="#f59e0b" />
            </View>
            <Text style={styles.viewAllTitle}>SEE FULL LIST</Text>
            <Text style={styles.viewAllSub}>
              ALL {listings.length} {listings.length === 1 ? 'ITEM' : 'ITEMS'}
            </Text>
            <Ionicons name="arrow-forward-circle" size={20} color="#f59e0b" style={{ marginTop: 6 }} />
          </Pressable>
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    maxWidth: 1280,
    alignSelf: 'center',
    paddingHorizontal: 16,
    marginTop: 18,
    marginBottom: 8,
  },
  container: {
    backgroundColor: '#171107',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#f59e0b88',
    borderTopWidth: 4,
    borderTopColor: '#f59e0b',
    paddingVertical: 14,
    shadowColor: '#f59e0b',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 12,
    elevation: 6,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    marginBottom: 12,
    gap: 10,
  },
  headerLeft: {
    flex: 1,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  liveTag: {
    backgroundColor: '#f59e0b',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  liveTagText: {
    color: '#000',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  headerTitle: {
    color: '#fbbf24',
    fontFamily: 'SpaceMono',
    fontSize: 11,
    fontWeight: 'bold',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  headerSub: {
    color: '#a89270',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    marginTop: 3,
  },
  seeAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#f59e0b',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  seeAllBtnText: {
    color: '#000',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: '900',
  },
  carouselContent: {
    paddingHorizontal: 14,
    gap: 12,
  },
  card: {
    width: 132,
    backgroundColor: '#22190c',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#3d2e16',
    overflow: 'hidden',
  },
  posterWrap: {
    width: '100%',
    height: 150,
    backgroundColor: '#0e0b06',
    position: 'relative',
  },
  posterImage: {
    width: '100%',
    height: '100%',
  },
  posterFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
  },
  posterFallbackText: {
    color: '#a89270',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    textAlign: 'center',
    marginTop: 6,
  },
  topBadges: {
    position: 'absolute',
    top: 6,
    left: 6,
    flexDirection: 'row',
    gap: 4,
    flexWrap: 'wrap',
  },
  formatPill: {
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
  },
  formatPillText: {
    color: '#000',
    fontFamily: 'SpaceMono',
    fontSize: 7,
    fontWeight: '900',
  },
  tradePill: {
    backgroundColor: '#2563eb',
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
  },
  tradePillText: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 7,
    fontWeight: 'bold',
  },
  priceBadge: {
    position: 'absolute',
    bottom: 6,
    right: 6,
    backgroundColor: '#10b981',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#6ee7b7',
    shadowColor: '#10b981',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.45,
    shadowRadius: 5,
    elevation: 4,
  },
  priceBadgeText: {
    color: '#000',
    fontFamily: 'SpaceMono',
    fontSize: 13,
    fontWeight: '900',
  },
  cardFooter: {
    padding: 8,
    gap: 3,
  },
  cardTitle: {
    color: '#fff',
    fontFamily: 'SpaceMono',
    fontSize: 9,
    fontWeight: 'bold',
    lineHeight: 13,
  },
  platformText: {
    fontFamily: 'SpaceMono',
    fontSize: 7,
    fontWeight: 'bold',
  },
  viewAllCard: {
    width: 120,
    minHeight: 196,
    backgroundColor: '#22190c',
    borderRadius: 10,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#f59e0b88',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  viewAllIconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  viewAllTitle: {
    color: '#fbbf24',
    fontFamily: 'SpaceMono',
    fontSize: 10,
    fontWeight: '900',
    textAlign: 'center',
  },
  viewAllSub: {
    color: '#a89270',
    fontFamily: 'SpaceMono',
    fontSize: 8,
    marginTop: 2,
    textAlign: 'center',
  },
});
