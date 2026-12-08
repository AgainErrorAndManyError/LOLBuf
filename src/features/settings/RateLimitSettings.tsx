import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { setRateLimits } from '../../lib/api';
import { cx } from '../../lib/cx';
import { useApiSettings } from './ApiKeySettings';
import { NumberField, SettingsGroup, Spinner } from './ui';

const parse = (v: string, max: number): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
};

/** Лимиты запросов к Riot: в секунду и за 2 минуты. Сохраняются в настройках и сразу действуют в лимитере. */
export function RateLimitSettings() {
  const qc = useQueryClient();
  const { data: s } = useApiSettings();
  const [perSec, setPerSec] = useState('');
  const [per2m, setPer2m] = useState('');
  const [pending, setPending] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  useEffect(() => {
    if (!s) return;
    setPerSec(String(s.ratePerSecond));
    setPer2m(String(s.ratePer2min));
  }, [s]);

  if (!s) return null;
  const a = parse(perSec, s.maxRatePerSecond);
  const b = parse(per2m, s.maxRatePer2min);
  const dirty = perSec !== String(s.ratePerSecond) || per2m !== String(s.ratePer2min);
  const isDefault = s.defaultRatePerSecond === s.ratePerSecond && s.defaultRatePer2min === s.ratePer2min;

  const save = async (values: [number | null, number | null], done: string) => {
    setPending(true);
    setMsg(null);
    try {
      qc.setQueryData(['api-settings'], await setRateLimits(...values));
      setMsg({ tone: 'ok', text: done });
    } catch (e) {
      setMsg({ tone: 'bad', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setPending(false);
    }
  };

  return (
    <SettingsGroup
      title="Лимиты запросов"
      hint={`Сколько запросов LolBuff отправляет к Riot API. У Personal API Key — 20 в секунду и 100 за 2 минуты. Если Riot в ответах сообщает более строгие лимиты, действуют они. Сейчас: ${s.ratesFromSettings ? 'из настроек' : s.envPath ? 'из .env или по умолчанию' : 'по умолчанию'}.`}
    >
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (a && b && dirty) save([a, b], 'Лимиты сохранены и уже действуют.');
        }}
      >
        <NumberField label="В секунду" unit="запросов" value={perSec} onChange={setPerSec} min={1} max={s.maxRatePerSecond} invalid={!a} />
        <NumberField label="За 2 минуты" unit="запросов" value={per2m} onChange={setPer2m} min={1} max={s.maxRatePer2min} invalid={!b} />
        <button type="submit" className="btn btn-secondary h-[2.375rem] disabled:opacity-50" disabled={!dirty || !a || !b || pending}>
          {pending && <Spinner />}
          Сохранить
        </button>
        {s.ratesFromSettings && (
          <button
            type="button"
            className="btn btn-ghost h-[2.375rem]"
            disabled={pending}
            onClick={() => save([null, null], `Лимиты сброшены: ${s.defaultRatePerSecond} в секунду и ${s.defaultRatePer2min} за 2 минуты.`)}
          >
            {isDefault ? 'Убрать из настроек' : `Сбросить на ${s.defaultRatePerSecond} / ${s.defaultRatePer2min}`}
          </button>
        )}
      </form>
      <p role="status" aria-live="polite" className={cx('mt-2 min-h-[1.05rem] text-xs', msg?.tone === 'bad' || !a || !b ? 'text-loss' : 'text-win')}>
        {!a ? `В секунду — целое число от 1 до ${s.maxRatePerSecond}.` : !b ? `За 2 минуты — целое число от 1 до ${s.maxRatePer2min.toLocaleString('ru-RU')}.` : msg?.text}
      </p>
    </SettingsGroup>
  );
}
