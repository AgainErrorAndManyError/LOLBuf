import { Hourglass, KeyRound, LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useUi } from '../../app/store';
import { getApiStatus, onApiStatus, onRateLimited, reloadEnv } from '../../lib/api';
import { plural } from '../../lib/format';
import type { KeyProblem, RateLimitedEvent } from '../../lib/types';

/** Баннеры ошибок Riot API над содержимым: ключ не принят (401/403) и упор в лимит (429). Кэш при этом работает. */
export function ApiBanner() {
  return (
    <div className="sticky top-0 z-20">
      <KeyBanner />
      <RateBanner />
    </div>
  );
}

const KEY_TEXT: Record<KeyProblem, { title: string; body: string }> = {
  missing: {
    title: 'Нет ключа Riot API',
    body: 'Введите ключ в настройках — LolBuff сразу проверит его одним запросом. Пока показываем сохранённые данные.',
  },
  unauthorized: {
    title: 'Ключ Riot API не принят',
    body: 'Riot API ответил 401: ключ не дошёл или записан с ошибкой. Введите его заново в настройках.',
  },
  forbidden: {
    title: 'Ключ Riot API истёк',
    body: 'Riot API ответил 403: ключ истёк или отозван. Показываем сохранённые данные, обновление и поиск ждут нового ключа.',
  },
};

/** Ключ не принят. Кэш продолжает работать, новые запросы стоят до нового ключа (настройки → «Riot API»). */
function KeyBanner() {
  const keyStatus = useUi((s) => s.keyStatus);
  const openSettings = useUi((s) => s.openSettings);
  const [reason, setReason] = useState<KeyProblem>('forbidden');
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    getApiStatus().then((s) => s.reason && setReason(s.reason));
    return onApiStatus((s) => s.reason && setReason(s.reason));
  }, []);

  if (keyStatus !== 'expired') return null;
  const text = KEY_TEXT[reason];
  return (
    <div role="alert" className="animate-fade border-b border-loss-line bg-loss-tint">
      <div className="mx-auto flex max-w-[1440px] items-center gap-3 px-4 py-2.5">
        <KeyRound size={18} className="shrink-0 text-loss" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">{text.title}</p>
          <p className="text-xs text-ink-2">{failed ? 'Не удалось проверить ключ: нет связи с Riot API. Попробуйте ещё раз.' : text.body}</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => openSettings('riot')}>
          Ввести новый ключ
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={pending}
          onClick={async () => {
            setPending(true);
            setFailed(false);
            try {
              const s = await reloadEnv();
              if (s.reason) setReason(s.reason);
            } catch {
              setFailed(true);
            } finally {
              setPending(false);
            }
          }}
        >
          {pending && <LoaderCircle size={14} className="animate-spin-slow" />}
          {pending ? 'Проверяем…' : 'Проверить снова'}
        </button>
      </div>
    </div>
  );
}

const SCOPE_TEXT: Record<RateLimitedEvent['scope'], string> = {
  application: 'Упёрлись в лимит ключа Riot API',
  method: 'Упёрлись в лимит одного из методов Riot API',
  service: 'Сервис Riot API перегружен',
};

/** 429 с Retry-After: обратный отсчёт до следующего запроса. Сам исчезает, когда пауза прошла. */
function RateBanner() {
  const [state, setState] = useState<{ until: number; scope: RateLimitedEvent['scope'] } | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(
    () =>
      onRateLimited((e) => {
        const until = Date.now() + Math.max(1, e.retryAfterSecs) * 1000;
        setState((s) => (s && s.until > until ? s : { until, scope: e.scope }));
        setNow(Date.now());
      }),
    [],
  );

  useEffect(() => {
    if (!state) return;
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= state.until) setState(null);
    }, 250);
    return () => clearInterval(t);
  }, [state]);

  if (!state || now >= state.until) return null;
  const left = Math.max(1, Math.ceil((state.until - now) / 1000));
  return (
    <div role="status" className="animate-fade border-b border-brass/35 bg-[color-mix(in_oklab,var(--color-brass)_12%,var(--color-ground))]">
      <div className="mx-auto flex max-w-[1440px] items-center gap-3 px-4 py-2.5">
        <Hourglass size={18} className="shrink-0 text-brass" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">
            {SCOPE_TEXT[state.scope]} — пауза {left} {plural(left, ['секунда', 'секунды', 'секунд'])}
          </p>
          <p className="text-xs text-ink-2">Riot ответил 429. Запросы продолжатся сами, ничего нажимать не нужно: данные догрузятся после паузы.</p>
        </div>
      </div>
    </div>
  );
}
