import { Construction, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useUi } from '../../app/store';
import { usePresence } from '../../components/misc';
import { IN_TAURI } from '../../lib/api';
import { cx } from '../../lib/cx';
import { CATEGORIES, SECTIONS, type SettingsCategoryDef, type SettingsSection } from './registry';

const shown = (x: { previewOnly?: boolean; tauriOnly?: boolean }) => (x.previewOnly ? !IN_TAURI : x.tauriOnly ? IN_TAURI : true);

/**
 * Настройки на всё окно под рамкой: разделы слева, секции выбранного раздела справа. Содержимое приложения
 * под ними остаётся смонтированным (прокрутка, раскрытые матчи) и недоступным, пока настройки открыты.
 * Закрываются крестиком справа сверху и по Esc.
 */
export function SettingsScreen() {
  const open = useUi((s) => s.settingsOpen);
  const category = useUi((s) => s.settingsCategory);
  const openSettings = useUi((s) => s.openSettings);
  const close = useUi((s) => s.closeSettings);
  const { mounted, closing } = usePresence(open, 140);
  const navRef = useRef<HTMLUListElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const categories = CATEGORIES.filter(shown);
  const active = categories.find((c) => c.id === category) ?? categories[0];
  const sectionsOf = (id: SettingsCategoryDef['id']): SettingsSection[] => SECTIONS.filter((s) => s.category === id && shown(s));
  const sections = sectionsOf(active.id);

  // Фокус: при открытии — на активный раздел, при закрытии — туда, откуда открыли.
  useEffect(() => {
    if (open) {
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const raf = requestAnimationFrame(() => navRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus());
      return () => cancelAnimationFrame(raf);
    }
    returnFocus.current?.focus();
    returnFocus.current = null;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // Esc в открытом диалоге (добавление аккаунта) закрывает только диалог.
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, close]);

  // Подложка активного раздела переезжает плавно, как у вкладок аккаунтов.
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    setBox(el ? { top: el.offsetTop, height: el.offsetHeight } : null);
  }, [active.id, mounted]);

  if (!mounted) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Настройки"
      className={cx(
        'fixed inset-x-0 top-[var(--titlebar-h)] bottom-0 z-40 flex bg-ground',
        closing ? 'pointer-events-none animate-settings-out' : 'animate-settings-in',
      )}
    >
      <nav aria-label="Разделы настроек" className="flex w-56 shrink-0 flex-col border-r border-line-soft bg-abyss">
        <h2 className="flex h-14 shrink-0 items-center px-5 text-md font-semibold">Настройки</h2>
        <ul ref={navRef} className="relative flex flex-col gap-0.5 px-2.5">
          {box && (
            <li
              aria-hidden
              className="pointer-events-none absolute inset-x-2.5 rounded-[8px] bg-raised ring-1 ring-brass/50 ring-inset transition-[top,height] duration-300 ease-[cubic-bezier(0.25,1,0.5,1)]"
              style={{ top: box.top, height: box.height }}
            />
          )}
          {categories.map((c) => {
            const on = c.id === active.id;
            const Icon = c.icon;
            return (
              <li key={c.id}>
                <button
                  type="button"
                  aria-current={on ? 'page' : undefined}
                  onClick={() => openSettings(c.id)}
                  className={cx(
                    'relative flex h-10 w-full items-center gap-3 rounded-[8px] px-3 text-left text-sm font-medium transition-colors duration-200',
                    on ? 'text-ink' : 'text-ink-2 hover:bg-panel hover:text-ink',
                  )}
                >
                  <Icon size={17} strokeWidth={2} className={cx('shrink-0 transition-colors duration-200', on ? 'text-brass' : 'text-ink-3')} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{c.label}</span>
                  {sectionsOf(c.id).length === 0 && <span className="shrink-0 text-2xs font-normal text-ink-4">скоро</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="min-w-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div key={active.id} className="max-w-[1040px] animate-rise pt-8 pr-24 pb-20 pl-[72px]">
          <header className="mb-8 pr-12">
            <h1 className="text-xl font-semibold text-balance">{active.label}</h1>
            {active.description && <p className="mt-1 text-base text-ink-3">{active.description}</p>}
          </header>
          {sections.length > 0 ? (
            <div className="divide-y divide-line-soft">
              {sections.map(({ id, component: Section }) => (
                <div key={id} id={`settings-${id}`} className="flex flex-col gap-9 py-9 first:pt-0">
                  <Section />
                </div>
              ))}
            </div>
          ) : (
            <EmptyCategory c={active} />
          )}
        </div>
      </div>

      {/* Крестик с подписью «Esc» под ним — как в настройках игровых клиентов. */}
      <button
        type="button"
        onClick={close}
        aria-label="Закрыть настройки (Esc)"
        className="group absolute top-4 right-6 flex flex-col items-center gap-1 text-ink-3 transition-colors hover:text-ink"
      >
        <span className="flex size-9 items-center justify-center rounded-full border border-line transition-colors group-hover:border-ink-4 group-hover:bg-raised">
          <X size={17} strokeWidth={2.25} />
        </span>
        <span className="text-2xs font-semibold tracking-wide" aria-hidden>
          ESC
        </span>
      </button>
    </div>
  );
}

function EmptyCategory({ c }: { c: SettingsCategoryDef }) {
  return (
    <div className="flex items-start gap-4 rounded-[10px] border border-dashed border-line px-6 py-7">
      <Construction size={20} className="mt-0.5 shrink-0 text-ink-4" aria-hidden />
      <div>
        <p className="text-sm font-medium text-ink-2">Пока здесь пусто</p>
        <p className="mt-1 max-w-[56ch] text-sm text-ink-3">{c.empty ?? 'Настройки этого раздела ещё в работе.'}</p>
      </div>
    </div>
  );
}
