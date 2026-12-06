import { KeyRound, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { useUi } from '../../app/store';
import { reloadEnv } from '../../lib/api';

/** Баннер при 401/403 от Riot API. Кэш продолжает работать, новые запросы стоят. */
export function KeyBanner() {
  const keyStatus = useUi((s) => s.keyStatus);
  const [pending, setPending] = useState(false);
  if (keyStatus !== 'expired') return null;
  return (
    <div role="alert" className="sticky top-0 z-20 animate-fade border-b border-loss-line bg-loss-tint">
      <div className="mx-auto flex max-w-[1440px] items-center gap-3 px-4 py-2.5">
        <KeyRound size={18} className="shrink-0 text-loss" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">Ключ истёк — обнови .env</p>
          <p className="text-xs text-ink-2">Riot API отвечает 403. Показываем сохранённые данные, обновление и поиск ждут нового ключа.</p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={pending}
          onClick={async () => {
            setPending(true);
            await reloadEnv();
            setPending(false);
          }}
        >
          {pending && <LoaderCircle size={14} className="animate-spin-slow" />}
          {pending ? 'Перечитываем…' : 'Перечитать'}
        </button>
      </div>
    </div>
  );
}
