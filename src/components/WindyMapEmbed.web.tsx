import React, { useEffect } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import { Colors } from '../theme/colors';

interface WindyMapEmbedProps {
  url: string;
  style?: StyleProp<ViewStyle>;
  onError?: () => void;
}

export function WindyMapEmbed({ url, style, onError }: WindyMapEmbedProps) {
  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      onError?.();
    }
    if (typeof window === 'undefined') return;
    const handleOffline = () => onError?.();
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('offline', handleOffline);
    };
  }, [onError]);

  return (
    <View style={[{ flex: 1, width: '100%', height: '100%', backgroundColor: Colors.bg }, style]}>
      <iframe
        key={url}
        src={url}
        title="Windy.com Live Map"
        style={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
        referrerPolicy="no-referrer-when-downgrade"
        allow="geolocation; fullscreen"
        onError={onError}
        allowFullScreen
      />
    </View>
  );
}
