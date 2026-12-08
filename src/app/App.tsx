import { ArrowUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getApiStatus, onApiStatus, selectAccount } from '../lib/api';
import { AccountBar } from '../features/accounts/AccountBar';
import { LiveView } from '../features/live/LiveGame';
import { ApiBanner } from '../features/profile/KeyBanner';
import { ProfileHeader } from '../features/profile/ProfileHeader';
import { ProfileTabs } from '../features/profile/ProfileTabs';
import { StatsView } from '../features/profile/StatsView';
import { Welcome } from '../features/accounts/Welcome';
import { LcuAccountBanner } from '../features/accounts/LcuPanel';
import { Titlebar } from '../components/Titlebar';
import { SettingsScreen } from '../features/settings/SettingsScreen';
import { ShellPrompts } from '../features/settings/ShellPrompts';
import { useAccounts, useBackendEvents } from './queries';
import { ScrollContext } from './scroll';
import { useSubjectPuuid, useUi } from './store';
import { useHistoryNav } from './useHistoryNav';

export function App() {
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
  const puuid = useSubjectPuuid();
  const tab = useUi((s) => s.tab);
  const setKeyStatus = useUi((s) => s.setKeyStatus);
  const selectedPuuid = useUi((s) => s.selectedPuuid);
  const settingsOpen = useUi((s) => s.settingsOpen);
  const { data: accounts } = useAccounts();

  useBackendEvents();
  useHistoryNav();

  // Выбранный свой аккаунт знает и бэкенд: без клиента LoL по нему идёт опрос spectator (раз в 2 мин).
  useEffect(() => {
    if (selectedPuuid) selectAccount(selectedPuuid).catch(() => {});
  }, [selectedPuuid]);

  // Статус ключа приходит событием от бэкенда.
  useEffect(() => {
    getApiStatus().then((s) => setKeyStatus(s.keyStatus));
    return onApiStatus((s) => setKeyStatus(s.keyStatus));
  }, [setKeyStatus]);

  return (
    <div className="flex h-full flex-col">
      <Titlebar />
      {/* Под настройками на всё окно приложение остаётся на месте, но недоступно для фокуса и щелчков. */}
      <div className="contents" inert={settingsOpen}>
      <AccountBar />
      <ScrollContext.Provider value={scrollEl}>
        <main id="main-scroll" ref={setScrollEl} className="relative min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
          <div>
            <ApiBanner />
            <LcuAccountBanner />
            <div className="mx-auto max-w-[1440px] px-4 pb-8">
              {!puuid && accounts?.length === 0 && <Welcome />}
              {puuid && (
                <>
                  {/* Смена профиля: шапка проявляется заново, содержимое вкладки — с подъёмом (ключ у tabpanel) */}
                  <div key={`h-${puuid}`} className="animate-fade">
                    <ProfileHeader puuid={puuid} />
                  </div>
                  <ProfileTabs puuid={puuid} />
                  <div id="tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`} key={`${tab}-${puuid}`} className="animate-rise">
                    {tab === 'stats' ? <StatsView puuid={puuid} /> : <LiveView puuid={puuid} />}
                  </div>
                </>
              )}
            </div>
          </div>
        </main>
        <ScrollTopButton el={scrollEl} />
      </ScrollContext.Provider>
      </div>
      <SettingsScreen />
      <ShellPrompts />
    </div>
  );
}

/** Появляется, как только страницу прокрутили на полэкрана. */
function ScrollTopButton({ el }: { el: HTMLElement | null }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!el) return;
    const onScroll = () => setShown(el.scrollTop > el.clientHeight * 0.5);
    onScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [el]);
  if (!shown || !el) return null;
  return (
    <button
      type="button"
      onClick={() => el.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}
      aria-label="Наверх"
      title="Наверх"
      className="fixed right-7 bottom-7 z-30 flex size-11 animate-fade items-center justify-center rounded-full border border-line bg-raised text-ink-2 shadow-[0_8px_24px_rgb(0_0_0/0.45)] transition-colors hover:border-ink-4 hover:text-ink"
    >
      <ArrowUp size={18} strokeWidth={2.25} />
    </button>
  );
}
