import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { FONTS, formatTypeBadge, getTheme } from '../theme/tokens';
import { HydratedLog, ViewMode } from '../types';
import { CheckIcon, StarIcon } from './Icons';

interface MediaCardProps {
  log: HydratedLog;
  viewMode: ViewMode;
  cardWidth: number;
  incognito?: boolean;
  isNew?: boolean;
  selectable?: boolean;
  selected?: boolean;
  onPress: () => void;
}

export const MediaCard = React.memo(function MediaCard({
  log,
  viewMode,
  cardWidth,
  incognito = false,
  isNew = false,
  selectable = false,
  selected = false,
  onPress,
}: MediaCardProps) {
  const theme = getTheme(incognito);
  const { media } = log;

  if (viewMode === 'list-text') {
    return (
      <Pressable
        unstable_pressDelay={0}
        style={({ pressed }) => [
          styles.textRow,
          { borderBottomColor: theme.border },
          selected && { backgroundColor: theme.accentSoft },
          pressed && { opacity: 0.72 },
        ]}
        onPress={onPress}
      >
        {selectable && (
          <View style={[styles.checkbox, selected && { backgroundColor: theme.accent, borderColor: theme.accent }]}>
            {selected && <CheckIcon size={12} color="#fff" />}
          </View>
        )}
        <View style={styles.rowMain}>
          <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
            {media.media_title}
          </Text>
          <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
            {formatTypeBadge(media.media_type)} · {log.status}
          </Text>
        </View>
        {log.personal_rate ? (
          <View style={styles.rateInline}>
            <StarIcon size={12} color={theme.accentText} />
            <Text style={[styles.rateText, { color: theme.accentText }]}>{log.personal_rate}</Text>
          </View>
        ) : null}
      </Pressable>
    );
  }

  if (viewMode === 'list-img' || viewMode === 'compact') {
    const thumbW = viewMode === 'compact' ? 50 : 34;
    const thumbH = viewMode === 'compact' ? 70 : 46;
    return (
      <Pressable
        unstable_pressDelay={0}
        style={({ pressed }) => [
          styles.imgRow,
          { borderBottomColor: theme.border },
          selected && { backgroundColor: theme.accentSoft },
          pressed && { opacity: 0.72 },
        ]}
        onPress={onPress}
      >
        {selectable && (
          <View style={[styles.checkbox, selected && { backgroundColor: theme.accent, borderColor: theme.accent }]}>
            {selected && <CheckIcon size={12} color="#fff" />}
          </View>
        )}
        <View style={[styles.thumbBox, { width: thumbW, height: thumbH, backgroundColor: theme.surface2 }]}>
          {media.media_image ? (
            <Image
              source={{ uri: media.media_image }}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={120}
            />
          ) : null}
        </View>
        <View style={styles.rowMain}>
          <View style={styles.rowTitleLine}>
            <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={viewMode === 'compact' ? 2 : 1}>
              {media.media_title}
            </Text>
            {isNew && (
              <View style={styles.newBadgeInline}>
                <Text style={styles.newBadgeText}>NEW</Text>
              </View>
            )}
          </View>
          <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
            {formatTypeBadge(media.media_type)} · {log.status}
            {log.rewatch_count > 0 ? ` · ${log.rewatch_count}x` : ''}
          </Text>
        </View>
        {log.personal_rate ? (
          <View style={styles.rateInline}>
            <StarIcon size={13} color={theme.accentText} />
            <Text style={[styles.rateText, { color: theme.accentText }]}>{log.personal_rate}/5</Text>
          </View>
        ) : null}
      </Pressable>
    );
  }

  // Default 3-per-width Poster Grid (1:1 match to web mobile)
  const posterHeight = Math.round(cardWidth * 1.46);
  return (
    <Pressable
      unstable_pressDelay={0}
      style={({ pressed }) => [
        styles.gridCard,
        {
          width: cardWidth,
          borderColor: selected ? theme.accent : 'transparent',
          borderWidth: selected ? 2 : 0,
        },
        pressed && { opacity: 0.75 },
      ]}
      onPress={onPress}
    >
      <View
        style={[
          styles.posterBox,
          {
            width: cardWidth,
            height: posterHeight,
            backgroundColor: theme.surface2,
            borderColor: theme.border,
          },
        ]}
      >
        {media.media_image ? (
          <Image
            source={{ uri: media.media_image }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={150}
          />
        ) : (
          <View style={styles.placeholderWrap}>
            <Text style={styles.placeholderText} numberOfLines={3}>
              {media.media_title}
            </Text>
          </View>
        )}

        <View style={styles.typeTag}>
          <Text style={styles.typeTagText}>{formatTypeBadge(media.media_type)}</Text>
        </View>

        {isNew && (
          <View style={styles.newBadge}>
            <Text style={styles.newBadgeText}>NEW</Text>
          </View>
        )}

        {selectable && (
          <View
            style={[
              styles.selectOverlay,
              selected && { backgroundColor: theme.accent, borderColor: theme.accent },
            ]}
          >
            {selected && <CheckIcon size={12} color="#fff" />}
          </View>
        )}
      </View>

      <Text style={[styles.gridTitle, { color: theme.text }]} numberOfLines={2}>
        {media.media_title}
      </Text>
      <View style={styles.gridMeta}>
        <Text style={[styles.gridStatus, { color: theme.textMuted }]} numberOfLines={1}>
          {log.status}
        </Text>
        {log.personal_rate ? (
          <View style={styles.rateMini}>
            <StarIcon size={10} color={theme.accentText} />
            <Text style={[styles.rateMiniText, { color: theme.accentText }]}>{log.personal_rate}</Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  gridCard: {
    borderRadius: 11,
  },
  posterBox: {
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    position: 'relative',
  },
  placeholderWrap: {
    flex: 1,
    padding: 8,
    justifyContent: 'flex-end',
    backgroundColor: '#19142A',
  },
  placeholderText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 11,
    color: '#D8CCFF',
  },
  typeTag: {
    position: 'absolute',
    top: 6,
    left: 6,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 5,
    backgroundColor: 'rgba(9, 9, 13, 0.84)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  typeTagText: {
    fontFamily: FONTS.bodyBold,
    fontSize: 8.5,
    letterSpacing: 0.4,
    color: '#F5F3FF',
  },
  newBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    backgroundColor: '#FFFFFF',
  },
  newBadgeInline: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
    backgroundColor: '#FFFFFF',
    marginLeft: 6,
  },
  newBadgeText: {
    fontFamily: FONTS.bodyBold,
    fontSize: 8.5,
    letterSpacing: 0.4,
    color: '#2B2438',
  },
  selectOverlay: {
    position: 'absolute',
    bottom: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 7,
    backgroundColor: 'rgba(9,9,13,0.85)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridTitle: {
    marginTop: 6,
    fontFamily: FONTS.display,
    fontSize: 12.5,
    lineHeight: 16,
  },
  gridMeta: {
    marginTop: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  gridStatus: {
    fontFamily: FONTS.body,
    fontSize: 10.5,
    flex: 1,
  },
  rateMini: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  rateMiniText: {
    fontFamily: FONTS.bodyBold,
    fontSize: 10.5,
  },
  imgRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  textRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  thumbBox: {
    borderRadius: 7,
    overflow: 'hidden',
    flexShrink: 0,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  rowTitle: {
    fontFamily: FONTS.display,
    fontSize: 14,
    flexShrink: 1,
  },
  rowSub: {
    fontFamily: FONTS.body,
    fontSize: 12,
  },
  rateInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  rateText: {
    fontFamily: FONTS.bodyBold,
    fontSize: 12,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
