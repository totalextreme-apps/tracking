import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SwapMeetView } from '@/components/SwapMeetView';

export default function SwapMeetScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    listingId?: string;
    sellerId?: string;
    sellerName?: string;
  }>();

  const [selectedSwapTitleKey, setSelectedSwapTitleKey] = useState<string | null>(
    typeof params.listingId === 'string' ? params.listingId : null
  );

  useEffect(() => {
    if (typeof params.listingId === 'string' && params.listingId.length > 0) {
      setSelectedSwapTitleKey(params.listingId);
    }
  }, [params.listingId]);

  return (
    <View style={{ flex: 1, backgroundColor: '#0a0a0a', paddingBottom: 80 }}>
      <SwapMeetView
        selectedSwapTitleKey={selectedSwapTitleKey}
        setSelectedSwapTitleKey={setSelectedSwapTitleKey}
        sellerId={typeof params.sellerId === 'string' ? params.sellerId : null}
        sellerName={typeof params.sellerName === 'string' ? params.sellerName : null}
        onClearSeller={() => {
          router.setParams({ sellerId: '', sellerName: '' } as any);
        }}
      />
    </View>
  );
}
