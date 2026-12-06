import { PanelTitle, TimeAgo } from '../../components/misc';
import { RankEmblem } from '../../components/Rank';
import { pct } from '../../lib/format';
import { rankLabel } from '../../lib/rank';
import type { LeagueEntryDto, PeakRankDto } from '../../lib/types';

export function RankCard({ title, entry, peak }: { title: string; entry: LeagueEntryDto | null; peak: PeakRankDto | null }) {
  if (!entry) {
    return (
      <section className="panel flex items-center justify-between px-4 py-3">
        <h2 className="text-base font-semibold">{title}</h2>
        <span className="text-sm text-ink-3">Без ранга</span>
      </section>
    );
  }
  const games = entry.wins + entry.losses;
  return (
    <section className="panel" aria-label={title}>
      <PanelTitle>{title}</PanelTitle>
      <div className="flex items-center gap-4 px-4 pb-4">
        <RankEmblem tier={entry.tier} size={80} />
        <div className="min-w-0 flex-1">
          <div className="text-lg font-semibold">{rankLabel(entry)}</div>
          <div className="text-sm text-ink-2">{entry.lp} LP</div>
        </div>
        <div className="text-right">
          <div className="text-sm font-medium">
            <span className="text-win">{entry.wins}</span>
            <span className="mx-1 text-ink-4">–</span>
            <span className="text-loss">{entry.losses}</span>
          </div>
          <div className="text-xs text-ink-3">
            {pct(entry.wins / games)} побед
          </div>
        </div>
      </div>
      {peak && (
        <div className="flex items-center gap-2.5 border-t border-line-soft px-4 py-2.5">
          <RankEmblem tier={peak.tier} size={28} />
          <div className="min-w-0 flex-1">
            <div className="text-xs text-ink-3">Пик сезона</div>
            <div className="text-sm font-medium">
              {rankLabel(peak)}, {peak.lp} LP
            </div>
          </div>
          <TimeAgo ts={peak.reachedAt} className="shrink-0 text-xs text-ink-3" />
        </div>
      )}
    </section>
  );
}
