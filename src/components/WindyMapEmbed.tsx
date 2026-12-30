import React from 'react';
import { ActivityIndicator, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { WebView } from 'react-native-webview';
import { Colors } from '../theme/colors';

interface WindyMapEmbedProps {
  url: string;
  style?: StyleProp<ViewStyle>;
  onError?: () => void;
}

export function WindyMapEmbed({ url, style, onError }: WindyMapEmbedProps) {
  return (
    <WebView
      key={url}
      source={{ uri: url }}
      style={[styles.webview, style]}
      containerStyle={styles.container}
      javaScriptEnabled
      domStorageEnabled
      startInLoadingState
      nestedScrollEnabled
      bounces={false}
      overScrollMode="never"
      setSupportMultipleWindows={false}
      renderLoading={() => (
        <View style={styles.loading}>
          <ActivityIndicator size="small" color={Colors.primary} />
        </View>
      )}
      onError={onError}
      onHttpError={onError}
      onContentProcessDidTerminate={onError}
    />
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.bg,
  },
  webview: {
    flex: 1,
    backgroundColor: Colors.bg,
  },
  loading: {
    ...StyleSheet.absoluteFill,
    backgroundColor: Colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
