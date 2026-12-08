import { Activity, ArrowRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAccounts } from '../../app/queries';
import { useUi } from '../../app/store';
import { Popover, Tip } from '../../components/overlay';
import { getBackendStatus, getRateStatus, onRateStatus, onSyncProgress } from '../../lib/api';
import { cx } from '../../lib/cx';
import { plural } from '../../lib/format';
import type { RateStatusDto, SyncProgressDto } from '../../lib/types';
import { LcuSettings } from '../accounts/LcuPanel';
import { useApiSettings } from '../settings/ApiKeySettings';
import { StateDot } from '../settings/ui';

/** Состояние лимитов: снимок при открытии, дальше событие `rate-status` (бэкенд шлёт его раз в секунду, если что-то изменилось). */
function useRateStatus(): RateStatusDto | null {
  const [st, setSt] = useState<RateStatusDto | null>(null);
  useEffect(() => {
    let alive = true;
    getRateStatus().then(
      (s) => alive && setSt(s),
      () => {},
    );
    const off = onRateStatus(setSt);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return st;
}

/**
 * Кнопка «Состояние» рядом с настройками: лимиты Riot API и клиент LoL. Точка на кнопке — только когда что-то
 * мешает запросам: красная — ключ не принят, латунная — пауза по Retry-After.
 */
export function StatusButton() {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const keyStatus = useUi((s) => s.keyStatus);
  const rate = useRateStatus();
  const alert = keyStatus === 'expired' ? 'bad' : rate && rate.blockedSecs > 0 ? 'wait' : null;
  const label = alert === 'bad' ? 'Состояние: ключ Riot API не принят' : alert === 'wait' ? 'Состояние: пауза по лимиту Riot API' : 'Состояние';

  return (
    <>
      <Tip label={label} side="bottom" off={open}>
        <button
          ref={btn}
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={label}
          aria-expanded={open}
          className={cx(
            'relative flex size-9 items-center justify-center rounded-[8px] transition-colors',
            open ? 'bg-raised text-ink' : 'text-ink-3 hover:bg-raised hover:text-ink',
          )}
        >
          <Activity size={18} strokeWidth={2} />
          {alert && (
            <span
              aria-hidden
              className={cx('absolute top-1.5 right-1.5 size-2 rounded-full ring-2 ring-abyss', alert === 'bad' ? 'bg-loss' : 'bg-brass')}
            />
          )}
        </button>
      </Tip>
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} label="Состояние" align="end" className="w-[384px]">
        <StatusPanel rate={rate} onLeave={() => setOpen(false)} />
      </Popover>
    </>
  );
}

const WINDOW_LABEL: Record<number, string> = { 1: 'За секунду', 120: 'За 2 минуты' };
const PRIORITY_LABEL = ['клики', 'текущая игра', 'профили', 'докачка сезона'];

function StatusPanel({ rate, onLeave }: { rate: RateStatusDto | null; onLeave: () => void }) {
  const openSettings = useUi((s) => s.openSettings);
  const go = () => {
    onLeave();
    openSettings('riot');
  };
  return (
    <div className="p-4">
      <h2 className="sr-only">Состояние</h2>
      <section aria-labelledby="status-riot">
        <div className="flex items-baseline justify-between gap-3">
          <h3 id="status-riot" className="text-base font-semibold">
            Riot API
          </h3>
          {rate && (
            <span className="text-xs text-ink-3 tabular-nums">
              {rate.total} {plural(rate.total, ['запрос', 'запроса', 'запросов'])} с запуска
            </span>
          )}
        </div>
        <KeyLine onFix={go} />
        {rate ? <RateMeters rate={rate} /> : <p className="mt-3 text-xs text-ink-3">Загружаем…</p>}
        <SeasonProgress />
        <button type="button" onClick={go} className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-ink-3 hover:text-ink">
          Ключ и лимиты в настройках
          <ArrowRight size={13} aria-hidden />
        </button>
      </section>
      <div className="my-4 border-t border-line-soft" />
      <LcuSettings />
    </div>
  );
}

/** Ключ: работает / не принят, откуда он. Не принят — кнопка сразу в настройки. */
function KeyLine({ onFix }: { onFix: () => void }) {
  const { data: s } = useApiSettings();
  const keyStatus = useUi((st) => st.keyStatus);
  if (!s) return null;
  const expired = keyStatus === 'expired';
  const source = s.keySource === 'settings' ? 'из настроек' : s.keySource === 'env' ? 'из .env' : '';
  const text =
    s.keySource === 'none'
      ? 'Ключ не задан'
      : expired
        ? s.keyReason === 'unauthorized'
          ? 'Ключ не принят — Riot ответил 401'
          : 'Ключ истёк — Riot ответил 403'
        : `Ключ ···${s.keyHint ?? ''} работает`;
  return (
    <div className={cx('mt-2.5 flex items-center gap-2.5 rounded-[8px] px-3 py-2', expired || s.keySource === 'none' ? 'bg-loss-tint' : 'bg-ground')}>
      <StateDot tone={s.keySource === 'none' || expired ? 'bad' : 'ok'} />
      <p className="min-w-0 flex-1 text-sm">
        {text}
        {source && <span className="text-ink-3"> · {source}</span>}
      </p>
      {(expired || s.keySource === 'none') && (
        <button type="button" className="btn btn-primary h-7 shrink-0 px-2.5 text-xs" onClick={onFix}>
          Ввести ключ
        </button>
      )}
    </div>
  );
}

/** Заполненность окон лимита: полоса, занято / лимит, очередь и пауза Retry-After. */
/** Лимиты Riot считаются отдельно для каждого региона маршрутизации. */
const HOST_LABEL: Record<RateStatusDto['windows'][number]['host'], string> = { europe: 'Матчи', euw1: 'Ранги и игра' };

function RateMeters({ rate }: { rate: RateStatusDto }) {
  const queued = rate.queued.reduce((a, b) => a + b, 0);
  return (
    <div className="mt-3">
      <dl className="space-y-2">
        {rate.windows.map((w) => {
          const share = w.limit > 0 ? Math.min(1, w.used / w.limit) : 0;
          return (
            <div key={`${w.host}-${w.windowSecs}`} className="grid grid-cols-[136px_1fr_64px] items-center gap-3">
              <dt className="text-xs text-ink-2">
                {HOST_LABEL[w.host]}: {(WINDOW_LABEL[w.windowSecs] ?? `за ${w.windowSecs} с`).toLowerCase()}
              </dt>
              <dd className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
                <span
                  className={cx(
                    'block h-full rounded-full transition-[width,background-color] duration-300 ease-out',
                    share >= 1 ? 'bg-loss' : share >= 0.8 ? 'bg-brass' : 'bg-win',
                  )}
                  style={{ width: `${share * 100}%` }}
                />
              </dd>
              <dd className="text-right text-xs text-ink-2 tabular-nums">
                {w.used}
                <span className="text-ink-4"> / {w.limit}</span>
              </dd>
            </div>
          );
        })}
      </dl>
      {rate.blockedSecs > 0 && (
        <p role="status" className="mt-2.5 flex items-center gap-2 text-xs text-brass">
          <StateDot tone="wait" />
          Пауза по Retry-After: ещё {rate.blockedSecs} {plural(rate.blockedSecs, ['секунда', 'секунды', 'секунд'])}. Запросы продолжатся сами.
        </p>
      )}
      <p className="mt-2.5 text-xs text-ink-3">
        {queued === 0
          ? 'Очередь пуста.'
          : `В очереди ${queued}: ${rate.queued
              .map((n, i) => (n ? `${PRIORITY_LABEL[i]} ${n}` : null))
              .filter(Boolean)
              .join(', ')}.`}
      </p>
    </div>
  );
}

/** Фоновая докачка сезона своих аккаунтов (только в приложении: событие `sync-progress`). */
function SeasonProgress() {
  const { data: accounts } = useAccounts();
  const [progress, setProgress] = useState<SyncProgressDto[]>([]);
  const [backfill, setBackfill] = useState<{ enabled: boolean; limit: number | null } | null>(null);
  useEffect(() => {
    let alive = true;
    getBackendStatus().then(
      (s) => {
        if (!alive || !s) return;
        setProgress(s.progress);
        setBackfill({ enabled: s.backfillEnabled, limit: s.backfillLimit });
      },
      () => {},
    );
    const off = onSyncProgress((p) => setProgress((prev) => [...prev.filter((x) => x.puuid !== p.puuid || x.phase !== p.phase), p]));
    return () => {
      alive = false;
      off();
    };
  }, []);
  const season = progress.filter((p) => p.phase === 'season' && (p.running || p.total > 0));
  const name = (puuid: string) => accounts?.find((a) => a.puuid === puuid)?.gameName ?? puuid.slice(0, 8);
  if (!season.length && backfill?.enabled !== false) return null;
  return (
    <div className="mt-2 space-y-1 text-xs text-ink-3">
      {season.map((p) => (
        <p key={p.puuid} className="flex justify-between gap-3">
          <span>Сезон {name(p.puuid)}</span>
          <span className="text-ink-2 tabular-nums">{p.running ? `докачка ${p.done} / ${p.total}` : `докачано ${p.done}`}</span>
        </p>
      ))}
      {backfill?.enabled === false && <p>Фоновая докачка сезона выключена.</p>}
      {backfill?.enabled && backfill.limit != null && <p>Докачка ограничена: {backfill.limit} матчей за проход.</p>}
    </div>
  );
}
