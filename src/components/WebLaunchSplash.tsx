import React, { useEffect, useState } from 'react';
import { Image, Platform, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../theme/colors';

const SPLASH_CSS = `
@keyframes tlLogoSwell {
  0% { transform: translateY(22px) scale(0.9); opacity: 0; }
  55% { transform: translateY(-3px) scale(1.02); opacity: 1; }
  100% { transform: translateY(0px) scale(1); opacity: 1; }
}
@keyframes tlBassGlide {
  0% { transform: translate(-52px, 14px) scale(0.92); opacity: 0; }
  22% { opacity: 0.42; }
  68% { transform: translate(12px, -4px) scale(1); opacity: 0.36; }
  100% { transform: translate(34px, -10px) scale(1.03); opacity: 0; }
}
@keyframes tlHookPathShimmer {
  0%, 14% { stroke-dashoffset: 26; opacity: 0; }
  22% { opacity: 1; }
  66% { stroke-dashoffset: -105; opacity: 0.95; }
  74%, 100% { stroke-dashoffset: -105; opacity: 0; }
}
@keyframes tlHookSparkle {
  0%, 52% { transform: scale(0.1) rotate(0deg); opacity: 0; }
  70% { transform: scale(1.4) rotate(28deg); opacity: 1; }
  88%, 100% { transform: scale(1.1) rotate(45deg); opacity: 0.98; }
}
@keyframes tlTitleReveal {
  0%, 20% { transform: translateY(10px); opacity: 0; }
  100% { transform: translateY(0px); opacity: 1; }
}
@keyframes tlSplashZoomFade {
  0%, 72% { transform: scale(1); opacity: 1; }
  100% { transform: scale(1.42); opacity: 0; }
}
.tl-splash-stage {
  animation: tlSplashZoomFade 3.75s cubic-bezier(0.4, 0, 0.2, 1) forwards;
}
.tl-logo-swell {
  animation: tlLogoSwell 1.45s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
.tl-bass-silhouette {
  opacity: 0;
  animation: tlBassGlide 2.7s cubic-bezier(0.25, 0.8, 0.35, 1) 0.25s forwards;
}
.tl-hook-glint-path {
  opacity: 0;
  animation: tlHookPathShimmer 2.6s ease-in-out forwards;
}
.tl-hook-sparkle {
  opacity: 0;
  animation: tlHookSparkle 3.3s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
.tl-brand-text {
  opacity: 0;
  animation: tlTitleReveal 0.95s ease-out 0.45s forwards;
}
.tl-logo-mask {
  -webkit-mask-image: radial-gradient(circle, #000 58%, transparent 86%);
  mask-image: radial-gradient(circle, #000 58%, transparent 86%);
}
.tl-bass-mask {
  -webkit-mask-image: radial-gradient(circle, #000 48%, transparent 76%);
  mask-image: radial-gradient(circle, #000 48%, transparent 76%);
}
`;

export function WebLaunchSplash() {
  const [visible, setVisible] = useState(Platform.OS === 'web');
  const [fadingOut, setFadingOut] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;

    if (!document.getElementById('tideline-splash-css')) {
      const style = document.createElement('style');
      style.id = 'tideline-splash-css';
      style.textContent = SPLASH_CSS;
      document.head.appendChild(style);
    }

    const fadeTimer = setTimeout(() => setFadingOut(true), 2700);
    const doneTimer = setTimeout(() => setVisible(false), 3800);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, []);

  if (Platform.OS !== 'web' || !visible) return null;

  return (
    <View
      pointerEvents={fadingOut ? 'none' : 'auto'}
      style={styles.overlay}
      // @ts-expect-error web className for CSS keyframe animation
      className="tl-splash-stage"
    >
      <View style={styles.emblemBox}>
        {/* Subtle Striped Bass Silhouette Gliding Beneath the Wave */}
        <svg
          viewBox="0 0 220 220"
          className="tl-bass-mask"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            overflow: 'hidden',
            pointerEvents: 'none',
          }}
        >
          <g className="tl-bass-silhouette">
            <path
              d="M 48 164 L 28 154 L 36 165 L 27 177 L 49 169 C 68 175, 96 175, 122 169 C 138 165, 152 158, 162 150 C 150 144, 136 141, 120 141 C 106 135, 94 134, 84 142 C 72 146, 58 154, 48 164 Z"
              fill="#2EC4B6"
              opacity={0.32}
            />
          </g>
        </svg>

        {/* Exact TideLine Logo + Hook-Only Shimmer + Star Shine */}
        <View
          style={styles.logoSwellWrap}
          // @ts-expect-error web className for CSS keyframe animation
          className="tl-logo-swell"
        >
          <Image
            source={require('../../assets/icon.png')}
            style={styles.logoImg}
            resizeMode="contain"
            // @ts-expect-error web className for radial mask
            className="tl-logo-mask"
          />
          <svg
            viewBox="0 0 205 205"
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              pointerEvents: 'none',
            }}
          >
            <defs>
              <linearGradient id="tlHookGlintGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#FFB703" stopOpacity={0} />
                <stop offset="50%" stopColor="#FFF8DC" stopOpacity={0.95} />
                <stop offset="100%" stopColor="#FFFFFF" stopOpacity={0} />
              </linearGradient>
            </defs>
            <path
              className="tl-hook-glint-path"
              d="M 54 96 C 68 70, 96 66, 114 84 C 128 98, 146 84, 138 66 C 133 56, 122 50, 114 48"
              fill="none"
              stroke="url(#tlHookGlintGrad)"
              strokeWidth={7}
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray="26 200"
              strokeDashoffset={26}
              style={{ filter: 'drop-shadow(0 0 6px rgba(255, 240, 180, 0.9))' }}
            />
          </svg>
          <svg
            viewBox="0 0 40 40"
            className="tl-hook-sparkle"
            style={{
              position: 'absolute',
              width: 36,
              height: 36,
              top: 30,
              left: 96,
              pointerEvents: 'none',
              filter: 'drop-shadow(0 0 9px rgba(255, 220, 110, 0.98))',
            }}
          >
            <path
              d="M20 2 L23.5 16.5 L38 20 L23.5 23.5 L20 38 L16.5 23.5 L2 20 L16.5 16.5 Z"
              fill="#FFF8DC"
            />
            <circle cx={20} cy={20} r={4.5} fill="#FFB703" opacity={0.9} />
          </svg>
        </View>
      </View>

      <View
        style={styles.brandWrap}
        // @ts-expect-error web className for CSS keyframe animation
        className="tl-brand-text"
      >
        <Text style={styles.title}>TideLine</Text>
        <Text style={styles.sub}>Long Island Sound Fishing</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: Colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
    paddingHorizontal: 24,
  },
  emblemBox: {
    width: 220,
    height: 220,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  logoSwellWrap: {
    width: 205,
    height: 205,
    borderRadius: 42,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  logoImg: {
    width: 205,
    height: 205,
  },
  brandWrap: {
    alignItems: 'center',
    marginTop: -4,
    gap: 2,
  },
  title: {
    color: Colors.text,
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  sub: {
    color: Colors.primary,
    fontSize: 13,
    fontWeight: '700',
  },
});
