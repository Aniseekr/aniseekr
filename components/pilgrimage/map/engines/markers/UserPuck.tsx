// User-location puck for the MapLibre engine. Seekr's face IS the location
// dot: a round avatar with a location-blue ring, centred on the exact fix, over
// a soft accuracy-style halo. It is round and blue so it never reads as one more
// spot balloon. The heading cone shows only in compass mode (heading != null)
// and fans out from the centre with the device heading pushed via `setHeading`.
import { memo } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Shadow } from '../../../../../constants/DesignSystem';

const USER_BLUE = '#4285F4';
const CHROME = '#FFFFFF';
const SEEKR_AVATAR = require('../../../../../assets/seekr/puck.webp');

const AVATAR = 34;
const RING = 3;
const HALO = 56;
const CONE_LENGTH = 44;
const CONE_HALF_WIDTH = 20;
const BOX = CONE_LENGTH * 2;

export interface UserPuckProps {
  /** Device heading in degrees, or null to hide the cone (follow, not compass). */
  heading?: number | null;
}

function UserPuckImpl({ heading }: UserPuckProps) {
  return (
    <View style={styles.box} pointerEvents="none">
      <View style={styles.halo} />
      {heading != null ? (
        <View
          accessibilityLabel="heading-cone"
          style={[styles.cone, { transform: [{ rotate: `${heading}deg` }] }]}>
          <View style={styles.coneTriangle} />
        </View>
      ) : null}
      <View style={styles.avatar}>
        <Image source={SEEKR_AVATAR} style={styles.avatarImage} resizeMode="cover" />
      </View>
    </View>
  );
}

export const UserPuck = memo(UserPuckImpl);

const styles = StyleSheet.create({
  box: { width: BOX, height: BOX, alignItems: 'center', justifyContent: 'center' },
  halo: {
    position: 'absolute',
    width: HALO,
    height: HALO,
    borderRadius: HALO / 2,
    backgroundColor: 'rgba(66, 133, 244, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(66, 133, 244, 0.4)',
  },
  // The beam fills the top half of a box centred on the fix, so rotating the
  // box swings the beam around the exact location.
  cone: {
    position: 'absolute',
    width: CONE_HALF_WIDTH * 2,
    height: CONE_LENGTH * 2,
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  coneTriangle: {
    width: 0,
    height: 0,
    borderLeftWidth: CONE_HALF_WIDTH,
    borderRightWidth: CONE_HALF_WIDTH,
    borderTopWidth: CONE_LENGTH,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: USER_BLUE,
    opacity: 0.3,
  },
  avatar: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: AVATAR / 2,
    borderWidth: RING,
    borderColor: USER_BLUE,
    backgroundColor: CHROME,
    ...Shadow.medium,
  },
  // Round the image itself so the ring keeps its shadow (no overflow clip).
  avatarImage: { width: '100%', height: '100%', borderRadius: AVATAR / 2 - RING },
});
