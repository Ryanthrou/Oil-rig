export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface QualityPreset {
  label: string;
  pixelRatioCap: number;
  renderScale: number;
  shadowMapSize: number;
  cascades: number;
  shadowFar: number;
  volSteps: number;
  volScale: number;
  godrayScale: number;
  motionBlur: boolean;
  rainCount: number;
  textureSize: number;
  anisotropy: number;
  bloomLevels: number;
  rippleRes: number;
  reflectionRes: number;
}

export const PRESETS: Record<QualityName, QualityPreset> = {
  low: {
    label: 'Low',
    pixelRatioCap: 1,
    renderScale: 0.7,
    shadowMapSize: 1024,
    cascades: 2,
    shadowFar: 60,
    volSteps: 14,
    volScale: 0.32,
    godrayScale: 0.25,
    motionBlur: false,
    rainCount: 2200,
    textureSize: 512,
    anisotropy: 2,
    bloomLevels: 2,
    rippleRes: 128,
    reflectionRes: 256,
  },
  medium: {
    label: 'Medium',
    pixelRatioCap: 1.5,
    renderScale: 0.82,
    shadowMapSize: 2048,
    cascades: 3,
    shadowFar: 80,
    volSteps: 24,
    volScale: 0.4,
    godrayScale: 0.3,
    motionBlur: true,
    rainCount: 4000,
    textureSize: 1024,
    anisotropy: 4,
    bloomLevels: 3,
    rippleRes: 192,
    reflectionRes: 384,
  },
  high: {
    label: 'High',
    pixelRatioCap: 2,
    renderScale: 1,
    shadowMapSize: 2048,
    cascades: 3,
    shadowFar: 110,
    volSteps: 36,
    volScale: 0.5,
    godrayScale: 0.35,
    motionBlur: true,
    rainCount: 6500,
    textureSize: 1024,
    anisotropy: 8,
    bloomLevels: 4,
    rippleRes: 256,
    reflectionRes: 512,
  },
  ultra: {
    label: 'Ultra',
    pixelRatioCap: 2,
    renderScale: 1,
    shadowMapSize: 4096,
    cascades: 4,
    shadowFar: 130,
    volSteps: 52,
    volScale: 0.6,
    godrayScale: 0.4,
    motionBlur: true,
    rainCount: 9000,
    textureSize: 1024,
    anisotropy: 16,
    bloomLevels: 4,
    rippleRes: 320,
    reflectionRes: 768,
  },
};

export function detectQuality(): QualityName {
  const forced = new URLSearchParams(location.search).get('q');
  if (forced && ['low', 'medium', 'high', 'ultra'].includes(forced)) return forced as QualityName;
  const ua = navigator.userAgent;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 4;
  const cores = navigator.hardwareConcurrency ?? 4;
  if (mobile) return mem >= 6 && cores >= 8 ? 'medium' : 'low';
  if (cores >= 12 && mem >= 8) return 'high';
  if (cores >= 6) return 'medium';
  return 'low';
}
