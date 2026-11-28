// Aniseekr pictograms: one ink line drawing over a flat accent block that sits
// slightly off register, like a two-colour screen print (the v5/v6 poster
// look of aniseekr.moe). Ink and accent both come from the caller's theme, so
// the set follows the user's accent. `plain` drops the block for use on an
// accent fill (where the block would vanish) — ink only.
import { memo, type ReactNode } from 'react';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';

export type PictogramName =
  | 'walk'
  | 'camera'
  | 'album'
  | 'track'
  | 'pack'
  | 'share'
  | 'stamp'
  | 'bookmark'
  | 'frame'
  | 'identify'
  | 'info'
  | 'map'
  | 'more'
  | 'layers'
  | 'search';

interface Drawing {
  /** The accent block, drawn first. */
  block: (fill: string) => ReactNode;
  /** The ink line drawing (stroke set by the caller). */
  ink: ReactNode;
}

const DRAWINGS: Record<PictogramName, Drawing> = {
  walk: {
    block: (f) => <Rect x={9} y={9} width={11} height={12} rx={3} fill={f} />,
    ink: (
      <>
        <Circle cx={13} cy={4} r={2} />
        <Path d="M12 8l-2 6 3 3 1 4" />
        <Path d="M10 14l-2 3-3 1.5" />
        <Path d="M7 11l3-3h3l2 3 3 1" />
      </>
    ),
  },
  camera: {
    block: (f) => <Rect x={6} y={9} width={16} height={12} rx={2} fill={f} />,
    ink: (
      <>
        <Rect x={2} y={6} width={18} height={13} rx={2} />
        <Circle cx={11} cy={12.5} r={3.5} />
        <Path d="M7 6l1.5-2.5h5L15 6" />
      </>
    ),
  },
  album: {
    block: (f) => <Rect x={7} y={8} width={15} height={13} rx={2} fill={f} />,
    ink: (
      <>
        <Rect x={2} y={4} width={16} height={14} rx={2} />
        <Path d="M4 16l4-5 3 3 2-2 4 4" />
      </>
    ),
  },
  track: {
    block: (f) => <Circle cx={17} cy={8.5} r={5} fill={f} />,
    ink: (
      <>
        <Path d="M3 20c3 0 3-6 7-6s3-6 7-6" strokeDasharray="2 2.6" />
        <Path d="M17 3v7M17 3h5l-1.5 2 1.5 2h-5" />
      </>
    ),
  },
  pack: {
    block: (f) => <Rect x={7} y={9} width={15} height={12} rx={2} fill={f} />,
    ink: (
      <>
        <Path d="M2 6l6-2 6 2 6-2v13l-6 2-6-2-6 2z" />
        <Path d="M11 8v7M8 12l3 3 3-3" />
      </>
    ),
  },
  share: {
    block: (f) => <Rect x={6} y={10} width={15} height={11} rx={2} fill={f} />,
    ink: <Path d="M4 11v7h14v-7M11 3v11M7 7l4-4 4 4" />,
  },
  stamp: {
    block: (f) => <Circle cx={13.5} cy={13.5} r={8} fill={f} />,
    ink: (
      <>
        <Circle cx={10.5} cy={10.5} r={7.5} />
        <Path d="M7 10.5l2.5 2.5 4.5-5" />
      </>
    ),
  },
  bookmark: {
    block: (f) => <Rect x={8} y={6} width={12} height={15} rx={2} fill={f} />,
    ink: <Path d="M5 3h11v17l-5.5-4L5 20z" />,
  },
  frame: {
    block: (f) => <Rect x={7} y={7} width={14} height={14} rx={2} fill={f} />,
    ink: (
      <>
        <Path d="M3 8V3h5M13 3h5v5M18 13v5h-5M8 18H3v-5" />
        <Path d="M10.5 7.5v6M7.5 10.5h6" />
      </>
    ),
  },
  identify: {
    block: (f) => <Circle cx={14} cy={14} r={7} fill={f} />,
    ink: (
      <>
        <Path d="M3 8V3h5M13 3h5v5M8 18H3v-5" />
        <Circle cx={11} cy={11} r={3.5} />
        <Path d="M13.5 13.5L19 19" />
      </>
    ),
  },
  info: {
    block: (f) => <Circle cx={13.5} cy={13.5} r={8} fill={f} />,
    ink: (
      <>
        <Circle cx={10.5} cy={10.5} r={7.5} />
        <Path d="M10.5 10v4.5M10.5 6.8v.4" />
      </>
    ),
  },
  map: {
    block: (f) => <Rect x={7} y={9} width={15} height={12} rx={2} fill={f} />,
    ink: (
      <>
        <Path d="M2 6l6-2 6 2 6-2v13l-6 2-6-2-6 2z" />
        <Path d="M8 4v13M14 6v13" />
      </>
    ),
  },
  more: {
    block: (f) => <Rect x={4} y={11} width={18} height={7} rx={3.5} fill={f} />,
    ink: (
      <>
        <Circle cx={5} cy={12} r={1.2} />
        <Circle cx={12} cy={12} r={1.2} />
        <Circle cx={19} cy={12} r={1.2} />
      </>
    ),
  },
  layers: {
    block: (f) => <Path d="M13 10l9 4.5-9 4.5-9-4.5z" fill={f} />,
    ink: (
      <>
        <Path d="M11 3l9 4.5-9 4.5-9-4.5z" />
        <Path d="M2 12l9 4.5 9-4.5" />
      </>
    ),
  },
  search: {
    block: (f) => <Circle cx={12} cy={12} r={6.5} fill={f} />,
    ink: (
      <>
        <Circle cx={9.5} cy={9.5} r={6} />
        <Path d="M14 14l6.5 6.5" />
      </>
    ),
  },
};

export interface PictogramProps {
  name: PictogramName;
  /** Line colour — normally theme.text.primary. */
  ink: string;
  /** Block colour — normally the work's or theme accent. */
  accent: string;
  size?: number;
  /** Ink only, for icons sitting on an accent fill. */
  plain?: boolean;
}

function PictogramImpl({ name, ink, accent, size = 24, plain = false }: PictogramProps) {
  const drawing = DRAWINGS[name];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
      {plain ? null : drawing.block(accent)}
      <G fill="none" stroke={ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        {drawing.ink}
      </G>
    </Svg>
  );
}

export const Pictogram = memo(PictogramImpl);
