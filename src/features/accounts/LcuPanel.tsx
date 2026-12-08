import { LoaderCircle, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { useUi } from '../../app/store';
import { lcuPhaseLabel } from '../../lib/lcu';
import { profileIcon } from '../../lib/staticData';
import type { AccountDto, LcuAccountDto } from '../../lib/types';
import { cx } from '../../lib/cx';
import { useAddOwnAccount } from './useAddOwnAccount';

function toAccount(a: LcuAccountDto & { puuid: string }): AccountDto {
  return { puuid: a.puuid, gameName: a.gameName, tagLine: a.tagLine, platform: 'EUW1', profileIconId: a.profileIconId, summonerLevel: a.summonerLevel, isOwn: a.own, updatedAt: 0 };
}

/** Добавить аккаунт из клиента в «Мои аккаунты». Только по нажатию: сами не добавляем. */
function useAddFromClient(a: LcuAccountDto | null | undefined) {
  const addOwn = useAddOwnAccount();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const add = async () => {
    if (!a?.puuid) return;
    setPending(true);
    setFailed(false);
    try {
      await addOwn(toAccount({ ...a, puuid: a.puuid }));
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  };
  return { add, pending, failed };
}

/** Блок «Клиент League of Legends» в настройках: подключён ли, кто вошёл, что это даёт. */
export function LcuSettings() {
  const lcu = useUi((s) => s.lcu);
  const account = lcu?.connected ? lcu.account : null;
  const { add, pending, failed } = useAddFromClient(account);
  const phase = lcu?.connected ? lcuPhaseLabel(lcu.phase) || 'главное меню' : '';

  return (
    <section className="mt-4">
      <h3 className="text-sm font-medium text-ink-2">Клиент League of Legends</h3>
      <div className="mt-1.5 flex items-center gap-2 text-sm">
        <span
          aria-hidden
          className={cx('size-2 shrink-0 rounded-full', lcu?.connected ? (lcu.gameId ? 'bg-brass' : 'bg-win') : 'ring-[1.5px] ring-ink-4 ring-inset')}
        />
        <span className="font-medium">{lcu?.connected ? 'Подключён' : 'Не найден'}</span>
        {phase && <span className="text-ink-3">· {phase}</span>}
      </div>
      {account && (
        <div className="mt-2 flex h-9 items-center gap-2 rounded-[6px] bg-ground px-2 text-sm">
          <img src={profileIcon(account.profileIconId)} alt="" className="size-6 shrink-0 rounded-full bg-raised" draggable={false} />
          <span className="min-w-0 flex-1 truncate">
            {account.gameName}
            <span className="text-ink-3">#{account.tagLine}</span>
          </span>
          {account.own ? (
            <span className="shrink-0 text-xs text-ink-3">мой аккаунт</span>
          ) : account.puuid ? (
            <button type="button" className="btn btn-secondary h-7 shrink-0 px-2.5 text-xs" disabled={pending} onClick={add}>
              {pending ? <LoaderCircle size={12} className="animate-spin-slow" /> : <UserPlus size={13} />}
              В мои
            </button>
          ) : (
            <span className="shrink-0 text-xs text-ink-3">не найден в Riot API</span>
          )}
        </div>
      )}
      {failed && <p className="mt-1 text-xs text-loss">Не удалось добавить: нет связи с Riot API или ключ не принят.</p>}
      <p className="mt-2 text-xs text-ink-3">
        {lcu?.connected
          ? 'Начало и конец игры, LP до и после неё и роли союзников берём из клиента — без запросов к Riot API. Проверка игры через Riot API раз в 2 минуты выключена.'
          : 'Запустите League of Legends — LolBuff подключится сам: выберет ваш аккаунт и откроет «Текущую игру» с её началом. Пока клиента нет, игру проверяем через Riot API раз в 2 минуты.'}
      </p>
    </section>
  );
}

/**
 * В клиент вошли аккаунтом, которого нет в «Моих»: предложить добавить. «Не сейчас» запоминается для этого аккаунта.
 */
export function LcuAccountBanner() {
  const lcu = useUi((s) => s.lcu);
  const dismissed = useUi((s) => s.dismissedLcu);
  const dismiss = useUi((s) => s.dismissLcu);
  const account = lcu?.connected ? lcu.account : null;
  const { add, pending, failed } = useAddFromClient(account);
  if (!account?.puuid || account.own || dismissed.includes(account.puuid)) return null;
  const puuid = account.puuid;

  return (
    <div role="status" className="animate-fade border-b border-win-line bg-win-tint">
      <div className="mx-auto flex max-w-[1440px] items-center gap-3 px-4 py-2.5">
        <img src={profileIcon(account.profileIconId)} alt="" className="size-8 shrink-0 rounded-full bg-raised" draggable={false} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">
            В клиенте LoL — {account.gameName}
            <span className="font-normal text-ink-3">#{account.tagLine}</span>
          </p>
          <p className="text-xs text-ink-2">
            {failed
              ? 'Не удалось добавить: нет связи с Riot API или ключ не принят. Попробуйте ещё раз.'
              : 'Этого аккаунта нет в ваших. Добавьте его, чтобы видеть его игры, считать ±LP и сразу открывать текущую игру.'}
          </p>
        </div>
        <button type="button" className="btn btn-primary shrink-0" disabled={pending} onClick={add}>
          {pending ? <LoaderCircle size={14} className="animate-spin-slow" /> : <UserPlus size={15} />}
          Добавить в мои
        </button>
        <button type="button" className="btn btn-ghost shrink-0" disabled={pending} onClick={() => dismiss(puuid)}>
          Не сейчас
        </button>
      </div>
    </div>
  );
}
