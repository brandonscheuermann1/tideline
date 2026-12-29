import React from 'react';
import { StyleProp, ViewStyle } from 'react-native';
import { WebView } from 'react-native-webview';

interface WindyMapEmbedProps {
  url: string;
  style?: StyleProp<ViewStyle>;
  onError?: () => void;
}

export function WindyMapEmbed({ url, style, onError }: WindyMapEmbedProps) {
  return (
    <WebView
      source={{ uri: url }}
      style={style}
      javaScriptEnabled
      domStorageEnabled
      startInLoadingState
      onError={onError}
      onHttpError={onError}
    />
  );
}
