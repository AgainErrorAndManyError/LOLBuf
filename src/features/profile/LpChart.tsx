import { useMemo, useState } from 'react';
import { useLpHistory } from '../../app/queries';
import { PanelTitle, Segmented, Skeleton } from '../../components/misc';
import { rankLabel, rankShort, toAbsLp, fromAbsLp } from '../../lib/rank';
import type { LpPointDto, ProfileDto, RankedQueue } from '../../lib/types';

const W = 286;
const H = 150;
const PAD = { l: 30, r: 8, t: 10, b: 22 };

export function LpChart({ profile }: { profile: ProfileDto }) {
  const hasSolo = !!profile.solo;
  const hasFlex = !!profile.flex;
  const [queue, setQueue] = useState<RankedQueue>(hasSolo ? 'RANKED_SOLO_5x5' : 'RANKED_FLEX_SR');
  const own = profile.account.isOwn;

  return (
    <section className="panel" aria-label="График LP">
      <PanelTitle
        right={
          own && hasSolo && hasFlex ? (
            <Segmented
              size="sm"
              label="Очередь графика"
              value={queue}
              onChange={setQueue}
              options={[
                { value: 'RANKED_SOLO_5x5', label: 'Соло' },
                { value: 'RANKED_FLEX_SR', label: 'Флекс' },
              ]}
            />
          ) : null
        }
      >
        График LP
      </PanelTitle>
      <div className="px-4 pb-4">
        {!own ? (
          <p className="text-sm text-ink-3">График строится по снимкам LP до и после игры, поэтому есть только у своих аккаунтов.</p>
        ) : !hasSolo && !hasFlex ? (
          <p className="text-sm text-ink-3">Сыграйте ранговую игру — после неё появится первая точка.</p>
        ) : (
          <ChartBody puuid={profile.account.puuid} queue={queue} />
        )}
      </div>
    </section>
  );
}

function ChartBody({ puuid, queue }: { puuid: string; queue: RankedQueue }) {
  const { data } = useLpHistory(puuid, queue);
  const [hover, setHover] = useState<number | null>(null);

  const geo = useMemo(() => (data && data.length > 1 ? layout(data) : null), [data]);
  if (!data) return <Skeleton style={{ height: H }} />;
  if (!geo) {
    return (
      <p className="text-sm text-ink-3">
        {data.length === 0
          ? 'Снимков LP пока нет. Первая точка появится после ранговой игры, сыгранной при запущенном приложении.'
          : 'Пока одна точка. График появится после следующей ранговой игры.'}
      </p>
    );
  }

  const { pts, ticks, y } = geo;
  const last = pts[pts.length - 1];
  const h = hover != null ? pts[hover] : null;

  return (
    <div className="relative">
      <svg
        width="100%"
        viewBox={`0 0 ${W} ${H}`}
        className="block touch-none select-none"
        role="img"
        aria-label={`LP за последние ${data.length} ранговых игр: от ${rankLabel(data[0])} ${data[0].lp} LP до ${rankLabel(last.p)} ${last.p.lp} LP`}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const x = ((e.clientX - r.left) / r.width) * W;
          let best = 0;
          pts.forEach((p, i) => {
            if (Math.abs(p.x - x) < Math.abs(pts[best].x - x)) best = i;
          });
          setHover(best);
        }}
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t.v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t.v)} y2={y(t.v)} stroke="var(--color-line-soft)" strokeWidth={1} />
            <text x={PAD.l - 6} y={y(t.v) + 3.5} textAnchor="end" fontSize={10} fill="var(--color-ink-3)">
              {t.label}
            </text>
          </g>
        ))}
        <polyline points={pts.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="var(--color-ink-2)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {h && <line x1={h.x} x2={h.x} y1={PAD.t - 4} y2={H - PAD.b} stroke="var(--color-ink-4)" strokeWidth={1} strokeDasharray="3 3" />}
        {pts.map((p, i) => {
          const isLast = i === pts.length - 1;
          const active = hover === i;
          return (
            <circle
              key={p.p.ts}
              cx={p.x}
              cy={p.y}
              r={isLast || active ? 4.5 : 3}
              fill={isLast ? 'var(--color-brass)' : p.delta >= 0 ? 'var(--color-win)' : 'var(--color-loss)'}
              stroke="var(--color-panel)"
              strokeWidth={2}
            />
          );
        })}
        <text x={PAD.l} y={H - 6} fontSize={10} fill="var(--color-ink-3)">
          {shortDate(data[0].ts)}
        </text>
        <text x={W - PAD.r} y={H - 6} fontSize={10} fill="var(--color-ink-3)" textAnchor="end">
          {shortDate(last.p.ts)}
        </text>
      </svg>
      {h && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-[6px] border border-line bg-abyss px-2 py-1 text-xs whitespace-nowrap shadow-[0_6px_16px_rgb(0_0_0/0.4)]"
          style={{ left: `${(h.x / W) * 100}%`, top: `calc(${(h.y / H) * 100}% - 52px)` }}
        >
          <div className="font-semibold text-ink">
            {rankLabel(h.p)}, {h.p.lp} LP
            {h.index > 0 && (
              <span className={h.delta >= 0 ? 'ml-1.5 text-win' : 'ml-1.5 text-loss'}>
                {h.delta >= 0 ? '+' : '−'}
                {Math.abs(h.delta)}
              </span>
            )}
          </div>
          <div className="text-ink-3">{new Date(h.p.ts).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
        </div>
      )}
    </div>
  );
}

function layout(data: LpPointDto[]) {
  const abs = data.map(toAbsLp);
  const lo = Math.min(...abs) - 20;
  const hi = Math.max(...abs) + 20;
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const step = (W - PAD.l - PAD.r - 8) / (data.length - 1);
  const pts = data.map((p, i) => ({ p, index: i, x: PAD.l + 4 + i * step, y: y(abs[i]), delta: i ? abs[i] - abs[i - 1] : 0 }));
  // Линии сетки — на границах дивизионов; при большом размахе — через одну.
  const bounds: number[] = [];
  for (let v = Math.ceil(lo / 100) * 100; v <= hi; v += 100) bounds.push(v);
  const every = bounds.length > 5 ? 2 : 1;
  const ticks = bounds.filter((_, i) => i % every === 0).map((v) => ({ v, label: rankShort(fromAbsLp(v)) }));
  return { pts, ticks, y };
}

function shortDate(ts: number): string {
  return new Date(ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');
}
