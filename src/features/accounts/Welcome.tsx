import { RiotIdForm } from './RiotIdForm';
import { useAddOwnAccount } from './useAddOwnAccount';

/** Своих аккаунтов нет: первый запуск или все удалены. Добавление — прямо здесь, без окна. */
export function Welcome() {
  const addOwn = useAddOwnAccount();
  return (
    <section aria-labelledby="welcome-title" className="mx-auto mt-[12vh] max-w-[440px]">
      <div className="panel p-6">
        <h1 id="welcome-title" className="text-xl font-semibold">
          Добавьте свой аккаунт
        </h1>
        <p className="mt-1.5 mb-5 text-sm text-ink-2">
          LolBuff следит за вашими аккаунтами на EUW: история игр, ±LP после каждой ранговой, текущая игра. Последние 20 игр загрузятся сразу, остальной
          сезон — в фоне.
        </p>
        <RiotIdForm autoFocus submitLabel="Добавить" pendingLabel="Ищем…" onFound={addOwn} />
      </div>
      <p className="mt-3 text-center text-xs text-balance text-ink-3">Чужой профиль открывается поиском вверху, добавлять его не нужно.</p>
    </section>
  );
}
