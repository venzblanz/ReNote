import { ImageSourcePropType } from 'react-native';

export const BRAND_ASSETS = {
  mascotPeeking: require('../assets/images/renote_lotus_mascot_peeking.png'),
  mascotPeekingRed: require('../assets/images/renote_lotus_mascot_peeking_red.png'),
  mascotWink: require('../assets/images/renote_lotus_mascot_wink.png'),
  lotusBadge: require('../assets/images/renote_lotus_badge.png'),
};

export const AVATAR_MAP: Record<string, ImageSourcePropType> = {
  '202156.png': require('../assets/avatars/202156.png'),
  '365483.png': require('../assets/avatars/365483.png'),
  '367476.jpeg': require('../assets/avatars/367476.jpeg'),
  '371396.png': require('../assets/avatars/371396.png'),
  '375205.png': require('../assets/avatars/375205.png'),
  '375210.png': require('../assets/avatars/375210.png'),
  '375214.png': require('../assets/avatars/375214.png'),
  '375218.png': require('../assets/avatars/375218.png'),
  '375364.png': require('../assets/avatars/375364.png'),
  '377617.png': require('../assets/avatars/377617.png'),
  '378290.jpg': require('../assets/avatars/378290.jpg'),
  '378408.jpg': require('../assets/avatars/378408.jpg'),
};

export const AVAILABLE_AVATARS = Object.keys(AVATAR_MAP);
export const DEFAULT_AVATAR = '202156.png';

export function getAvatarSource(filename?: string | null): ImageSourcePropType {
  if (filename && AVATAR_MAP[filename]) {
    return AVATAR_MAP[filename];
  }
  return AVATAR_MAP[DEFAULT_AVATAR];
}
