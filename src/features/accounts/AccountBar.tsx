import { Search, Settings, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAccounts, useLiveGame } from '../../app/queries';
import { toForeignRef, useUi } from '../../app/store';
import { useIndicator } from '../../components/misc';
import { Modal, Popover, Tip } from '../../components/overlay';
import { cx } from '../../lib/cx';
import { profileIcon } from '../../lib/staticData';
import type { AccountDto } from '../../lib/types';
import { RiotIdForm } from './RiotIdForm';
import { SettingsPanel } from './SettingsPanel';
import { useAddOwnAccount } from './useAddOwnAccount';

/**
 * Верхняя полоса, как в клиенте Dota: свои аккаунты вкладками (переключение в один клик),
 * открытый чужой профиль — временной вкладкой с крестиком, справа поиск и настройки.
 * Добавление своего аккаунта — в настройках: нужно редко, место в полосе отдано вкладкам.
 */
export function AccountBar() {
  const { data: accounts } = useAccounts();
  const { selectedPuuid, viewingForeign, foreign, selectOwn, clearOwn, closeForeign, openForeign } = useUi();
  const [addOpen, setAddOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsBtn = useRef<HTMLButtonElement>(null);
  // Подложка активной вкладки переезжает между аккаунтами плавно.
  const activeTab = viewingForeign ? (foreign?.puuid ?? '') : (selectedPuuid ?? '');
  const [navRef, box] = useIndicator<HTMLElement>(activeTab);

  // Первый запуск или выбранный аккаунт пропал — берём первый. Своих не осталось — снимаем выбор (откроется приветствие).
  useEffect(() => {
    if (!accounts || accounts.some((a) => a.puuid === selectedPuuid)) return;
    if (accounts.length) selectOwn(accounts[0].puuid);
    else if (selectedPuuid) clearOwn();
  }, [accounts, selectedPuuid, selectOwn, clearOwn]);

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line-soft bg-abyss px-3">
      <nav ref={navRef} aria-label="Аккаунты" className="relative flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        {box && (
          <span
            aria-hidden
            className="pointer-events-none absolute top-1/2 h-10 -translate-y-1/2 rounded-[8px] bg-raised ring-1 ring-brass/50 ring-inset transition-[left,width] duration-300 ease-[cubic-bezier(0.25,1,0.5,1)]"
            style={{ left: box.left, width: box.width }}
          />
        )}
        {accounts?.map((a) => (
          <AccountTab key={a.puuid} account={a} active={!viewingForeign && a.puuid === selectedPuuid} onClick={() => selectOwn(a.puuid)} />
        ))}

        {foreign && (
          <>
            <span className="mx-1.5 h-6 w-px shrink-0 bg-line" aria-hidden />
            <AccountTab
              account={{ ...foreign, isOwn: false }}
              active={viewingForeign}
              onClick={() => openForeign(foreign)}
              hint="чужой профиль"
              onClose={closeForeign}
            />
          </>
        )}

      </nav>

      <div className="ml-auto flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          aria-haspopup="dialog"
          className={cx(
            'flex h-9 w-60 items-center gap-2 rounded-[8px] border px-3 text-sm transition-colors',
            searchOpen ? 'border-brass/60 bg-raised text-ink' : 'border-line bg-ground text-ink-3 hover:border-ink-4 hover:text-ink-2',
          )}
        >
          <Search size={15} strokeWidth={2.25} />
          Найти игрока по Riot ID
        </button>
        <Tip label="Настройки" side="bottom">
          <button
            ref={settingsBtn}
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            aria-label="Настройки"
            aria-expanded={settingsOpen}
            className={cx('flex size-9 items-center justify-center rounded-[8px] transition-colors', settingsOpen ? 'bg-raised text-ink' : 'text-ink-3 hover:bg-raised hover:text-ink')}
          >
            <Settings size={18} strokeWidth={2} />
          </button>
        </Tip>
      </div>

      <AddAccountDialog open={addOpen} onClose={() => setAddOpen(false)} />
      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />
      <Popover anchor={settingsBtn.current} open={settingsOpen} onClose={() => setSettingsOpen(false)} label="Настройки" align="end" stretch className="w-[372px]">
        <SettingsPanel
          onAddAccount={() => {
            setSettingsOpen(false);
            setAddOpen(true);
          }}
        />
      </Popover>
    </header>
  );
}

function AccountTab({
  account,
  active,
  onClick,
  hint,
  onClose,
}: {
  account: Pick<AccountDto, 'puuid' | 'gameName' | 'tagLine' | 'profileIconId' | 'isOwn'>;
  active: boolean;
  onClick: () => void;
  hint?: string;
  onClose?: () => void;
}) {
  const { data: live } = useLiveGame(account.isOwn ? account.puuid : null);
  const riotId = `${account.gameName}#${account.tagLine}`;
  return (
    <div
      data-active={active}
      className={cx('group relative flex h-10 shrink-0 items-center rounded-[8px] transition-colors duration-200', !active && 'hover:bg-panel')}
    >
      <button
        type="button"
        onClick={onClick}
        aria-current={active ? 'page' : undefined}
        aria-label={`${riotId}${live ? ', сейчас в игре' : ''}${hint ? `, ${hint}` : ''}`}
        className={cx('flex h-full items-center gap-2 pr-3 pl-1.5', onClose && 'pr-1')}
      >
        <span className="relative shrink-0">
          <img src={profileIcon(account.profileIconId)} alt="" className={cx('block size-7 rounded-full bg-raised', !account.isOwn && 'ring-1 ring-ink-4')} draggable={false} />
          {live && <span className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-abyss bg-brass" title="Сейчас в игре" />}
        </span>
        <span className={cx('text-sm font-medium whitespace-nowrap transition-colors duration-200', active ? 'text-ink' : 'text-ink-2 group-hover:text-ink')}>
          {account.gameName}
          <span className="font-normal text-ink-3">#{account.tagLine}</span>
        </span>
      </button>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label={`Закрыть профиль ${riotId}`}
          className="mr-1 flex size-6 items-center justify-center rounded-[6px] text-ink-3 hover:bg-line hover:text-ink"
        >
          <X size={14} strokeWidth={2.25} />
        </button>
      )}
    </div>
  );
}

function AddAccountDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const addOwn = useAddOwnAccount();
  return (
    <Modal open={open} onClose={onClose} title="Добавить свой аккаунт">
      <div className="p-5">
        <h2 className="text-lg font-semibold">Добавить свой аккаунт</h2>
        <p className="mt-1 mb-4 text-sm text-ink-2">
          Аккаунт появится вкладкой в верхней полосе. Последние 20 игр загрузятся сразу, остальной сезон — в фоне. ±LP начнём считать со следующей игры.
        </p>
        <RiotIdForm
          autoFocus
          submitLabel="Добавить"
          pendingLabel="Ищем…"
          secondary={
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Отмена
            </button>
          }
          onFound={async (a) => {
            await addOwn(a);
            onClose();
          }}
        />
      </div>
    </Modal>
  );
}

/** Поиск игрока: диалог по центру с размытым фоном, два поля Riot ID и недавно открытые профили. */
function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { recentSearches, openForeign, selectOwn } = useUi();
  return (
    <Modal open={open} onClose={onClose} title="Найти игрока">
      <div className="p-5">
        <h2 className="text-lg font-semibold">Найти игрока</h2>
        <p className="mt-1 mb-4 text-sm text-ink-2">Чужой профиль откроется отдельной вкладкой в верхней полосе, свой аккаунт — просто переключится.</p>
        <RiotIdForm
          autoFocus
          submitLabel="Найти"
          pendingLabel="Ищем…"
          secondary={
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Закрыть
            </button>
          }
          onFound={(a) => {
            if (a.isOwn) selectOwn(a.puuid);
            else openForeign(toForeignRef(a));
            onClose();
          }}
        />
        {recentSearches.length > 0 && (
          <div className="mt-4 border-t border-line-soft pt-3">
            <h3 className="mb-1 text-xs text-ink-3">Недавно открывали</h3>
            <ul>
              {recentSearches.map((r) => (
                <li key={r.puuid}>
                  <button
                    type="button"
                    onClick={() => {
                      openForeign(r);
                      onClose();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-left text-sm hover:bg-raised"
                  >
                    <img src={profileIcon(r.profileIconId)} alt="" className="size-6 rounded-full" />
                    <span className="truncate">
                      {r.gameName}
                      <span className="text-ink-3">#{r.tagLine}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}
