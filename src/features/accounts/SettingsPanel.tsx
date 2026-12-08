import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAccounts, useLiveGame } from '../../app/queries';
import { useSubjectPuuid, useUi } from '../../app/store';
import { Switch } from '../../components/overlay';
import { getBackendStatus, IN_TAURI, mock, onRateStatus, onSyncProgress, reloadEnv, removeAccount } from '../../lib/api';
import { cx } from '../../lib/cx';
import { profileIcon } from '../../lib/staticData';
import type { AccountDto, BackendStatusDto } from '../../lib/types';
import { AppearanceSettings } from './AppearanceSettings';
import { SiteLinksSettings } from '../profile/SiteLinksSettings';
import { LcuSettings } from './LcuPanel';
import { LiveSearchSettings } from '../live/LiveSearchSettings';
import { LoadOrderSettings } from '../live/LoadOrderSettings';

export function SettingsPanel({ onAddAccount }: { onAddAccount: () => void }) {
  const qc = useQueryClient();
  const { data: accounts } = useAccounts();
  const keyStatus = useUi((s) => s.keyStatus);
  const bumpLiveEpoch = useUi((s) => s.bumpLiveEpoch);
  const subject = useSubjectPuuid();
  // Переключатели макета; в приложении не спрашиваем Riot о чужом профиле при открытии настроек.
  const { data: live } = useLiveGame(subject, !IN_TAURI);
  const [reloading, setReloading] = useState(false);

  return (
    <div className="flex min-h-full flex-col p-4">
      <h2 className="text-base font-semibold">Настройки</h2>

      <section className="mt-3">
        <h3 className="text-sm font-medium text-ink-2">Мои аккаунты</h3>
        <ul className="mt-1.5">
          {accounts?.map((a) => (
            <OwnAccountRow key={a.puuid} a={a} />
          ))}
        </ul>
        <button type="button" className="btn btn-secondary mt-2.5 h-8 w-full" onClick={onAddAccount}>
          <Plus size={15} strokeWidth={2.25} />
          Добавить аккаунт
        </button>
      </section>

      <LcuSettings />

      {/* «Текущая игра»: при слиянии с новыми настройками — в её категорию. */}
      <LiveSearchSettings />
      <LoadOrderSettings />

      <AppearanceSettings />

      <SiteLinksSettings />

      {!IN_TAURI && (
      <section className="mt-4">
        <h3 className="text-sm font-medium text-ink-2">Только для макета</h3>
        <div className="mt-1 divide-y divide-line-soft">
          <Switch
            label="Ключ истёк"
            hint="Показать баннер ошибки ключа"
            checked={keyStatus === 'expired'}
            onChange={(v) => mock.setKeyExpired(v)}
          />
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
          {live && subject && (
            <div className="flex items-center justify-between gap-3 py-2">
              <span className="text-sm">Игра закончилась (матч через 2,5 с)</span>
              <button type="button" className="btn btn-secondary h-8 px-3" onClick={() => mock.endGame(subject)}>
                Завершить
              </button>
            </div>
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
                  useUi.getState().setTab('live');
                }}
              >
                Повторить
              </button>
            </div>
          )}
        </div>
      </section>
      )}

      {/* Отступ над нижним блоком, когда панель заполнена целиком и mt-auto сжимается в ноль. */}
      <div className="h-4 shrink-0" aria-hidden />
      {/* Ключ и состояние бэкенда — одним блоком, прижатым к низу панели. */}
      <section className="mt-auto rounded-[8px] bg-ground p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-medium">Ключ Riot API</h3>
            <p className={cx('mt-0.5 text-xs', keyStatus === 'ok' ? 'text-ink-3' : 'text-loss')}>
              {keyStatus === 'ok' ? 'Работает. Лимит: 20 запросов в секунду, 100 за 2 минуты.' : 'Истёк. Замените RIOT_API_KEY в .env.'}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary h-8 px-3"
            disabled={reloading}
            onClick={async () => {
              setReloading(true);
              try {
                await reloadEnv();
              } catch {
                // Нет связи с Riot: статус ключа не изменился, баннер покажет ошибку при следующем запросе.
              } finally {
                setReloading(false);
              }
            }}
          >
            {reloading && <LoaderCircle size={14} className="animate-spin-slow" />}
            Перечитать .env
          </button>
        </div>
        <p className="mt-2 text-xs text-ink-3">Файл .env лежит рядом с LolBuff.exe.</p>
        {IN_TAURI && <BackendStatus />}
      </section>
    </div>
  );
}

/**
 * Свой аккаунт в настройках. Удаление подтверждается в той же строке, без отдельного окна.
 * Удаляется только отметка «мой»: скачанные матчи остаются, профиль можно открыть поиском как чужой.
 */
function OwnAccountRow({ a }: { a: AccountDto }) {
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => removeAccount(a.puuid),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['accounts'] });
      await qc.invalidateQueries({ queryKey: ['profile', a.puuid] });
    },
  });

  return (
    <li className={cx('-mx-2 flex h-9 items-center gap-2 rounded-[6px] px-2 text-sm', confirming && 'bg-loss/10')}>
      <img src={profileIcon(a.profileIconId)} alt="" className="size-6 shrink-0 rounded-full bg-raised" draggable={false} />
      {confirming ? (
        <>
          <span className="min-w-0 flex-1 truncate">
            Удалить <span className="font-medium">{a.gameName}</span>?
          </span>
          <button
            type="button"
            className="btn h-7 shrink-0 bg-loss px-2.5 text-xs font-semibold text-white hover:bg-loss/85"
            disabled={remove.isPending}
            autoFocus
            onClick={() => remove.mutate()}
          >
            {remove.isPending && <LoaderCircle size={12} className="animate-spin-slow" />}
            Удалить
          </button>
          <button type="button" className="btn btn-ghost h-7 shrink-0 px-2.5 text-xs" disabled={remove.isPending} onClick={() => setConfirming(false)}>
            Отмена
          </button>
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate">
            {a.gameName}
            <span className="text-ink-3">#{a.tagLine}</span>
          </span>
          <button
            type="button"
            className="btn btn-ghost size-7 shrink-0 p-0 text-ink-3 hover:text-loss"
            onClick={() => setConfirming(true)}
            aria-label={`Удалить ${a.gameName}#${a.tagLine} из моих аккаунтов`}
            title="Удалить из моих аккаунтов"
          >
            <Trash2 size={14} />
          </button>
        </>
      )}
      {remove.isError && <span className="sr-only">Не удалось удалить аккаунт</span>}
    </li>
  );
}

/** Состояние бэкенда: занятость лимитов Riot API, очередь запросов, докачка сезона. */
function BackendStatus() {
  const { data: accounts } = useAccounts();
  const [st, setSt] = useState<BackendStatusDto | null>(null);
  useEffect(() => {
    let alive = true;
    getBackendStatus().then((s) => alive && setSt(s));
    const offRate = onRateStatus((rate) => setSt((prev) => (prev ? { ...prev, rate } : prev)));
    const offSync = onSyncProgress((p) =>
      setSt((prev) => (prev ? { ...prev, progress: [...prev.progress.filter((x) => x.puuid !== p.puuid || x.phase !== p.phase), p] } : prev)),
    );
    return () => {
      alive = false;
      offRate();
      offSync();
    };
  }, []);
  if (!st) return null;
  const queued = st.rate.queued.reduce((a, b) => a + b, 0);
  const name = (puuid: string) => accounts?.find((a) => a.puuid === puuid)?.gameName ?? puuid.slice(0, 8);
  const season = st.progress.filter((p) => p.phase === 'season' && (p.running || p.total > 0));
  return (
    <div className="mt-3 border-t border-line-soft pt-3">
      <h3 className="text-sm font-medium">Состояние</h3>
      <dl className="mt-1.5 space-y-1 text-xs text-ink-3">
        <div className="flex justify-between gap-3">
          <dt>Запросов к Riot с запуска</dt>
          <dd className="text-ink-2 tabular-nums">{st.rate.total}</dd>
        </div>
        {st.rate.windows.map((w) => (
          <div key={`${w.host}-${w.windowSecs}`} className="flex justify-between gap-3">
            <dt>
              {w.host === 'europe' ? 'Матчи' : 'Ранги и игра'}: за {w.windowSecs === 1 ? 'секунду' : w.windowSecs === 120 ? '2 минуты' : `${w.windowSecs} с`}
            </dt>
            <dd className="text-ink-2 tabular-nums">
              {w.used} / {w.limit}
            </dd>
          </div>
        ))}
        {(queued > 0 || st.rate.blockedSecs > 0) && (
          <div className="flex justify-between gap-3">
            <dt>В очереди</dt>
            <dd className="text-ink-2 tabular-nums">
              {queued}
              {st.rate.blockedSecs > 0 && `, пауза ${st.rate.blockedSecs} с`}
            </dd>
          </div>
        )}
        {season.map((p) => (
          <div key={p.puuid} className="flex justify-between gap-3">
            <dt>Сезон {name(p.puuid)}</dt>
            <dd className="text-ink-2 tabular-nums">{p.running ? `докачка ${p.done} / ${p.total}` : `докачано ${p.done}`}</dd>
          </div>
        ))}
        {!st.backfillEnabled && <p>Фоновая докачка сезона выключена.</p>}
        {st.backfillEnabled && st.backfillLimit != null && <p>Докачка ограничена: {st.backfillLimit} матчей за проход.</p>}
      </dl>
    </div>
  );
}
