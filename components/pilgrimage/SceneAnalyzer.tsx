// Skia-backed hook: decode a reference image natively, downscale to 64×64,
// read RGBA bytes, and reduce them to a SceneAnalysis. No JPEG JS-decoder, no
// hash-seeded fallback — if decoding fails the caller gets
// { analysis: null, error: 'reason' } and the UI must show a real error state.

import { useKeyedAsync } from '../../libs/utils/use-keyed-async';
import { type SceneAnalysis } from '../../libs/services/pilgrimage/scene-analysis';
import { analyzeImage } from '../../libs/services/pilgrimage/scene-analysis-skia';

export type SceneAnalysisStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface UseSceneAnalysisResult {
  status: SceneAnalysisStatus;
  analysis: SceneAnalysis | null;
}

export function useSceneAnalysis(imageUrl: string | undefined): UseSceneAnalysisResult {
  const { value, loading } = useKeyedAsync(imageUrl || null, () => analyzeImage(imageUrl!));
  const status = !imageUrl ? 'idle' : loading ? 'loading' : value ? 'ready' : 'error';
  return { status, analysis: value };
}
