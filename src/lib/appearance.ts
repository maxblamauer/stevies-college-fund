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
export const CHART_ACCENT: PerMode<string> = { dark: '#938bcd', light: '#8880c3' };

/** The original hand-picked category colors. */
export const CATEGORY_COLORS: Record<string, string> = {
  'Groceries': '#67a67a',
  'Restaurants & Dining': '#c88e56',
  'Shopping - Clothing': '#9e89cf',
  'Rides & Transit': '#bea651',
  'Gas & Fuel': '#64a1be',
  'Travel': '#ce7b79',
  'Shopping - Online': '#5aaea2',
  'Utilities': '#b37ec8',
  'Shopping - General': '#8394d4',
  'Subscriptions': '#6ca0c9',
  'Health': '#cb7d9c',
  'Alcohol & Liquor': '#8aac5e',
  'Fees & Charges': '#8e9ba8',
  'Payment': '#61b48b',
  'Cashback': '#6eb080',
  'Convenience Store': '#c68658',
  'Entertainment': '#a989c4',
  'Shopping - Home': '#bd8f6b',
  'Pets': '#73b498',
  'Auto & Maintenance': '#8d9db9',
  'Other': '#97a0a9',
  'Shopping': '#8394d4',
  'Transportation': '#64a1be',
  'Food & Dining': '#c88e56',
  'Lifestyle': '#a989c4',
};

/** Which slot of a scheme's chart colours each category group wears. */
const GROUP_SLOTS = ['Shopping', 'Food & Dining', 'Groceries', 'Travel', 'Utilities', 'Transportation', 'Health', 'Lifestyle', 'Pets'];
const groupOfCategory = (c: string) => CHILD_TO_PARENT[c] ?? c;

/*
 * Colours for categories the household added as their own group (Baby, say). Hues the nine slots
 * don't use, in a light and a dark step; past three they repeat with a lightness shift.
 */
const EXTRA_COLORS: PerMode<string[]> = {
  dark: ['#c59e4c', '#5cada4', '#d28099'],
  light: ['#ab8744', '#4e948d', '#bf6881'],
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
   * Nine category colours per mode, in slot order (see GROUP_SLOTS). Soft mid-tones: every colour
   * sits in one narrow lightness band with muted chroma, so no slice shouts; the hues keep them apart.
   * Slate has none and keeps the original category colours (softened the same way).
   */
  chart?: PerMode<string[]>;
}

/** Every pair is checked: text 4.5:1 or better on its surface, buttons and links 3:1 or better on cards. */
export const SCHEMES: SchemeDef[] = [
  {
    id: 'classic',
    name: 'Classic',
    description: "Cool steel greys, with steel-blue buttons",
    dark: { bg: '#0f141a', card: '#161c24', hover: '#1d242e', border: '#22282f', text: '#b7bdc3', muted: '#7f8b96', track: '#1d242e', grid: '#1f252d', axis: '#7a8693', tip: '#1a212a', accent: '#6fa3e3', primary: '#2f6fc4', primaryHover: '#3a7bd2', onPrimary: '#ffffff', green: '#69ba7c', red: '#e6867b', yellow: '#d29922', orange: '#e58d57', blue: '#6fa3e3' },
    light: { bg: '#f2f5f8', card: '#ffffff', hover: '#eaeff4', border: '#eeefef', text: '#41464d', muted: '#6b747f', track: '#eaeff4', grid: '#f3f4f4', axis: '#6d7682', tip: '#ffffff', accent: '#2a64b0', primary: '#2a64b0', primaryHover: '#22579c', onPrimary: '#ffffff', green: '#11813c', red: '#c44840', yellow: '#7e5600', orange: '#9e400d', blue: '#2a64b0' },
    chart: {
      dark: ['#639fdb', '#c06a6c', '#a48ad3', '#5a985d', '#4aaea7', '#b97446', '#ca7ea9', '#7a7fc7', '#c58e48'],
      light: ['#5f9bd7', '#b86465', '#a186d0', '#539156', '#46aba4', '#b26c45', '#c67aa6', '#7478c0', '#c18a45'],
    },
  },
  {
    id: 'midnight',
    name: 'Midnight',
    description: "Violet-tinted night or lavender white, with violet buttons",
    dark: { bg: '#121118', card: '#1a1922', hover: '#22212c', border: '#27262f', text: '#bbbac0', muted: '#888797', track: '#22212c', grid: '#23222b', axis: '#848293', tip: '#1e1d27', accent: '#a99df4', primary: '#6c5ce0', primaryHover: '#7a6bea', onPrimary: '#ffffff', green: '#60bb83', red: '#e68582', yellow: '#d7ad5b', orange: '#e2925a', blue: '#a3a5f0' },
    light: { bg: '#f8f7fc', card: '#ffffff', hover: '#f1eff8', border: '#eeeeef', text: '#46444e', muted: '#747184', track: '#f1eff8', grid: '#f3f3f4', axis: '#767385', tip: '#ffffff', accent: '#6352d6', primary: '#6352d6', primaryHover: '#5544c6', onPrimary: '#ffffff', green: '#008246', red: '#c4474b', yellow: '#7a5600', orange: '#9c4410', blue: '#4853b8' },
    chart: {
      dark: ['#6c82ce', '#4bb088', '#779247', '#c67db7', '#b07a46', '#49aac5', '#c46963', '#d6825b', '#ae6ca9'],
      light: ['#657bc6', '#47ad85', '#708b46', '#c27ab4', '#a87344', '#45a7c1', '#bc625c', '#d27e57', '#a765a1'],
    },
  },
  {
    id: 'slate',
    name: 'Slate',
    description: "Graphite or warm paper, with honey buttons",
    dark: { bg: '#1c1c1d', card: '#222223', hover: '#2a2a2b', border: '#2d2d2e', text: '#c3c3c3', muted: '#8f8f8f', track: '#2a2a2b', grid: '#2a2a2b', axis: '#8a8a8a', tip: '#262627', accent: '#d6a64f', primary: '#d6a64f', primaryHover: '#e0b462', onPrimary: '#1c1c1d', green: '#8fbf7a', red: '#d58a7c', yellow: '#d0ad5f', orange: '#e2a273', blue: '#91b3dc' },
    light: { bg: '#f4f4f0', card: '#fbfbf8', hover: '#ecece7', border: '#ebebe8', text: '#434341', muted: '#6f726c', track: '#ecece7', grid: '#f0f0ed', axis: '#71736e', tip: '#fbfbf8', accent: '#9a6614', primary: '#9a6614', primaryHover: '#865811', onPrimary: '#ffffff', green: '#4f8a4a', red: '#b5523f', yellow: '#735616', orange: '#904718', blue: '#365e8c' },
  },
  {
    id: 'paper',
    name: 'Paper',
    description: "Warm white or soft charcoal, with clay buttons",
    dark: { bg: '#191919', card: '#202020', hover: '#2a2a2a', border: '#2b2b2b', text: '#c1c1bf', muted: '#8e8e8b', track: '#2a2a2a', grid: '#282827', axis: '#898986', tip: '#252525', accent: '#e0875f', primary: '#d9774f', primaryHover: '#e48a63', onPrimary: '#1c1c1d', green: '#7bb76e', red: '#e68774', yellow: '#d5aa5f', orange: '#e2a076', blue: '#7fb6d8' },
    light: { bg: '#f7f6f3', card: '#ffffff', hover: '#efeeea', border: '#efefee', text: '#474540', muted: '#747370', track: '#efeeea', grid: '#f4f4f3', axis: '#767572', tip: '#ffffff', accent: '#b9532f', primary: '#b9532f', primaryHover: '#a24625', onPrimary: '#ffffff', green: '#397e28', red: '#c04732', yellow: '#7c5400', orange: '#994413', blue: '#185ca3' },
    chart: {
      dark: ['#69a0ce', '#b77266', '#a78cc7', '#699560', '#4cabab', '#a97d47', '#c7829d', '#7783bd', '#a79b57'],
      light: ['#669dca', '#af6b60', '#a488c3', '#638e59', '#48a8a7', '#a27645', '#c37f99', '#707cb6', '#a49854'],
    },
  },
  {
    id: 'harbour',
    name: 'Harbour',
    description: "Cool white or deep navy, with sea-teal buttons",
    dark: { bg: '#0b1526', card: '#111f35', hover: '#172840', border: '#1d2b40', text: '#b9c0c9', muted: '#7f8da2', track: '#172840', grid: '#1a273d', axis: '#7a899e', tip: '#14243c', accent: '#4cc4b9', primary: '#2bb3a8', primaryHover: '#3fc3b7', onPrimary: '#0b1526', green: '#4dbc92', red: '#e68488', yellow: '#e1b458', orange: '#ec9564', blue: '#7cb0ff' },
    light: { bg: '#f6f9fc', card: '#ffffff', hover: '#edf2f7', border: '#eeeef0', text: '#414458', muted: '#6b7389', track: '#edf2f7', grid: '#f3f3f5', axis: '#6b758d', tip: '#ffffff', accent: '#0e7c86', primary: '#0e7c86', primaryHover: '#0b6a73', onPrimary: '#ffffff', green: '#008154', red: '#c34652', yellow: '#825600', orange: '#9c4117', blue: '#2758b8' },
    chart: {
      dark: ['#797ece', '#4ab18d', '#7e9147', '#cb7bb1', '#ae7c46', '#48a5db', '#c4666f', '#dc7d6e', '#4c95b3'],
      light: ['#7377c6', '#46ae8a', '#778946', '#c778ae', '#a67445', '#44a1d8', '#bd5f69', '#d87a6b', '#498ca9'],
    },
  },
  {
    id: 'forest',
    name: 'Forest',
    description: "Green-grey like Stevie's lake, with green buttons",
    dark: { bg: '#141a16', card: '#1a221d', hover: '#212b25', border: '#252d28', text: '#bcc3be', muted: '#819186', track: '#212b25', grid: '#222a25', axis: '#7d8c81', tip: '#1e2721', accent: '#8fbf7a', primary: '#8fbf7a', primaryHover: '#a3cc90', onPrimary: '#1c1c1d', green: '#7eb66b', red: '#e58870', yellow: '#cfaa5a', orange: '#e19f73', blue: '#87b5d2' },
    light: { bg: '#f2f5f0', card: '#fbfcfa', hover: '#e9eee6', border: '#ebecea', text: '#3f4541', muted: '#68746b', track: '#e9eee6', grid: '#f0f1ef', axis: '#6a766e', tip: '#fbfcfa', accent: '#3f7a3a', primary: '#3f7a3a', primaryHover: '#356a31', onPrimary: '#ffffff', green: '#3e7e23', red: '#c0482a', yellow: '#735717', orange: '#91451a', blue: '#2b6286' },
    chart: {
      dark: ['#73aa74', '#4c91b6', '#b5954f', '#b56d8a', '#ce856c', '#8b7bbc', '#4aada1', '#868f47', '#8297d7'],
      light: ['#6fa671', '#4988ad', '#b2924c', '#ae6783', '#ca8268', '#8474b4', '#47aa9e', '#7e8745', '#7f93d3'],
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
    '--danger-fill': dangerFill(t.red),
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

/** White text's contrast on a hex colour */
function contrastWithWhite(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(toLinear);
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

/**
 * The fill of the solid red confirm button: the scheme's red, darkened only as far as white text
 * needs for 4.5:1. Light reds pass as they are; dark mode's softer reds come out a step deeper.
 */
export function dangerFill(red: string): string {
  let c = red;
  for (let i = 0; i < 40 && contrastWithWhite(c) < 4.6; i++) c = shiftLightness(red, -0.01 * (i + 1));
  return c;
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
