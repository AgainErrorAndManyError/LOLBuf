import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useState } from 'react';
import { useUi } from '../app/store';
import { IN_TAURI } from '../lib/api';
import { lcuPhaseLabel } from '../lib/lcu';

type Win = ReturnType<typeof getCurrentWindow>;

/**
 * Своя верхняя панель окна вместо системной (как в ManagerPassword): её цвет выбирается в настройках.
 * За пустое место панель перетаскивается, двойной щелчок разворачивает окно — как у обычного окна Windows.
 * Значки кнопок — из системного шрифта Segoe Fluent Icons (Windows 11) / Segoe MDL2 Assets (Windows 10).
 */
export function Titlebar() {
  const [maximized, setMaximized] = useState(false);
  const [focused, setFocused] = useState(true);

  useEffect(() => {
    if (!IN_TAURI) return;
    const win = getCurrentWindow();
    const unlisten: Array<() => void> = [];
    let alive = true;
    const sync = () => win.isMaximized().then((m) => alive && setMaximized(m), () => {});
    sync();
    win.onResized(sync).then((u) => (alive ? unlisten.push(u) : u()));
    win.onFocusChanged(({ payload }) => alive && setFocused(payload)).then((u) => (alive ? unlisten.push(u) : u()));
    return () => {
      alive = false;
      unlisten.forEach((u) => u());
    };
  }, []);

  // Рамка окна (body::after) прячется у развёрнутого окна и тускнеет у неактивного.
  useEffect(() => {
    const root = document.documentElement.classList;
    root.toggle('is-window-maximized', maximized);
    root.toggle('is-window-blurred', !focused);
  }, [maximized, focused]);

  const act = (fn: (w: Win) => Promise<void>) => () => {
    if (IN_TAURI) fn(getCurrentWindow()).catch(() => {});
  };

  return (
    <header className={`titlebar${focused ? '' : ' is-blurred'}`} data-tauri-drag-region>
      {/* силуэт значка цветом текста панели — подходит к любой теме и цвету панели */}
      <svg className="titlebar-icon" viewBox="0 0 32 32" aria-hidden>
        <path d="M9 7v18h9" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
        <path
          d="M17 7h3.5a4 4 0 0 1 0 8H17m0 0h4.5a5 5 0 0 1 0 10H17"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity=".75"
        />
      </svg>
      <span className="titlebar-title">LolBuff</span>
      <LcuIndicator />
      <div className="titlebar-controls">
        <button type="button" className="tb-btn" onClick={act((w) => w.minimize())} aria-label="Свернуть" tabIndex={-1}>
          <span className="tb-glyph">{''}</span>
        </button>
        <button
          type="button"
          className="tb-btn"
          onClick={act((w) => w.toggleMaximize())}
          aria-label={maximized ? 'Восстановить' : 'Развернуть'}
          tabIndex={-1}
        >
          <span className="tb-glyph">{maximized ? '' : ''}</span>
        </button>
        <button type="button" className="tb-btn tb-close" onClick={act((w) => w.close())} aria-label="Закрыть" tabIndex={-1}>
          <span className="tb-glyph">{''}</span>
        </button>
      </div>
    </header>
  );
}

/** Клиент LoL в рамке окна: «подключён» (с фазой, если она важна), «не найден». Подробности — в настройках. */
function LcuIndicator() {
  const lcu = useUi((s) => s.lcu);
  if (!lcu) return null;
  const phase = lcu.connected ? lcuPhaseLabel(lcu.phase) : '';
  const inGame = lcu.connected && !!lcu.gameId;
  const text = !lcu.connected ? 'Клиент LoL не найден' : phase ? `Клиент LoL · ${phase}` : 'Клиент LoL подключён';
  return (
    <span className="titlebar-lcu" data-state={inGame ? 'game' : lcu.connected ? 'on' : 'off'} role="status" aria-live="polite">
      <span className="titlebar-lcu-dot" aria-hidden />
      {text}
    </span>
  );
}
