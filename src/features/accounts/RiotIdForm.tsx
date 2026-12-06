import { LoaderCircle } from 'lucide-react';
import { useId, useState } from 'react';
import { ApiError, lookupRiotId } from '../../lib/api';
import { parseRiotId } from '../../lib/riotId';
import type { AccountDto } from '../../lib/types';

/** Поле Riot ID + поиск. Общая часть для «Добавить аккаунт» и «Найти игрока». */
export function RiotIdForm({
  submitLabel,
  pendingLabel,
  onFound,
  autoFocus,
  secondary,
}: {
  submitLabel: string;
  pendingLabel: string;
  onFound: (a: AccountDto) => Promise<string | void> | string | void;
  autoFocus?: boolean;
  secondary?: React.ReactNode;
}) {
  const id = useId();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseRiotId(value);
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const found = await lookupRiotId(parsed.gameName, parsed.tagLine);
      if (!found) {
        setError(`Игрок ${parsed.gameName}#${parsed.tagLine} не найден на EUW`);
        return;
      }
      const problem = await onFound(found);
      if (problem) setError(problem);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'KEY_EXPIRED') setError('Ключ API истёк — поиск недоступен. Обновите .env и нажмите «Перечитать».');
      else setError('Не удалось связаться с Riot API. Попробуйте ещё раз.');
    } finally {
      setPending(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      <label htmlFor={id} className="mb-1.5 block text-sm text-ink-2">
        Riot ID
      </label>
      <input
        id={id}
        className="field"
        placeholder="Имя#тег"
        value={value}
        autoFocus={autoFocus}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-err` : undefined}
        onChange={(e) => {
          setValue(e.target.value);
          if (error) setError(null);
        }}
      />
      <p id={`${id}-err`} role={error ? 'alert' : undefined} className="mt-1.5 min-h-5 text-xs text-loss">
        {error}
      </p>
      <div className="mt-2 flex justify-end gap-2">
        {secondary}
        <button type="submit" className="btn btn-primary min-w-28" disabled={pending}>
          {pending && <LoaderCircle size={15} className="animate-spin-slow" />}
          {pending ? pendingLabel : submitLabel}
        </button>
      </div>
    </form>
  );
}
