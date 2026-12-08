import { useQueryClient } from '@tanstack/react-query';
import { useLiveGame } from '../../app/queries';
import { useSubjectPuuid, useUi } from '../../app/store';
import { Switch } from '../../components/overlay';
import { mock } from '../../lib/api';
import { SettingsGroup } from './ui';

/** Переключатели превью в браузере: состояния, которые иначе ждать долго (ключ истёк, клиент LoL, 429, лайв-игра). */
export function MockSettings() {
  const qc = useQueryClient();
  const keyStatus = useUi((s) => s.keyStatus);
  const bumpLiveEpoch = useUi((s) => s.bumpLiveEpoch);
  const subject = useSubjectPuuid();
  const { data: live } = useLiveGame(subject);

  return (
    <SettingsGroup title="Состояния для проверки" hint="Есть только в превью в браузере: в приложении этого раздела нет.">
      <div className="max-w-[560px] divide-y divide-line-soft">
        <Switch label="Ключ истёк" hint="Баннер ошибки ключа и красная отметка у «Состояния»" checked={keyStatus === 'expired'} onChange={(v) => mock.setKeyExpired(v)} />
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-sm">Клиент LoL</span>
          <div className="flex shrink-0 gap-1">
            {(
              [
                ['off', 'Нет'],
                ['own', 'Свой'],
                ['new', 'Новый'],
              ] as const
            ).map(([mode, label]) => (
              <button key={mode} type="button" className="btn btn-secondary h-8 px-2.5" onClick={() => mock.setLcu(mode)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-sm">Крестик окна (вопрос при первом закрытии)</span>
          <button type="button" className="btn btn-secondary h-8 px-3" onClick={() => mock.requestClose()}>
            Нажать
          </button>
        </div>
        <div className="flex items-center justify-between gap-3 py-2">
          <span className="text-sm">Riot ответил 429 (Retry-After 12 с)</span>
          <button type="button" className="btn btn-secondary h-8 px-3" onClick={() => mock.rateLimited(12)}>
            Показать
          </button>
        </div>
        {subject && (
          <Switch
            label="Открытый профиль сейчас в игре"
            hint="Вкладка «Текущая игра» и отметка в панели"
            checked={!!live}
            onChange={async (v) => {
              mock.setLive(subject, v);
              await qc.invalidateQueries({ queryKey: ['live', subject] });
            }}
          />
        )}
        {live && (
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-sm">Загрузить историю игроков заново</span>
            <button
              type="button"
              className="btn btn-secondary h-8 px-3"
              onClick={() => {
                mock.restartLiveForms(live);
                bumpLiveEpoch();
                useUi.getState().closeSettings();
                useUi.getState().setTab('live');
              }}
            >
              Повторить
            </button>
          </div>
        )}
        {live && subject && (
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-sm">Игра закончилась (матч через 2,5 с)</span>
            <button type="button" className="btn btn-secondary h-8 px-3" onClick={() => mock.endGame(subject)}>
              Завершить
            </button>
          </div>
        )}
      </div>
    </SettingsGroup>
  );
}
