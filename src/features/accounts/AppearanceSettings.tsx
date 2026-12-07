import { PanelTop, Palette } from 'lucide-react';
import { cx } from '../../lib/cx';
import { ACCENTS, findTheme, THEMES, useAppearance } from '../../lib/themes';

/** Выбор темы и цвета акцента, как в ManagerPassword: плитки с превью темы и кружки акцентов. */
export function AppearanceSettings() {
  const theme = useAppearance((s) => s.theme);
  const accent = useAppearance((s) => s.accent);
  const setTheme = useAppearance((s) => s.setTheme);
  const setAccent = useAppearance((s) => s.setAccent);
  const titlebar = useAppearance((s) => s.titlebar);
  const setTitlebar = useAppearance((s) => s.setTitlebar);
  const current = findTheme(theme);
  const themeAccent = current.accent;

  return (
    <>
      <section className="mt-4">
        <h3 className="text-sm font-medium text-ink-2">Тема</h3>
        <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Тема">
          {THEMES.map((t) => {
            const on = theme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setTheme(t.id)}
                className="flex flex-col gap-1.5 rounded-[8px] border-2 p-2 text-left transition-transform duration-200 hover:-translate-y-0.5"
                style={{ background: t.vars.bg, borderColor: on ? t.accent : t.vars.line }}
              >
                <span
                  className="flex flex-col gap-1 rounded-[5px] border p-1.5"
                  style={{ background: t.vars.surface, borderColor: t.vars.line }}
                  aria-hidden
                >
                  <span className="size-2.5 rounded-full" style={{ background: t.accent }} />
                  <span className="h-1 w-4/5 rounded-[2px]" style={{ background: t.vars['text-dim'] }} />
                  <span className="h-1 w-1/2 rounded-[2px]" style={{ background: t.vars.line }} />
                </span>
                <span className="truncate text-xs font-semibold" style={{ color: t.vars.text }}>
                  {t.name}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="mt-4">
        <h3 className="text-sm font-medium text-ink-2">Цвет акцента</h3>
        <p className="mt-0.5 text-xs text-ink-3">Кнопки, выделение и «я» в матчах. Можно взять цвет темы или свой.</p>
        <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Цвет акцента">
          <button
            type="button"
            role="radio"
            aria-checked={accent === 'theme'}
            onClick={() => setAccent('theme')}
            className={swatch(accent === 'theme', 'pr-3 pl-2')}
          >
            <span className="size-4 rounded-full" style={{ background: themeAccent }} />
            <Palette size={14} />
            Как в теме
          </button>
          {ACCENTS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={accent === c}
              aria-label={`Цвет ${c}`}
              onClick={() => setAccent(c)}
              className={swatch(accent === c, 'w-8 justify-center')}
            >
              <span className="size-4 rounded-full" style={{ background: c }} />
            </button>
          ))}
        </div>
      </section>

      <section className="mt-4">
        <h3 className="text-sm font-medium text-ink-2">Верхняя панель окна</h3>
        <p className="mt-0.5 text-xs text-ink-3">Полоса с названием и кнопками «свернуть», «развернуть», «закрыть».</p>
        <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Цвет верхней панели">
          <button
            type="button"
            role="radio"
            aria-checked={titlebar === 'theme'}
            onClick={() => setTitlebar('theme')}
            className={swatch(titlebar === 'theme', 'pr-3 pl-2')}
          >
            <span className="size-4 rounded-full ring-1 ring-line ring-inset" style={{ background: current.vars.panel }} />
            <PanelTop size={14} />
            Как в теме
          </button>
          {ACCENTS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={titlebar === c}
              aria-label={`Цвет ${c}`}
              onClick={() => setTitlebar(c)}
              className={swatch(titlebar === c, 'w-8 justify-center')}
            >
              <span className="size-4 rounded-full" style={{ background: c }} />
            </button>
          ))}
        </div>
      </section>
    </>
  );
}

function swatch(on: boolean, extra: string) {
  return cx(
    'inline-flex h-8 items-center gap-1.5 rounded-full border bg-panel text-xs font-medium transition-colors',
    on ? 'border-ink text-ink' : 'border-line text-ink-2 hover:border-ink-4',
    extra,
  );
}
