import type { RouteName } from './types';
/**
 * Route paths as waypoints [outside, downfield] in yards relative to the receiver's alignment.
 * "outside" is positive toward the receiver's sideline. `d` scales the stem depth.
 * The final point of "sit" style routes is where the receiver settles.
 */
export interface RouteDef { pts: (d: number) => [number, number][]; sit?: boolean; defaultDepth: number; label: string; color: string }
export const ROUTES: Record<RouteName, RouteDef> = {
  go:        { defaultDepth: 40, label: 'Go', color: '#ff3b3b', pts: () => [[0.6, 5], [1, 45]] },
  fade:      { defaultDepth: 40, label: 'Fade', color: '#ff3b3b', pts: () => [[1.5, 5], [4.5, 45]] },
  seam:      { defaultDepth: 40, label: 'Seam', color: '#ff3b3b', pts: () => [[-0.3, 6], [-1, 45]] },
  slant:     { defaultDepth: 2, label: 'Slant', color: '#ffd23b', pts: d => [[0, d], [-7, d + 5], [-20, d + 13]] },
  out:       { defaultDepth: 6, label: 'Out', color: '#3bc8ff', pts: d => [[0, d], [1.2, d - 0.4], [12, d - 0.6]] },
  in:        { defaultDepth: 12, label: 'Dig', color: '#b06bff', pts: d => [[0, d], [-1.2, d + 0.3], [-20, d + 0.5]] },
  post:      { defaultDepth: 11, label: 'Post', color: '#ff7a1a', pts: d => [[0, d], [-7, d + 14], [-10, d + 35]] },
  corner:    { defaultDepth: 11, label: 'Corner', color: '#3bff8a', pts: d => [[0, d], [7, d + 11], [10, d + 22]] },
  curl:      { defaultDepth: 12, label: 'Curl', color: '#ffd23b', sit: true, pts: d => [[0, d], [-1, d - 2]] },
  comeback:  { defaultDepth: 15, label: 'Comeback', color: '#3bc8ff', sit: true, pts: d => [[0, d], [3, d - 3]] },
  hitch:     { defaultDepth: 5, label: 'Hitch', color: '#ffd23b', sit: true, pts: d => [[0, d], [0, d - 1]] },
  sit:       { defaultDepth: 5, label: 'Sit', color: '#ffd23b', sit: true, pts: d => [[0, d]] },
  stick:     { defaultDepth: 6, label: 'Stick', color: '#ffd23b', sit: true, pts: d => [[0, d], [-0.5, d]] },
  flat:      { defaultDepth: 2, label: 'Flat', color: '#3bff8a', pts: d => [[3, 1], [10, d + 1], [16, d + 2]] },
  arrow:     { defaultDepth: 4, label: 'Arrow', color: '#3bff8a', pts: d => [[4, 2], [12, d + 1], [16, d + 2]] },
  wheel:     { defaultDepth: 40, label: 'Wheel', color: '#ff3b3b', pts: () => [[4, 1], [8, 4], [9, 45]] },
  drag:      { defaultDepth: 3, label: 'Drag', color: '#b06bff', pts: d => [[-1, 2], [-8, d], [-30, d + 1]] },
  cross:     { defaultDepth: 12, label: 'Cross', color: '#b06bff', pts: d => [[0, 4], [-10, d], [-32, d + 3]] },
  whip:      { defaultDepth: 4, label: 'Whip', color: '#3bc8ff', sit: true, pts: d => [[-3, d], [2, d - 0.5]] },
  swing:     { defaultDepth: 1, label: 'Swing', color: '#3bff8a', pts: () => [[3, -1.5], [8, -0.5], [12, 2]] },
  bubble:    { defaultDepth: 0, label: 'Bubble', color: '#3bff8a', pts: () => [[2, -1.5], [5, -1.5], [7, 0]] },
  screen:    { defaultDepth: 0, label: 'Screen', color: '#3bff8a', sit: true, pts: () => [[2, 0], [4, -2]] },
  angle:     { defaultDepth: 6, label: 'Angle', color: '#b06bff', pts: d => [[3, 2], [3.5, 3], [-6, d]] },
  postcorner:{ defaultDepth: 10, label: 'Post-Corner', color: '#3bff8a', pts: d => [[0, d], [-3, d + 4], [6, d + 12], [10, d + 30]] },
  outup:     { defaultDepth: 6, label: 'Out & Up', color: '#ff3b3b', pts: d => [[0, d], [3, d], [4, d + 1], [4.5, 45]] },
  sail:      { defaultDepth: 10, label: 'Sail', color: '#3bc8ff', pts: d => [[0, d], [8, d + 7], [16, d + 9]] },
  checkflat: { defaultDepth: 2, label: 'Chk-Flat', color: '#3bff8a', pts: d => [[4, 1], [10, d + 1], [15, d + 2]] },
};
export function routePoints(name: RouteName, depth?: number) { const r = ROUTES[name]; return r.pts(depth ?? r.defaultDepth); }
