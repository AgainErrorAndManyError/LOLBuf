import { RiotIdForm } from './RiotIdForm';
import { useAddOwnAccount } from './useAddOwnAccount';

/**
 * Своих аккаунтов нет: первый запуск или все удалены. Два поля Riot ID стоят прямо по центру экрана, без окна.
 * Высота — окно без рамки (titlebar) и полосы аккаунтов (h-14) с нижним отступом main.
 */
export function Welcome() {
  const addOwn = useAddOwnAccount();
  return (
    <section
      aria-labelledby="welcome-title"
      className="mx-auto flex min-h-[calc(100dvh-var(--titlebar-h)-3.5rem-2rem)] max-w-[560px] flex-col justify-center py-10 text-center"
    >
      <h1 id="welcome-title" className="text-2xl font-bold tracking-[-0.01em] text-balance">
        Добавьте свой аккаунт
      </h1>
      <p className="mx-auto mt-2 mb-7 max-w-[46ch] text-base text-balance text-ink-2">
        История игр, ±LP после каждой ранговой и текущая игра на EUW. Последние 20 игр загрузятся сразу, остальной сезон — в фоне.
      </p>
      <div className="text-left">
        <RiotIdForm autoFocus size="lg" submitLabel="Добавить" pendingLabel="Ищем…" onFound={addOwn} />
      </div>
      <p className="mt-6 text-xs text-balance text-ink-3">Чужой профиль открывается поиском вверху, добавлять его не нужно.</p>
    </section>
  );
}
