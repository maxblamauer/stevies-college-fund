import { CHILD_TO_PARENT, PARENT_CATEGORIES, categoriesVersion, customCategories } from './categoryGroups';
/**
 * Appearance: which dashboard a person sees (the theme) and how text looks (mode and font).
 * A theme decides the whole dashboard layout and its charts; colors stay Classic's in every theme.
 */

export type Mode = 'dark' | 'light';
type PerMode<T> = Record<Mode, T>;

export type ThemeId = 'classic' | 'trends' | 'cashflow' | 'calendar';
export type FontId = 'inter' | 'figtree' | 'plex' | 'nunito';

export interface ThemeDef {
  id: ThemeId;
  name: string;
  /** The question the dashboard answers. */
  question: string;
  description: string;
}

export const THEMES: ThemeDef[] = [
  {
    id: 'classic',
    name: 'Overview',
    question: 'What did we spend?',
    description: 'Totals, the spending trend, a category donut and the full breakdown.',
  },
  {
    id: 'trends',
    name: 'Trends',
    question: 'How is our spending changing?',
    description: 'Categories month by month, top merchants, budgets, and which months ran high.',
  },
  {
    id: 'cashflow',
    name: 'Cash flow',
    question: 'Where does our income go?',
    description: 'Where income went, recurring charges, who spent what, and what was left.',
  },
  {
    id: 'calendar',
    name: 'Calendar',
    question: 'When do we spend?',
    description: 'Every day shaded by spend, this statement against the last, and purchase sizes.',
  },
];

export const DEFAULT_THEME: ThemeId = 'classic';

/** The one color of single-series charts. */
export const CHART_ACCENT: PerMode<string> = { dark: '#8b7fd4', light: '#7b6fc4' };

/** The original hand-picked category colors. */
export const CATEGORY_COLORS: Record<string, string> = {
  'Groceries': '#4da36a',
  'Restaurants & Dining': '#d48a3a',
  'Shopping - Clothing': '#9b7ed8',
  'Rides & Transit': '#d4b43a',
  'Gas & Fuel': '#4a9ec4',
  'Travel': '#d46a6a',
  'Shopping - Online': '#3ab5a5',
  'Utilities': '#b76ad4',
  'Shopping - General': '#7a8ee0',
  'Subscriptions': '#5aa0d4',
  'Health': '#d4709a',
  'Alcohol & Liquor': '#88b44a',
  'Fees & Charges': '#8899aa',
  'Payment': '#4abf8a',
  'Cashback': '#5fb87a',
  'Convenience Store': '#cc7a3a',
  'Entertainment': '#aa80cc',
  'Shopping - Home': '#c48a5a',
  'Pets': '#6bc4a0',
  'Auto & Maintenance': '#8a9ec2',
  'Other': '#99a5b0',
  'Shopping': '#7a8ee0',
  'Transportation': '#4a9ec4',
  'Food & Dining': '#d48a3a',
  'Lifestyle': '#aa80cc',
};

/** Which slot of a scheme's chart colours each category group wears. */
const GROUP_SLOTS = ['Shopping', 'Food & Dining', 'Groceries', 'Travel', 'Utilities', 'Transportation', 'Health', 'Lifestyle', 'Pets'];
const groupOfCategory = (c: string) => CHILD_TO_PARENT[c] ?? c;

/*
 * Colours for categories the household added as their own group (Baby, say). Hues the nine slots
 * don't use, in a light and a dark step; past three they repeat with a lightness shift.
 */
const EXTRA_COLORS: PerMode<string[]> = {
  dark: ['#d9a62e', '#3fb3a8', '#e0789a'],
  light: ['#a87a0c', '#16857c', '#b84a6f'],
};
function customGroupColor(group: string, mode: Mode): string | null {
  const own = customCategories().filter((c) => !c.parent).map((c) => c.name);
  const i = own.indexOf(group);
  if (i < 0) return null;
  const base = EXTRA_COLORS[mode][i % 3];
  return i < 3 ? base : shiftLightness(base, mode === 'dark' ? 0.12 : -0.1);
}

/** The scheme and mode charts are drawn in. ThemeContext sets it before each render that changes it. */
let active: { scheme: SchemeId; mode: Mode } = { scheme: 'classic', mode: 'dark' };
const colorCache = new Map<string, string>();

export function setChartScheme(scheme: SchemeId, mode: Mode): void {
  if (active.scheme === scheme && active.mode === mode) return;
  active = { scheme, mode };
  colorCache.clear();
}

export function categoryColor(category: string): string {
  const key = `${active.scheme}|${active.mode}|${categoriesVersion()}|${category}`;
  const hit = colorCache.get(key);
  if (hit) return hit;
  const pal = getScheme(active.scheme).chart?.[active.mode];
  let color: string;
  const group = groupOfCategory(category);
  const custom = customGroupColor(group, active.mode);
  const siblingShift = (c: string) => {
    const k = (PARENT_CATEGORIES[group] ?? []).indexOf(category);
    return k <= 0 || category === group ? c : shiftLightness(c, [0, 0.08, -0.08, 0.15][k] ?? 0);
  };
  if (custom) color = siblingShift(custom);
  else if (!pal) color = CATEGORY_COLORS[category] ?? (category !== group && CATEGORY_COLORS[group] ? siblingShift(CATEGORY_COLORS[group]) : CATEGORY_COLORS.Other);
  else {
    const slot = GROUP_SLOTS.indexOf(group);
    if (slot < 0) color = getScheme(active.scheme)[active.mode].muted;
    else {
      // A category inside a group: the group's colour, a step lighter or darker per sibling
      const kids = PARENT_CATEGORIES[group] ?? [];
      const k = kids.indexOf(category);
      color = k <= 0 || category === group ? pal[slot] : shiftLightness(pal[slot], [0, 0.08, -0.08, 0.15][k] ?? 0);
    }
  }
  colorCache.set(key, color);
  return color;
}

/** The one colour of single-series charts in the active scheme. */
export function chartAccentFor(scheme: SchemeId, mode: Mode): string {
  return getScheme(scheme).chart?.[mode][0] ?? CHART_ACCENT[mode];
}

/* Small OKLCH helpers, for stepping a colour lighter or darker without changing its hue */
function toLinear(c: number) { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }
function fromLinear(x: number) { const v = Math.max(0, Math.min(1, x)); return Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055) * 255); }
function shiftLightness(hex: string, dL: number): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363032058 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s2 = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  let L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s2;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s2;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s2;
  L = Math.max(0.3, Math.min(0.85, L + dL));
  const l3 = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m3 = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s3 = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const out = [4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3, -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3, -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3];
  return '#' + out.map((x) => fromLinear(x).toString(16).padStart(2, '0')).join('');
}

/* ── Colour schemes: preset surfaces, text, action buttons and chart colours ── */

export type SchemeId = 'classic' | 'midnight' | 'slate' | 'paper' | 'harbour' | 'forest';

export interface SchemeTokens {
  bg: string;
  card: string;
  hover: string;
  border: string;
  text: string;
  muted: string;
  track: string;
  grid: string;
  axis: string;
  tip: string;
  /** Focus rings and links. */
  accent: string;
  /** Action buttons. */
  primary: string;
  primaryHover: string;
  onPrimary: string;
  /** Good and bad changes: under budget, less than usual, money left over. Text contrast (4.5:1) on cards. */
  green: string;
  red: string;
  /** Status badges: unconfirmed, partly paid, reimbursed. Text contrast (4.5:1) on their own tint, on cards and hovered rows. */
  yellow: string;
  orange: string;
  blue: string;
}

export interface SchemeDef {
  id: SchemeId;
  name: string;
  description: string;
  dark: SchemeTokens;
  light: SchemeTokens;
  /**
   * Nine category colours per mode, in slot order (see GROUP_SLOTS). Each set passes the dataviz
   * palette checks on its own card colour: lightness band, chroma floor, colour-blind and normal-vision
   * separation between neighbours. Classic has none and keeps the original category colours.
   */
  chart?: PerMode<string[]>;
}

/** Every pair is checked: text 4.5:1 or better on its surface, buttons and links 3:1 or better on cards. */
export const SCHEMES: SchemeDef[] = [
  {
    id: 'classic',
    name: 'Classic',
    description: "Graphite or warm paper, with plain buttons",
    dark: { bg: '#1c1c1d', card: '#222223', hover: '#2a2a2b', border: '#333334', text: '#ededed', muted: '#a3a3a3', track: '#2a2a2b', grid: '#2e2e2f', axis: '#8a8a8a', tip: '#262627', accent: '#999999', primary: '#ededed', primaryHover: '#ffffff', onPrimary: '#1c1c1d', green: '#8fbf7a', red: '#d58a7c', yellow: '#d0ad5f', orange: '#e2a273', blue: '#91b3dc' },
    light: { bg: '#f4f4f0', card: '#fbfbf8', hover: '#ecece7', border: '#dcdcd5', text: '#1f1f1d', muted: '#5f625c', track: '#e7e7e1', grid: '#e4e4de', axis: '#6b6e67', tip: '#fbfbf8', accent: '#5b7fa8', primary: '#1f1f1d', primaryHover: '#3a3a37', onPrimary: '#ffffff', green: '#4f8a4a', red: '#b5523f', yellow: '#735616', orange: '#904718', blue: '#365e8c' },
  },
  {
    id: 'midnight',
    name: 'Midnight',
    description: "Cool greys, with indigo buttons",
    dark: { bg: '#101113', card: '#17181b', hover: '#1f2024', border: '#26282d', text: '#eeeff1', muted: '#9a9ca4', track: '#1f2024', grid: '#222428', axis: '#868892', tip: '#1b1c20', accent: '#8b93e6', primary: '#5e6ad2', primaryHover: '#5260c6', onPrimary: '#ffffff', green: '#60bb83', red: '#e68582', yellow: '#d7ad5b', orange: '#e2925a', blue: '#959ce8' },
    light: { bg: '#f7f8f9', card: '#ffffff', hover: '#eff0f3', border: '#e1e3e8', text: '#1b1c20', muted: '#5e626e', track: '#eceef2', grid: '#e8eaee', axis: '#6a6e79', tip: '#ffffff', accent: '#5e6ad2', primary: '#5e6ad2', primaryHover: '#4f5bc4', onPrimary: '#ffffff', green: '#008246', red: '#c4474b', yellow: '#7a5600', orange: '#9c4410', blue: '#4853b8' },
    chart: {
      dark: ['#4e66c5', '#00b481', '#5b7c00', '#cf71bd', '#a05d00', '#00aed1', '#b64340', '#e37742', '#9d4998'],
      light: ['#435ab8', '#00b481', '#507000', '#cf71bd', '#935200', '#00aed1', '#a83634', '#e37742', '#903d8b'],
    },
  },
  {
    id: 'slate',
    name: 'Slate',
    description: "Blue-greys, with green buttons",
    dark: { bg: '#0d1117', card: '#161b22', hover: '#1c2129', border: '#30363d', text: '#e6edf3', muted: '#9198a1', track: '#21262d', grid: '#21262d', axis: '#8b949e', tip: '#1c2129', accent: '#4493f8', primary: '#238636', primaryHover: '#1f7a31', onPrimary: '#ffffff', green: '#69ba7c', red: '#e6867b', yellow: '#d29922', orange: '#e58d57', blue: '#58a6ff' },
    light: { bg: '#f6f8fa', card: '#ffffff', hover: '#eef1f4', border: '#d1d9e0', text: '#1f2328', muted: '#59636e', track: '#eaeef2', grid: '#e6eaef', axis: '#59636e', tip: '#ffffff', accent: '#0969da', primary: '#1f883d', primaryHover: '#1a7f37', onPrimary: '#ffffff', green: '#11813c', red: '#c44840', yellow: '#7e5600', orange: '#9e400d', blue: '#085abb' },
    chart: {
      dark: ['#4c9deb', '#b1464c', '#a682e1', '#2d8336', '#00b3ab', '#aa5300', '#d472ac', '#6062bd', '#ce871b'],
      light: ['#4c9deb', '#a43a41', '#a682e1', '#1e7729', '#00b3ab', '#9d4700', '#d472ac', '#5656b0', '#ce871b'],
    },
  },
  {
    id: 'paper',
    name: 'Paper',
    description: "Warm white or soft charcoal, with blue buttons",
    dark: { bg: '#191919', card: '#202020', hover: '#2a2a2a', border: '#2f2f2f', text: '#e6e6e4', muted: '#9b9b98', track: '#2a2a2a', grid: '#2b2b2b', axis: '#8f8f8c', tip: '#252525', accent: '#529cca', primary: '#1d76d1', primaryHover: '#1767ba', onPrimary: '#ffffff', green: '#7bb76e', red: '#e68774', yellow: '#d5aa5f', orange: '#e2a076', blue: '#7fb6d8' },
    light: { bg: '#f7f6f3', card: '#ffffff', hover: '#efeeea', border: '#e6e5e1', text: '#37352f', muted: '#6c6b66', track: '#efeeea', grid: '#ecebe7', axis: '#6c6b66', tip: '#ffffff', accent: '#1d76d1', primary: '#1d76d1', primaryHover: '#1767ba', onPrimary: '#ffffff', green: '#397e28', red: '#c04732', yellow: '#7c5400', orange: '#994413', blue: '#185ca3' },
    chart: {
      dark: ['#559fda', '#a75245', '#a985d1', '#477f3b', '#09aeae', '#986106', '#d0799c', '#5c68b1', '#a9993b'],
      light: ['#559fda', '#9a463a', '#a985d1', '#3c732f', '#09aeae', '#8c5500', '#d0799c', '#515ca4', '#a9993b'],
    },
  },
  {
    id: 'harbour',
    name: 'Harbour',
    description: "Cool white or deep navy, with violet buttons",
    dark: { bg: '#0b1526', card: '#111f35', hover: '#172840', border: '#22344f', text: '#e7ecf3', muted: '#9aa8bc', track: '#172840', grid: '#1a2b44', axis: '#8c9bb0', tip: '#14243c', accent: '#9a95ff', primary: '#635bff', primaryHover: '#544cf0', onPrimary: '#ffffff', green: '#4dbc92', red: '#e68488', yellow: '#e1b458', orange: '#ec9564', blue: '#7cb0ff' },
    light: { bg: '#f6f9fc', card: '#ffffff', hover: '#edf2f7', border: '#e0e6ed', text: '#1a1f36', muted: '#566079', track: '#e9eef4', grid: '#e6ebf1', axis: '#5f6b84', tip: '#ffffff', accent: '#635bff', primary: '#635bff', primaryHover: '#5249e6', onPrimary: '#ffffff', green: '#008154', red: '#c34652', yellow: '#825600', orange: '#9c4117', blue: '#2758b8' },
    chart: {
      dark: ['#5f5fc8', '#00b789', '#647a00', '#d76cb7', '#9e5f00', '#00a5ec', '#b93c50', '#ee705e', '#0082a8'],
      light: ['#5552bb', '#00b789', '#596e00', '#d76cb7', '#915300', '#00a5ec', '#ab2e45', '#ee705e', '#00769b'],
    },
  },
  {
    id: 'forest',
    name: 'Forest',
    description: "Green-grey like Stevie's lake, with green buttons",
    dark: { bg: '#141a16', card: '#1a221d', hover: '#212b25', border: '#2b3630', text: '#e8ede9', muted: '#9fb0a4', track: '#212b25', grid: '#25302a', axis: '#8fa094', tip: '#1e2721', accent: '#8fbf7a', primary: '#8fbf7a', primaryHover: '#a3cc90', onPrimary: '#1c1c1d', green: '#7eb66b', red: '#e58870', yellow: '#cfaa5a', orange: '#e19f73', blue: '#87b5d2' },
    light: { bg: '#f2f5f0', card: '#fbfcfa', hover: '#e9eee6', border: '#d9e1d5', text: '#1c241f', muted: '#57655b', track: '#e3e9df', grid: '#e0e7dc', axis: '#5f6d63', tip: '#fbfcfa', accent: '#3f7a3a', primary: '#3f7a3a', primaryHover: '#356a31', onPrimary: '#ffffff', green: '#3e7e23', red: '#c0482a', yellow: '#735717', orange: '#91451a', blue: '#2b6286' },
    chart: {
      dark: ['#63ac66', '#007aa9', '#bb912b', '#a54c72', '#d97c5b', '#755eaf', '#00b1a2', '#6f7800', '#7a93e5'],
      light: ['#63ac66', '#006e9c', '#bb912b', '#984067', '#d97c5b', '#6952a2', '#00b1a2', '#646d00', '#7a93e5'],
    },
  },
];

export const DEFAULT_SCHEME: SchemeId = 'classic';

export function getScheme(id: SchemeId): SchemeDef {
  return SCHEMES.find((s) => s.id === id) ?? SCHEMES[0];
}

/** The CSS variables a scheme sets on <html>. */
export function schemeVars(t: SchemeTokens): Record<string, string> {
  return {
    '--bg': t.bg,
    '--bg-card': t.card,
    '--bg-hover': t.hover,
    '--border': t.border,
    '--text': t.text,
    '--text-muted': t.muted,
    '--text-secondary': t.muted,
    '--bar-track': t.track,
    '--grid-line': t.grid,
    '--axis-text': t.axis,
    '--tooltip-bg': t.tip,
    '--tooltip-border': t.border,
    '--accent': t.accent,
    '--accent-hover': t.accent,
    '--on-accent': onAccent(t.accent),
    '--primary': t.primary,
    '--primary-hover': t.primaryHover,
    '--on-primary': t.onPrimary,
    '--green': t.green,
    '--red': t.red,
    '--yellow': t.yellow,
    '--orange': t.orange,
    '--blue': t.blue,
  };
}

/* ── Fonts ── */

export interface FontOption {
  id: FontId;
  name: string;
  stack: string;
  /** Google Fonts family query, or null when the font ships with the app. */
  google: string | null;
  features: string;
}

export const FONTS: FontOption[] = [
  { id: 'inter', name: 'Inter', stack: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif", google: null, features: "'cv01', 'cv02', 'ss01'" },
  { id: 'figtree', name: 'Figtree', stack: "'Figtree', -apple-system, BlinkMacSystemFont, system-ui, sans-serif", google: 'Figtree:wght@400;500;600;700', features: 'normal' },
  { id: 'plex', name: 'IBM Plex Sans', stack: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, system-ui, sans-serif", google: 'IBM+Plex+Sans:wght@400;500;600', features: 'normal' },
  { id: 'nunito', name: 'Nunito', stack: "'Nunito', -apple-system, BlinkMacSystemFont, system-ui, sans-serif", google: 'Nunito:wght@400;500;600;700', features: 'normal' },
];

export function getTheme(id: ThemeId): ThemeDef {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

export function getFont(id: FontId): FontOption {
  return FONTS.find((f) => f.id === id) ?? FONTS[0];
}

export interface ResolvedAppearance {
  theme: ThemeDef;
  scheme: SchemeDef;
  chart: PerMode<string>;
  font: FontOption;
}

export function resolveAppearance(themeId: ThemeId, fontId: FontId, schemeId: SchemeId = DEFAULT_SCHEME): ResolvedAppearance {
  const chart = { dark: chartAccentFor(schemeId, 'dark'), light: chartAccentFor(schemeId, 'light') };
  return { theme: getTheme(themeId), scheme: getScheme(schemeId), chart, font: getFont(fontId) };
}

/** Text color (white or near-black) with the higher contrast on a hex background. */
export function onAccent(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const vsWhite = 1.05 / (lum + 0.05);
  const vsDark = (lum + 0.05) / (0.0116 + 0.05);
  return vsDark > vsWhite ? '#1c1c1d' : '#ffffff';
}

export function ensureFontLoaded(font: FontOption): void {
  if (!font.google || typeof document === 'undefined') return;
  const id = `font-${font.id}`;
  if (document.getElementById(id)) return;
  const link = document.createElement('link');
  link.id = id;
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${font.google}&display=swap`;
  document.head.appendChild(link);
}

/* ── Button shape: one corner style for buttons, dropdowns and segmented switches ── */
export type ButtonShapeId = 'rounded' | 'pill' | 'square';
export const BUTTON_SHAPES: { id: ButtonShapeId; name: string; control: string; group: string }[] = [
  { id: 'rounded', name: 'Rounded', control: '8px', group: '10px' },
  { id: 'pill', name: 'Pill', control: '999px', group: '999px' },
  { id: 'square', name: 'Square', control: '4px', group: '6px' },
];
export function applyButtonShape(id: ButtonShapeId): void {
  const shape = BUTTON_SHAPES.find((b) => b.id === id) ?? BUTTON_SHAPES[0];
  const root = document.documentElement;
  root.setAttribute('data-buttons', shape.id);
  root.style.setProperty('--radius-ctl', shape.control);
  root.style.setProperty('--radius-group', shape.group);
}
