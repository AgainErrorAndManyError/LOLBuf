import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppWindow, PanelBottomClose, Power } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useAccounts } from '../../app/queries';
import { Modal, Switch } from '../../components/overlay';
import { closeMain, getAppSettings, onCloseRequested, setAppSettings } from '../../lib/api';
import { cx } from '../../lib/cx';
import type { AppSettingsDto } from '../../lib/types';
import { Spinner } from './ui';

/** Через сколько после запуска спросить про автозапуск: сначала пусть приложение откроется. */
const AUTOSTART_DELAY_MS = 2500;

function useAppSettings() {
  return useQuery({ queryKey: ['app-settings'], queryFn: getAppSettings });
}

/**
 * Вопросы оболочки, которые приложение задаёт один раз:
 * - при первом нажатии крестика — закрывать LolBuff или прятать в трей;
 * - после первого своего аккаунта — запускать ли вместе с Windows.
 * Ответ сохраняется в «Приложение» и меняется там же.
 */
export function ShellPrompts() {
  const [closing, setClosing] = useState(false);
  useEffect(() => onCloseRequested(() => setClosing(true)), []);
  return (
    <>
      <CloseChoiceDialog open={closing} onDone={() => setClosing(false)} />
      <AutostartPrompt suppressed={closing} />
    </>
  );
}

function useSave() {
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const save = async (next: AppSettingsDto) => {
    setPending(true);
    try {
      qc.setQueryData(['app-settings'], await setAppSettings(next));
    } finally {
      setPending(false);
    }
  };
  return { save, pending };
}

function CloseChoiceDialog({ open, onDone }: { open: boolean; onDone: () => void }) {
  const { data: s } = useAppSettings();
  const { save, pending } = useSave();
  const [toTray, setToTray] = useState(true);

  const cancel = () => {
    onDone();
    closeMain(false).catch(() => {});
  };
  const confirm = async () => {
    if (!s) return;
    try {
      await save({ ...s, closeToTray: toTray, closeAsked: true });
    } catch {
      // Не сохранилось — всё равно выполняем выбор: спросим снова в следующий раз.
    }
    onDone();
    await closeMain(true).catch(() => {});
  };

  return (
    <Modal open={open} onClose={cancel} title="Закрыть LolBuff?" width={460}>
      <p className="-mt-2 mb-4 text-sm text-ink-3">Что делать крестику окна? Выбор запомнится, поменять его можно в настройках, раздел «Приложение».</p>
      <div role="radiogroup" aria-label="Что делает крестик" className="flex flex-col gap-2">
        <Choice
          on={toTray}
          onSelect={() => setToTray(true)}
          icon={<PanelBottomClose size={18} />}
          title="Прятать в трей"
          hint="LolBuff останется рядом с часами: поймает начало игры и запишет LP. Выйти — «Выход» в меню значка."
        />
        <Choice on={!toTray} onSelect={() => setToTray(false)} icon={<Power size={18} />} title="Закрывать полностью" hint="Приложение завершится вместе с окном." />
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={cancel} disabled={pending}>
          Не закрывать
        </button>
        <button type="button" className="btn btn-primary min-w-28" onClick={confirm} disabled={pending || !s}>
          {pending && <Spinner />}
          {toTray ? 'Спрятать' : 'Закрыть'}
        </button>
      </div>
    </Modal>
  );
}

function Choice({ on, onSelect, icon, title, hint }: { on: boolean; onSelect: () => void; icon: ReactNode; title: string; hint: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onSelect}
      className={cx(
        'flex items-start gap-3 rounded-[10px] border px-3.5 py-3 text-left transition-[border-color,background-color] duration-200',
        on ? 'border-brass/70 bg-raised' : 'border-line-soft hover:border-line',
      )}
    >
      <span className={cx('mt-0.5 shrink-0 transition-colors duration-200', on ? 'text-brass' : 'text-ink-3')}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-medium text-ink">{title}</span>
        <span className="mt-0.5 block text-sm text-ink-3">{hint}</span>
      </span>
      <span
        aria-hidden
        className={cx('mt-1 size-4 shrink-0 rounded-full border-2 transition-colors duration-200', on ? 'border-brass bg-brass shadow-[inset_0_0_0_2px_var(--color-panel)]' : 'border-line')}
      />
    </button>
  );
}

/** Один раз, когда уже есть свой аккаунт: «Запускать вместе с Windows?». Ответ (любой) больше не спрашиваем. */
function AutostartPrompt({ suppressed }: { suppressed: boolean }) {
  const { data: s } = useAppSettings();
  const { data: accounts } = useAccounts();
  const { save, pending } = useSave();
  const [ready, setReady] = useState(false);
  const [hidden, setHidden] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const due = !!s && !s.autostartAsked && !s.autostart && !!accounts?.length;
  useEffect(() => {
    if (!due) return;
    const t = setTimeout(() => setReady(true), AUTOSTART_DELAY_MS);
    return () => clearTimeout(t);
  }, [due]);

  const answer = async (enable: boolean) => {
    if (!s) return;
    setError(null);
    try {
      await save(enable ? { ...s, autostart: true, startHidden: hidden, autostartAsked: true } : { ...s, autostartAsked: true });
      setReady(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Modal open={due && ready && !suppressed} onClose={() => answer(false)} title="Запускать вместе с Windows?" width={460}>
      <div className="-mt-2 flex items-start gap-3">
        <AppWindow size={18} className="mt-0.5 shrink-0 text-brass" aria-hidden />
        <p className="text-sm text-ink-3">
          LolBuff будет открываться сам при входе в систему — начало игры и LP запишутся, даже если вы забыли его запустить. Поменять можно в
          настройках, раздел «Приложение».
        </p>
      </div>
      <div className="mt-3 rounded-[8px] bg-ground px-3">
        <Switch label="Сразу прятать в трей" hint="Окно не появится: LolBuff будет ждать игру рядом с часами." checked={hidden} onChange={setHidden} />
      </div>
      {error && <p className="mt-2 text-xs text-loss">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={() => answer(false)} disabled={pending}>
          Не сейчас
        </button>
        <button type="button" className="btn btn-primary min-w-28" onClick={() => answer(true)} disabled={pending}>
          {pending && <Spinner />}
          Запускать
        </button>
      </div>
    </Modal>
  );
}
