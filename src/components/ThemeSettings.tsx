import { useEffect } from 'react';
import { useTheme } from '../ThemeContext';
import { BUTTON_SHAPES, FONTS, SCHEMES, ensureFontLoaded, type FontId } from '../lib/appearance';

/** Classic's chart colours, for its preview */
const CLASSIC_BARS = ['#7a8ee0', '#d48a3a', '#4da36a', '#d46a6a', '#b76ad4'];

/** Settings › Appearance: colour scheme, light or dark, button shape and the font. The dashboard view is picked on the dashboard itself. */
export function ThemeSettings() {
  const { theme, setTheme, fontId, setFontId, schemeId, setSchemeId, buttonShape, setButtonShape } = useTheme();

  // Load the fonts so the font picker can show each one in its own face
  useEffect(() => {
    FONTS.forEach(ensureFontLoaded);
  }, []);

  return (
    <section className="theme-settings" aria-labelledby="theme-settings-title">
      <h2 id="theme-settings-title" className="mappings-page-section-title">Appearance</h2>
      <p className="hint">Saved on this device. Switch dashboard views at the top of the dashboard.</p>

      <div className="ap-panel">
        <div className="ap-row ap-row--wide">
          <div className="ap-row-head">
            <span className="ap-row-label" id="scheme-label">Colour scheme</span>
            <span className="ap-row-hint">Backgrounds, text, buttons and chart colours</span>
          </div>
          <div className="scheme-grid" role="radiogroup" aria-labelledby="scheme-label">
            {SCHEMES.map((sc) => {
              const t = sc[theme];
              const on = sc.id === schemeId;
              return (
                <button
                  key={sc.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  title={sc.description}
                  className={`scheme-option${on ? ' is-on' : ''}`}
                  onClick={() => setSchemeId(sc.id)}
                >
                  {/* The scheme in the current mode: page, card, a line of text, chart colours and a button */}
                  <span className="scheme-preview" style={{ background: t.bg }} aria-hidden="true">
                    <span className="scheme-preview-card" style={{ background: t.card, borderColor: t.border }}>
                      <span className="scheme-preview-line" style={{ background: t.text }} />
                      <span className="scheme-preview-btn" style={{ background: t.primary }} />
                      <span className="scheme-preview-bars">
                        {(sc.chart?.[theme] ?? CLASSIC_BARS).slice(0, 5).map((c, i) => (
                          <span key={c} style={{ background: c, height: `${[70, 100, 55, 85, 40][i]}%` }} />
                        ))}
                      </span>
                    </span>
                  </span>
                  <span className="scheme-name">{sc.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="ap-row">
          <div className="ap-row-head">
            <span className="ap-row-label" id="mode-label">Mode</span>
          </div>
          <div className="theme-seg" role="radiogroup" aria-labelledby="mode-label">
            {(['light', 'dark'] as const).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={theme === m} className={theme === m ? 'is-on' : undefined} onClick={() => setTheme(m)}>
                {m === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>
        </div>

        <div className="ap-row">
          <div className="ap-row-head">
            <span className="ap-row-label" id="buttons-label">Buttons</span>
            <span className="ap-row-hint">Corners of buttons, dropdowns and switches</span>
          </div>
          <div className="theme-seg" role="radiogroup" aria-labelledby="buttons-label">
            {BUTTON_SHAPES.map((b) => (
              <button key={b.id} type="button" role="radio" aria-checked={buttonShape === b.id} className={buttonShape === b.id ? 'is-on' : undefined} onClick={() => setButtonShape(b.id)}>
                {b.name}
              </button>
            ))}
          </div>
        </div>

        <div className="ap-row">
          <div className="ap-row-head">
            <span className="ap-row-label" id="font-label">Font</span>
          </div>
          <div className="theme-seg theme-seg--wrap" role="radiogroup" aria-labelledby="font-label">
            {FONTS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={fontId === f.id}
                className={fontId === f.id ? 'is-on' : undefined}
                style={{ fontFamily: f.stack }}
                onClick={() => setFontId(f.id as FontId)}
              >
                {f.name}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
