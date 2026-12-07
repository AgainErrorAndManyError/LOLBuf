import { useProfile } from '../../app/queries';
import { useUi } from '../../app/store';
import { Segmented, Skeleton } from '../../components/misc';
import { FILTER_RU } from '../../lib/format';
import type { QueueFilter } from '../../lib/types';
import { MatchList } from '../matches/MatchList';
import { RecentSummary } from '../matches/RecentSummary';
import { ChampionMastery } from './ChampionMastery';
import { LpChart } from './LpChart';
import { PlayStyle } from './PlayStyle';
import { RankCard } from './RankCard';
import { SeasonChampions } from './SeasonChampions';

const FILTERS: QueueFilter[] = ['all', 'solo', 'flex', 'normal'];

export function StatsView({ puuid }: { puuid: string }) {
  const { data: profile } = useProfile(puuid);
  const filter = useUi((s) => s.queueFilter);
  const setFilter = useUi((s) => s.setQueueFilter);
  // Чужой профиль: без чемпионов сезона, графика LP и стиля игры (для них нужна вся история сезона
  // или наши снимки LP) — вместо них мастерство чемпионов, один запрос к Riot.
  const own = profile?.account.isOwn;

  return (
    <div className="grid gap-5 pt-5 min-[1180px]:grid-cols-[360px_minmax(0,1fr)]">
      {/* Свой профиль: ранги → чемпионы сезона → график LP → стиль игры. Чужой: ранги → мастерство.
          Узкое окно: левая колонка встаёт над лентой двумя столбцами (ранги и чемпионы | график и стиль). */}
      <aside className="grid content-start items-start gap-3 md:max-[1179px]:grid-cols-2" aria-label="Ранги и сезон">
        <div className="space-y-3">
          {profile ? (
            <>
              <RankCard title="Соло/Дуо" entry={profile.solo} peak={profile.peakSolo} />
              <RankCard title="Флекс" entry={profile.flex} peak={profile.peakFlex} />
            </>
          ) : (
            <>
              <Skeleton className="h-[150px] rounded-[10px]" />
              <Skeleton className="h-12 rounded-[10px]" />
            </>
          )}
          {own === true && <SeasonChampions key={puuid} puuid={puuid} />}
        </div>
        <div className="space-y-3">
          {own === true && (
            <>
              <LpChart key={puuid} profile={profile!} />
              <PlayStyle puuid={puuid} />
            </>
          )}
          {own === false && <ChampionMastery key={puuid} puuid={puuid} />}
        </div>
      </aside>

      <section className="min-w-0 space-y-3" aria-label="Матчи">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-md font-semibold">Последние игры</h2>
          <Segmented label="Очередь" value={filter} onChange={setFilter} options={FILTERS.map((f) => ({ value: f, label: FILTER_RU[f] }))} />
        </div>
        <RecentSummary puuid={puuid} />
        <MatchList puuid={puuid} />
      </section>
    </div>
  );
}
