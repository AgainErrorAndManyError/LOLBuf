import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { forgetApiKey, getApiSettings, onApiStatus, reloadEnv, saveApiKey } from '../../lib/api';
import { cx } from '../../lib/cx';
import { plural } from '../../lib/format';
import type { ApiSettingsDto, KeySaveDto } from '../../lib/types';
import { SettingsGroup, Spinner, StateDot } from './ui';

/**
 * Настройки ключа Riot API: общий запрос для секций «Ключ», «Лимиты» и панели «Состояние». Запрос локальный (без Riot),
 * поэтому перечитывается при каждом открытии и по событию `api-status`, пока секция на экране.
 */
export function useApiSettings() {
  const qc = useQueryClient();
  useEffect(() => onApiStatus(() => qc.invalidateQueries({ queryKey: ['api-settings'] })), [qc]);
  return useQuery({ queryKey: ['api-settings'], queryFn: getApiSettings, staleTime: 0, refetchOnMount: 'always' });
}

const REASON_TEXT = {
  missing: 'ключа нет',
  unauthorized: 'не принят: Riot ответил 401',
  forbidden: 'истёк или отозван: Riot ответил 403',
} as const;

/** Что случилось с новым ключом. Ключ не принят — сохранённый не меняется. */
function resultText(r: KeySaveDto): { tone: 'ok' | 'bad'; text: string } {
  switch (r.status) {
    case 'ok':
      return {
        tone: 'ok',
        text:
          r.rebound > 0
            ? `Ключ принят и сохранён. Он из другого проекта Riot — ${r.rebound} ${plural(r.rebound, ['аккаунт перепривязан', 'аккаунта перепривязаны', 'аккаунтов перепривязано'])}, история на месте.`
            : 'Ключ принят и сохранён. Запросы к Riot уже идут с ним.',
      };
    case 'invalid':
      return { tone: 'bad', text: 'Это не ключ Riot API: он начинается с RGAPI- и выглядит как RGAPI-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx.' };
    case 'unauthorized':
      return { tone: 'bad', text: 'Riot ответил 401: ключ записан с ошибкой. Скопируйте его заново целиком. Сохранённый ключ не изменился.' };
    case 'forbidden':
      return { tone: 'bad', text: 'Riot ответил 403: этот ключ истёк или отозван. Сохранённый ключ не изменился.' };
    case 'rate_limited':
      return {
        tone: 'bad',
        text: `Riot просит подождать ${r.retryAfterSecs ?? 1} ${plural(r.retryAfterSecs ?? 1, ['секунду', 'секунды', 'секунд'])} (лимит запросов). Проверьте ключ ещё раз чуть позже.`,
      };
    case 'network':
      return { tone: 'bad', text: `Нет связи с Riot API${r.message ? ` (${r.message})` : ''}. Ключ не сохранён — проверьте интернет и попробуйте ещё раз.` };
  }
}

export function ApiKeySettings() {
  const qc = useQueryClient();
  const { data: s } = useApiSettings();
  const inputId = useId();
  const msgId = useId();
  const [key, setKey] = useState('');
  const [shown, setShown] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!key.trim() || pending) return;
    setPending(true);
    setResult(null);
    try {
      const r = await saveApiKey(key);
      qc.setQueryData(['api-settings'], r.settings);
      setResult(resultText(r));
      if (r.status === 'ok') {
        setKey('');
        setShown(false);
        if (r.rebound > 0) await qc.invalidateQueries();
      }
    } catch (err) {
      setResult({ tone: 'bad', text: `Не удалось сохранить ключ: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setPending(false);
    }
  };

  return (
    <SettingsGroup
      title="Ключ Riot API"
      hint={
        <>
          Personal API Key с developer.riotgames.com. Новый ключ сразу проверяется одним запросом к Riot и хранится в Диспетчере учётных
          данных Windows, а не в файле.
        </>
      }
    >
      {s && <CurrentKey s={s} />}

      <form onSubmit={submit} className="mt-5" noValidate>
        <label htmlFor={inputId} className="block text-xs font-medium text-ink-2">
          {s?.keySource === 'settings' ? 'Заменить ключ' : 'Новый ключ'}
        </label>
        <div className="mt-1.5 flex gap-2">
          <div className="relative min-w-0 flex-1">
            <input
              id={inputId}
              type={shown ? 'text' : 'password'}
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                if (result?.tone === 'bad') setResult(null);
              }}
              placeholder="RGAPI-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={result?.tone === 'bad' || undefined}
              aria-describedby={result ? msgId : undefined}
              className="field pr-10 font-mono text-sm placeholder:font-sans"
            />
            <button
              type="button"
              onClick={() => setShown((v) => !v)}
              aria-label={shown ? 'Скрыть ключ' : 'Показать ключ'}
              aria-pressed={shown}
              className="absolute top-1/2 right-1.5 flex size-7 -translate-y-1/2 items-center justify-center rounded-[6px] text-ink-3 hover:bg-raised hover:text-ink"
            >
              {shown ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          <button type="submit" className="btn btn-primary h-[2.375rem] shrink-0" disabled={!key.trim() || pending}>
            {pending && <Spinner />}
            {pending ? 'Проверяем…' : 'Проверить и сохранить'}
          </button>
        </div>
        <p id={msgId} role="status" aria-live="polite" className={cx('mt-2 min-h-[1.05rem] text-xs', result?.tone === 'bad' ? 'text-loss' : 'text-win')}>
          {result?.text}
        </p>
      </form>
    </SettingsGroup>
  );
}

/** Какой ключ работает сейчас, откуда он и что с ним. Удаление из настроек — с подтверждением в той же строке. */
function CurrentKey({ s }: { s: ApiSettingsDto }) {
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<'forget' | 'reload' | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const expired = s.keyStatus === 'expired';
  const tone = s.keySource === 'none' ? 'off' : expired ? 'bad' : 'ok';
  const title = s.keySource === 'none' ? 'Ключ не задан' : `Ключ ···${s.keyHint ?? ''}`;
  const status = s.keySource === 'none' ? 'Без ключа LolBuff показывает только сохранённые данные.' : expired ? REASON_TEXT[s.keyReason ?? 'forbidden'] : 'работает';
  const source =
    s.keySource === 'settings'
      ? `В настройках · Диспетчер учётных данных Windows, запись «${s.credentialTarget}»`
      : s.keySource === 'env'
        ? `Из файла .env${s.envPath ? ` · ${s.envPath}` : ''} — запасной вариант для разработки`
        : 'Ни в настройках, ни в .env ключа нет';

  const run = async (what: 'forget' | 'reload') => {
    setBusy(what);
    setFailed(null);
    try {
      if (what === 'forget') qc.setQueryData(['api-settings'], await forgetApiKey());
      else {
        await reloadEnv();
        await qc.invalidateQueries({ queryKey: ['api-settings'] });
      }
      setConfirming(false);
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={cx('rounded-[8px] border px-3.5 py-3', expired ? 'border-loss-line bg-loss-tint' : 'border-line-soft bg-panel')}>
      {confirming ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-0 flex-1 text-sm">
            Удалить ключ из настроек?{' '}
            <span className="text-ink-3">{s.envKeyUsable ? 'Дальше будет работать ключ из .env.' : 'Ключа в .env нет — запросы к Riot остановятся.'}</span>
          </p>
          <div className="flex gap-1.5">
            <button type="button" className="btn h-8 bg-loss px-3 text-white hover:bg-loss/85" disabled={busy !== null} autoFocus onClick={() => run('forget')}>
              {busy === 'forget' && <Spinner size={13} />}
              Удалить
            </button>
            <button type="button" className="btn btn-ghost h-8 px-3" disabled={busy !== null} onClick={() => setConfirming(false)}>
              Отмена
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <StateDot tone={tone} />
          <div className="min-w-0 flex-1">
            <p className="text-sm">
              <span className={cx('font-medium', s.keySource !== 'none' && 'font-mono')}>{title}</span>
              <span className={cx(expired ? 'text-loss' : 'text-ink-3')}> — {status}</span>
            </p>
            <p className="mt-0.5 truncate text-xs text-ink-3" title={source}>
              {source}
            </p>
          </div>
          {s.keySource === 'settings' && (
            <button type="button" className="btn btn-ghost h-8 shrink-0 px-3" onClick={() => setConfirming(true)}>
              Удалить
            </button>
          )}
          {s.keySource !== 'settings' && (
            <button type="button" className="btn btn-secondary h-8 shrink-0 px-3" disabled={busy !== null} onClick={() => run('reload')}>
              {busy === 'reload' && <Spinner size={13} />}
              Перечитать .env
            </button>
          )}
        </div>
      )}
      {failed && <p className="mt-2 text-xs text-loss">{failed}</p>}
    </div>
  );
}
