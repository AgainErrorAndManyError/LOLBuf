import { LoaderCircle } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { ApiError, lookupRiotId } from '../../lib/api';
import { cx } from '../../lib/cx';
import { cleanTagInput, GAME_NAME_MAX, splitRiotId, TAG_MAX, validateRiotId, type RiotIdProblem } from '../../lib/riotId';
import type { AccountDto } from '../../lib/types';

type Problem = { field: RiotIdProblem['field'] | null; message: string };

/**
 * Riot ID двумя полями: [имя] # [тег] и поиск. Общая часть для «Найти игрока», «Добавить аккаунт» и приветствия.
 * - Enter в имени переводит в тег, Enter в теге ищет. «#» в имени тоже переводит в тег — в имени его не бывает.
 * - Вставка «Имя#тег» или «Имя-тег» в любое поле раскладывается по полям и сразу ищет.
 * - Backspace в пустом теге возвращает в имя.
 * Обе части — один блок с линией снизу. size="lg" — крупнее, с кнопкой в той же строке (экран приветствия).
 */
export function RiotIdForm({
  submitLabel,
  pendingLabel,
  onFound,
  autoFocus,
  secondary,
  size = 'md',
}: {
  submitLabel: string;
  pendingLabel: string;
  onFound: (a: AccountDto) => Promise<string | void> | string | void;
  autoFocus?: boolean;
  secondary?: React.ReactNode;
  size?: 'md' | 'lg';
}) {
  const id = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const tagRef = useRef<HTMLInputElement>(null);
  const [gameName, setGameName] = useState('');
  const [tagLine, setTagLine] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  const focusTag = () => {
    tagRef.current?.focus();
    tagRef.current?.select();
  };

  const search = async (rawName: string, rawTag: string) => {
    if (busy.current) return;
    const bad = validateRiotId(rawName, rawTag);
    if (bad) {
      setProblem(bad);
      (bad.field === 'gameName' ? nameRef : tagRef).current?.focus();
      return;
    }
    const name = rawName.trim();
    const tag = rawTag.trim();
    busy.current = true;
    setPending(true);
    setProblem(null);
    try {
      const found = await lookupRiotId(name, tag);
      if (!found) {
        setProblem({ field: null, message: `Игрок ${name}#${tag} не найден на EUW` });
        return;
      }
      const message = await onFound(found);
      if (message) setProblem({ field: null, message });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'KEY_EXPIRED')
        setProblem({ field: null, message: 'Ключ Riot API истёк — поиск недоступен. Замените ключ в настройках.' });
      else if (err instanceof ApiError && err.code === 'RATE_LIMITED')
        setProblem({ field: null, message: 'Упёрлись в лимит запросов Riot — попробуйте через минуту.' });
      else setProblem({ field: null, message: 'Не удалось связаться с Riot API. Попробуйте ещё раз.' });
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  // Вставили Riot ID целиком: раскладываем по полям и сразу ищем. Иначе — обычная вставка.
  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const parsed = splitRiotId(e.clipboardData.getData('text'));
    if (!parsed) return;
    e.preventDefault();
    // «#11111» в поле тега: имя оставляем как было.
    const name = parsed.gameName || gameName;
    const tag = cleanTagInput(parsed.tagLine);
    setGameName(name);
    setTagLine(tag);
    setProblem(null);
    void search(name, tag);
  };

  const onNameChange = (v: string) => {
    if (problem) setProblem(null);
    const i = v.indexOf('#');
    if (i < 0) return setGameName(v);
    setGameName(v.slice(0, i));
    const rest = cleanTagInput(v.slice(i + 1));
    if (rest) setTagLine(rest.slice(0, TAG_MAX));
    focusTag();
  };

  const lg = size === 'lg';
  // Поле без своей рамки: обе части Riot ID стоят в одном блоке с линией снизу (как в Material).
  const input = cx('h-full min-w-0 bg-transparent text-ink outline-none placeholder:text-ink-4', lg ? 'text-lg' : 'text-md');

  const submit = (
    <button type="submit" className={cx('btn btn-primary min-w-28', lg && 'h-11 px-5 text-base')} disabled={pending}>
      {pending && <LoaderCircle size={15} className="animate-spin-slow" />}
      {pending ? pendingLabel : submitLabel}
    </button>
  );

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void search(gameName, tagLine);
      }}
    >
      <fieldset className={cx(lg && 'flex items-end gap-4')}>
        <legend className="sr-only">Riot ID: имя и тег</legend>
        <div
          onMouseDown={(e) => {
            // Щелчок по пустому месту блока (не по полю) — фокус в имя.
            if (e.target === e.currentTarget) {
              e.preventDefault();
              nameRef.current?.focus();
            }
          }}
          className={cx(
            'group relative flex min-w-0 flex-1 cursor-text items-center gap-1.5 border-b transition-colors duration-200',
            lg ? 'h-12' : 'h-11',
            problem ? 'border-loss' : 'border-line hover:border-ink-4',
          )}
        >
          <input
            ref={nameRef}
            className={cx(input, 'flex-1')}
            aria-label="Имя игрока"
            placeholder="Имя игрока"
            value={gameName}
            maxLength={GAME_NAME_MAX}
            autoFocus={autoFocus}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={problem?.field === 'gameName'}
            aria-describedby={`${id}-hint`}
            onChange={(e) => onNameChange(e.target.value)}
            onPaste={onPaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === '#') {
                e.preventDefault();
                focusTag();
              }
            }}
          />
          <span aria-hidden className={cx('shrink-0 font-medium text-ink-4 select-none', lg ? 'text-lg' : 'text-md')}>
            #
          </span>
          <input
            ref={tagRef}
            className={cx(input, lg ? 'w-24' : 'w-20', 'shrink-0 text-ink-2')}
            aria-label="Тег"
            placeholder="тег"
            value={tagLine}
            maxLength={TAG_MAX}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={problem?.field === 'tagLine'}
            aria-describedby={`${id}-hint`}
            onChange={(e) => {
              if (problem) setProblem(null);
              setTagLine(cleanTagInput(e.target.value));
            }}
            onPaste={onPaste}
            onKeyDown={(e) => {
              if (e.key === 'Backspace' && !tagLine) {
                e.preventDefault();
                nameRef.current?.focus();
              }
            }}
          />
          <span className="shrink-0 rounded-[4px] border border-line-soft px-1.5 text-2xs leading-[18px] font-semibold text-ink-3 select-none" title="Сервер">
            EUW
          </span>
          {/* Линия фокуса раскрывается от центра. */}
          <span
            aria-hidden
            className={cx(
              'pointer-events-none absolute inset-x-0 -bottom-px h-0.5 origin-center scale-x-0 transition-transform duration-300 ease-[cubic-bezier(0.25,1,0.5,1)] group-focus-within:scale-x-100',
              problem ? 'bg-loss' : 'bg-brass',
            )}
          />
        </div>
        {lg && submit}
      </fieldset>
      <p id={`${id}-hint`} role={problem ? 'alert' : undefined} className={cx('mt-2 min-h-5 text-xs text-loss', lg && 'text-sm')}>
        {problem?.message}
      </p>
      {!lg && (
        <div className="mt-2 flex justify-end gap-2">
          {secondary}
          {submit}
        </div>
      )}
    </form>
  );
}
