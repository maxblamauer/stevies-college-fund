import { describe, expect, it } from 'vitest';
import { SCHEMES, dangerFill } from './appearance';

function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, bl] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe('colour schemes', () => {
  for (const s of SCHEMES) {
    for (const mode of ['light', 'dark'] as const) {
      const t = s[mode];
      it(`${s.name} ${mode}: white text on the solid red confirm reaches 4.5:1`, () => {
        expect(contrast(dangerFill(t.red), '#ffffff')).toBeGreaterThanOrEqual(4.5);
      });
      it(`${s.name} ${mode}: button text reaches 4.5:1`, () => {
        expect(contrast(t.primary, t.onPrimary)).toBeGreaterThanOrEqual(4.5);
      });
      it(`${s.name} ${mode}: body and secondary text reach 4.5:1 on cards`, () => {
        expect(contrast(t.text, t.card)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(t.muted, t.card)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
