import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export interface ResponsiveMetrics {
  width: number;
  height: number;
  isCompactPhone: boolean;
  isTablet: boolean;
  isLandscape: boolean;
  gutter: number;
  gridGap: number;
  gridColumns: number;
  cardWidth: number;
  maxContentWidth: number;
  topHeaderHeight: number;
  bottomDockInset: number;
  insets: { top: number; bottom: number; left: number; right: number };
}

export function useResponsive(): ResponsiveMetrics {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const isCompactPhone = width < 375;
  const isTablet = width >= 680;
  const isLandscape = width > height;

  const gutter = isTablet ? 28 : isCompactPhone ? 12 : 16;
  const gridGap = isTablet ? 14 : isCompactPhone ? 8 : 10;

  // Strictly 3 titles per width on ALL phone screen sizes (matching ReNote web mobile 1:1),
  // scaling up cleanly to 4–6 columns on foldables and iPads/Android tablets.
  let gridColumns = 3;
  if (width >= 1024) gridColumns = 6;
  else if (width >= 820) gridColumns = 5;
  else if (width >= 600) gridColumns = 4;

  const maxContentWidth = Math.min(width, 1280);
  const usableWidth = maxContentWidth - gutter * 2 - gridGap * (gridColumns - 1);
  const cardWidth = Math.floor(usableWidth / gridColumns);

  const topHeaderHeight = (isTablet ? 68 : 60) + insets.top;
  const bottomDockInset = 94 + Math.max(insets.bottom, 8);

  return {
    width,
    height,
    isCompactPhone,
    isTablet,
    isLandscape,
    gutter,
    gridGap,
    gridColumns,
    cardWidth,
    maxContentWidth,
    topHeaderHeight,
    bottomDockInset,
    insets,
  };
}
