import React from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';

interface WindyMapEmbedProps {
  url: string;
  style?: StyleProp<ViewStyle>;
  onError?: () => void;
}

export function WindyMapEmbed({ url, style, onError }: WindyMapEmbedProps) {
  return (
    <View style={[{ flex: 1, width: '100%', height: '100%' }, style]}>
      <iframe
        src={url}
        title="Windy.com Live Map"
        style={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
        loading="lazy"
        referrerPolicy="no-referrer-when-downgrade"
        allow="geolocation; fullscreen"
        onError={onError}
        allowFullScreen
      />
    </View>
  );
}
