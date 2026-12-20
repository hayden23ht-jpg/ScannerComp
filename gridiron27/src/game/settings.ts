import type { Quality } from '../render/scene';
import type { CamMode } from '../render/camera';
import { DEFAULT_KEYS, type KeyMap } from '../core/input';

export const DIFFICULTY = ['Rookie', 'Pro', 'All-Pro', 'All-Madden-Style Legend'] as const;
export const DIFF_LABEL = ['Rookie', 'Pro', 'All-Pro', 'Legend'];
export interface Settings {
  quality: Quality; camera: CamMode; difficulty: number; quarterLength: number;
  volume: { master: number; crowd: number; sfx: number; commentary: number };
  commentary: boolean; cadence: boolean; autoReplay: boolean; routeArt: boolean; debug: boolean;
  keys: KeyMap; vibration: boolean; weather: 'auto' | 'clear' | 'night' | 'rain' | 'snow' | 'fog';
}
export function defaultSettings(): Settings {
  const mobile = /Mobi|Android/i.test(navigator.userAgent);
  return {
    quality: mobile ? 'low' : 'high', camera: 'broadcast', difficulty: 1, quarterLength: 180,
    volume: { master: 0.8, crowd: 0.8, sfx: 0.9, commentary: 0.85 },
    commentary: true, cadence: true, autoReplay: true, routeArt: true, debug: false,
    keys: structuredClone(DEFAULT_KEYS), vibration: true, weather: 'auto',
  };
}
export function mergeSettings(s: Partial<Settings> | null): Settings {
  const d = defaultSettings(); if (!s) return d;
  return { ...d, ...s, volume: { ...d.volume, ...(s.volume ?? {}) }, keys: { ...d.keys, ...(s.keys ?? {}) } };
}
