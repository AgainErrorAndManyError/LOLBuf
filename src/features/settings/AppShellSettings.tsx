import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Segmented } from '../../components/misc';
import { Switch } from '../../components/overlay';
import { getAppSettings, setAppSettings } from '../../lib/api';
import type { AppSettingsDto } from '../../lib/types';
import { SettingsGroup } from './ui';

/** «Приложение»: что делает крестик, автозапуск с Windows и «сразу в трей». Меняется сразу, без кнопки «Сохранить». */
export function AppShellSettings() {
  const qc = useQueryClient();
  const { data: s } = useQuery({ queryKey: ['app-settings'], queryFn: getAppSettings });
  const save = useMutation({
    mutationFn: setAppSettings,
    onMutate: (next) => qc.setQueryData(['app-settings'], next),
    onSettled: (data, error) => {
      if (data) qc.setQueryData(['app-settings'], data);
      if (error) qc.invalidateQueries({ queryKey: ['app-settings'] });
    },
  });
  if (!s) return null;
  const update = (patch: Partial<AppSettingsDto>) => save.mutate({ ...s, ...patch });
  const error = save.error ? (save.error instanceof Error ? save.error.message : String(save.error)) : s.autostartError;

  return (
    <>
      <SettingsGroup
        title="Крестик в рамке окна"
        hint="В трее LolBuff продолжает работать: ловит начало игры и записывает LP до и после неё. Открыть окно — щелчок по значку LolBuff в трее, выйти — «Выход» в его меню."
      >
        <Segmented
          label="Крестик в рамке окна"
          value={s.closeToTray ? 'tray' : 'close'}
          options={[
            { value: 'close', label: 'Закрывает LolBuff' },
            { value: 'tray', label: 'Прячет в трей' },
          ]}
          onChange={(v) => update({ closeToTray: v === 'tray', closeAsked: true })}
        />
      </SettingsGroup>

      <SettingsGroup title="Запуск">
        <div className="-mt-1 max-w-[560px] divide-y divide-line-soft">
          <Switch
            label="Запускать вместе с Windows"
            hint="LolBuff откроется сам при входе в систему."
            checked={s.autostart}
            onChange={(v) => update(v ? { autostart: true, autostartAsked: true } : { autostart: false, startHidden: false, autostartAsked: true })}
          />
          <Switch
            label="При автозапуске сразу прятать в трей"
            hint="Окно не появится: LolBuff будет ждать игру в трее."
            checked={s.startHidden}
            disabled={!s.autostart}
            onChange={(v) => update({ startHidden: v })}
          />
        </div>
        {error && <p className="mt-2 text-xs text-loss">{error}</p>}
      </SettingsGroup>
    </>
  );
}
