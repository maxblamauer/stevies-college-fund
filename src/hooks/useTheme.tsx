import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  DEFAULT_SCHEME,
  DEFAULT_THEME,
  FONTS,
  SCHEMES,
  THEMES,
  ensureFontLoaded,
  resolveAppearance,
  schemeVars,
  applyButtonShape,
  BUTTON_SHAPES,
  type ButtonShapeId,
  setChartScheme,
  type FontId,
  type SchemeId,
  type ResolvedAppearance,
  type ThemeId,
} from '../lib/appearance';

export type Theme = 'dark' | 'light';

type ThemeContextValue = {
  /** Light or dark mode (kept as `theme` for existing callers). */
  theme: Theme;
  setTheme: (t: Theme) => void;
  toggleTheme: () => void;
  /** Which dashboard layout to show. */
  themeId: ThemeId;
  setThemeId: (id: ThemeId) => void;
  fontId: FontId;
  setFontId: (id: FontId) => void;
  /** Preset colours for surfaces, text and buttons. */
  schemeId: SchemeId;
  setSchemeId: (id: SchemeId) => void;
  /** Corner style of buttons, dropdowns and segmented switches. */
  buttonShape: ButtonShapeId;
  setButtonShape: (id: ButtonShapeId) => void;
  appearance: ResolvedAppearance;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readMode(): Theme {
  try {
    const s = localStorage.getItem('theme');
    return s === 'light' || s === 'dark' ? s : 'dark';
  } catch {
    return 'dark';
  }
}

function readAppearance(): { themeId: ThemeId; fontId: FontId; schemeId: SchemeId; buttonShape: ButtonShapeId } {
  try {
    const raw = localStorage.getItem('appearance');
    if (raw) {
      const v = JSON.parse(raw) as { themeId?: string; fontId?: string; schemeId?: string; buttonShape?: string };
      const themeId = THEMES.some((t) => t.id === v.themeId) ? (v.themeId as ThemeId) : DEFAULT_THEME;
      const fontId = FONTS.some((f) => f.id === v.fontId) ? (v.fontId as FontId) : 'inter';
      const schemeId = SCHEMES.some((s) => s.id === v.schemeId) ? (v.schemeId as SchemeId) : DEFAULT_SCHEME;
      const buttonShape = BUTTON_SHAPES.some((b) => b.id === v.buttonShape) ? (v.buttonShape as ButtonShapeId) : 'rounded';
      return { themeId, fontId, schemeId, buttonShape };
    }
  } catch {
    /* fall through to the defaults */
  }
  return { themeId: DEFAULT_THEME, fontId: 'inter', schemeId: DEFAULT_SCHEME, buttonShape: 'rounded' };
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private browsing: the choice lasts for this visit only */
  }
}

/** Writes mode, theme, colour scheme and font onto <html>. */
function applyAppearance(mode: Theme, a: ResolvedAppearance) {
  const root = document.documentElement;
  ensureFontLoaded(a.font);
  root.setAttribute('data-theme', mode);
  root.setAttribute('data-look', a.theme.id);
  root.setAttribute('data-scheme', a.scheme.id);
  setChartScheme(a.scheme.id, mode);
  for (const [k, v] of Object.entries(schemeVars(a.scheme[mode]))) root.style.setProperty(k, v);
  root.style.setProperty('--chart-accent', a.chart[mode]);
  root.style.setProperty('--font-ui', a.font.stack);
  root.style.setProperty('--font-features', a.font.features);
  root.style.setProperty('--font-figures', a.font.stack);
  // Safari and Chrome tint their own bars with this, so the address bar blends into the page
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', a.scheme[mode].bg);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Read once and apply before the first paint, so there is no flash of the default look
  const [initial] = useState(() => {
    const mode = readMode();
    const saved = readAppearance();
    applyAppearance(mode, resolveAppearance(saved.themeId, saved.fontId, saved.schemeId));
    applyButtonShape(saved.buttonShape);
    return { mode, ...saved };
  });

  const [theme, setTheme] = useState<Theme>(initial.mode);
  const [themeId, setThemeId] = useState<ThemeId>(initial.themeId);
  const [fontId, setFontId] = useState<FontId>(initial.fontId);
  const [schemeId, setSchemeId] = useState<SchemeId>(initial.schemeId);
  const [buttonShape, setButtonShape] = useState<ButtonShapeId>(initial.buttonShape);

  const appearance = useMemo(() => resolveAppearance(themeId, fontId, schemeId), [themeId, fontId, schemeId]);
  // Chart colours are read while rendering, so switch them now rather than after paint
  setChartScheme(schemeId, theme);

  useEffect(() => {
    applyAppearance(theme, appearance);
    store('theme', theme);
    applyButtonShape(buttonShape);
    store('appearance', JSON.stringify({ themeId, fontId, schemeId, buttonShape }));
  }, [theme, appearance, themeId, fontId, schemeId, buttonShape]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      setTheme,
      toggleTheme: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')),
      themeId,
      setThemeId,
      fontId,
      setFontId,
      schemeId,
      setSchemeId,
      buttonShape,
      setButtonShape,
      appearance,
    }),
    [theme, themeId, fontId, schemeId, buttonShape, appearance]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

// The hook lives with its provider on purpose; this only costs a full reload instead of a hot update when editing this file
// eslint-disable-next-line react-refresh/only-export-components
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within ThemeProvider');
  }
  return ctx;
}
