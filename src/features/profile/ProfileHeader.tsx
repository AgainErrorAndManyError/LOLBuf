import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, RefreshCw, UserPlus } from 'lucide-react';
import { useLiveCheck, useLiveGame, useProfile } from '../../app/queries';
import { useUi } from '../../app/store';
import { CopyButton, Skeleton, TimeAgo } from '../../components/misc';
import { RankEmblem } from '../../components/Rank';
import { addAccount, ApiError, refreshProfile } from '../../lib/api';
import { pct } from '../../lib/format';
import { rankLabel } from '../../lib/rank';
import { profileIcon } from '../../lib/staticData';
import type { KeyStatus, LeagueEntryDto, ProfileDto } from '../../lib/types';
import { SiteLinks } from './SiteLinks';

export function ProfileHeader({ puuid }: { puuid: string }) {
  const { data: profile } = useProfile(puuid);
  if (!profile) return <HeaderSkeleton />;
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-10 gap-y-6 pt-6 pb-5">
      <Identity profile={profile} />
      {/* Ранг; кнопки профиля на сайтах статистики — под ним, поверх потока: высоту шапки не меняют */}
      <div className="relative">
        <HeaderRank entry={profile.solo ?? profile.flex} />
        <div className="absolute top-full right-0 mt-5">
          <SiteLinks account={profile.account} />
        </div>
      </div>
    </header>
  );
}

function Identity({ profile }: { profile: ProfileDto }) {
  const a = profile.account;
  const riotId = `${a.gameName}#${a.tagLine}`;
  return (
    <div className="flex min-w-0 items-center gap-5">
      <div className="relative shrink-0">
        <img src={profileIcon(a.profileIconId)} alt="" width={88} height={88} className="block size-[88px] rounded-[18px] bg-raised" draggable={false} />
        <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full border-2 border-ground bg-abyss px-2 text-xs leading-5 font-semibold text-ink-2" title="Уровень призывателя">
          {a.summonerLevel}
        </span>
      </div>
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1">
          <h1 className="truncate text-2xl font-bold tracking-[-0.01em]">
            {a.gameName}
            <span className="ml-1.5 font-medium text-ink-3">#{a.tagLine}</span>
          </h1>
          <CopyButton text={riotId} label="Скопировать Riot ID" />
        </div>
        {!a.isOwn && (
          <div className="mt-1 flex items-center gap-2 text-sm">
            <span className="rounded-[4px] border border-line px-1.5 text-xs leading-[18px] text-ink-2">Чужой профиль</span>
          </div>
        )}
        <Actions profile={profile} />
      </div>
    </div>
  );
}

function Actions({ profile }: { profile: ProfileDto }) {
  const qc = useQueryClient();
  const a = profile.account;
  const refresh = useMutation({
    mutationFn: () => refreshProfile(a.puuid),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['profile', a.puuid] });
      await qc.invalidateQueries({ queryKey: ['accounts'] });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'KEY_EXPIRED') useUi.getState().setKeyStatus('expired');
    },
  });
  const add = useMutation({
    mutationFn: () => addAccount(a.puuid),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['accounts'] });
      await qc.invalidateQueries({ queryKey: ['profile', a.puuid] });
      const ui = useUi.getState();
      ui.closeForeign();
      ui.selectOwn(a.puuid);
    },
  });
  // Ошибку ключа гасим, как только ключ перечитан: баннер ушёл — подпись тоже.
  const keyStatus = useUi((s) => s.keyStatus);
  const refreshError = refreshErrorText(refresh.error, keyStatus);
  // На вкладке «Текущая игра» кнопка сразу спрашивает Riot об игре (Spectator-V5, мимо 60-секундного кэша),
  // а не обновляет статистику. Других кнопок проверки во вкладке нет.
  const onLive = useUi((s) => s.tab === 'live');
  const live = useLiveGame(a.puuid, a.isOwn || onLive);
  const liveCheck = useLiveCheck(a.puuid);
  const busy = onLive ? live.isFetching || liveCheck.checking : refresh.isPending;

  return (
    <div className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-2">
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => (onLive ? liveCheck.check() : refresh.mutate())}
        disabled={busy}
        title={onLive ? 'Заново найти текущую игру' : 'Обновить статистику и матчи'}
      >
        {busy ? <LoaderCircle size={15} className="animate-spin-slow" /> : <RefreshCw size={15} strokeWidth={2.25} />}
        {busy ? (onLive ? 'Ищем игру…' : 'Обновляем…') : 'Обновить'}
      </button>
      {!a.isOwn && (
        <button type="button" className="btn btn-secondary" onClick={() => add.mutate()} disabled={add.isPending}>
          <UserPlus size={15} strokeWidth={2.25} />
          Добавить в мои
        </button>
      )}
      <span className="text-sm text-ink-3" aria-live="polite">
        {onLive ? (
          <>
            {live.data ? 'игра найдена' : 'игры нет'}, проверено <TimeAgo ts={live.dataUpdatedAt} />
          </>
        ) : refreshError ? (
          <span className="text-loss">Не обновилось: {refreshError}</span>
        ) : (
          <>
            обновлено <TimeAgo ts={a.updatedAt} />
          </>
        )}
      </span>
    </div>
  );
}

function refreshErrorText(e: Error | null, keyStatus: KeyStatus): string | null {
  if (!e) return null;
  if (!(e instanceof ApiError)) return 'нет связи с Riot API';
  if (e.code === 'KEY_EXPIRED') return keyStatus === 'expired' ? 'ключ API истёк' : null;
  if (e.code === 'RATE_LIMITED') return 'упёрлись в лимит запросов, попробуйте через минуту';
  return 'профиль не найден';
}

/** Справа, по образцу dotabuff: победы – поражения, винрейт, эмблема. */
function HeaderRank({ entry }: { entry: LeagueEntryDto | null }) {
  if (!entry) {
    return (
      <div className="flex items-center gap-3 text-ink-3">
        <RankEmblem tier="IRON" size={64} className="opacity-25 grayscale" />
        <div>
          <div className="text-md font-semibold text-ink-2">Без ранга</div>
          <div className="text-sm">В этом сезоне ранговых игр нет</div>
        </div>
      </div>
    );
  }
  const games = entry.wins + entry.losses;
  return (
    <div className="flex items-center gap-8">
      <div>
        <div className="text-xl font-semibold">
          <span className="text-win">{entry.wins}</span>
          <span className="mx-1.5 text-ink-4">–</span>
          <span className="text-loss">{entry.losses}</span>
        </div>
        <div className="text-xs text-ink-3">победы – поражения</div>
      </div>
      <div>
        <div className="text-xl font-semibold">{pct(entry.wins / games)}</div>
        <div className="text-xs text-ink-3">винрейт</div>
      </div>
      <div className="flex items-center gap-3">
        <RankEmblem tier={entry.tier} size={72} />
        <div>
          <div className="text-xs text-ink-3">{entry.queue === 'RANKED_SOLO_5x5' ? 'Соло/Дуо' : 'Флекс'}</div>
          <div className="text-md font-semibold">{rankLabel(entry)}</div>
          <div className="text-sm text-ink-2">{entry.lp} LP</div>
        </div>
      </div>
    </div>
  );
}

function HeaderSkeleton() {
  return (
    <div className="flex items-center gap-5 pt-6 pb-5">
      <Skeleton className="size-[88px] rounded-[18px]" />
      <div className="space-y-2">
        <Skeleton className="h-7 w-56" />
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-8 w-48" />
      </div>
    </div>
  );
}
