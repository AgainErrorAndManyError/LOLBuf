import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAccounts } from '../../app/queries';
import { Modal } from '../../components/overlay';
import { removeAccount } from '../../lib/api';
import { cx } from '../../lib/cx';
import { profileIcon } from '../../lib/staticData';
import type { AccountDto } from '../../lib/types';
import { SettingsGroup } from '../settings/ui';
import { RiotIdForm } from './RiotIdForm';
import { useAddOwnAccount } from './useAddOwnAccount';

/** «Мои аккаунты» в настройках: список с удалением и добавление по Riot ID. */
export function OwnAccountsSettings() {
  const { data: accounts } = useAccounts();
  const [adding, setAdding] = useState(false);
  return (
    <SettingsGroup
      title="Мои аккаунты"
      hint="Вкладки в верхней полосе. По своим аккаунтам LolBuff докачивает сезон, считает ±LP и ловит начало игры."
      aside={
        <button type="button" className="btn btn-secondary h-8 shrink-0 px-3" onClick={() => setAdding(true)}>
          <Plus size={15} strokeWidth={2.25} />
          Добавить
        </button>
      }
    >
      {accounts?.length ? (
        <ul className="max-w-[560px] divide-y divide-line-soft border-y border-line-soft">
          {accounts.map((a) => (
            <OwnAccountRow key={a.puuid} a={a} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-3">Своих аккаунтов пока нет.</p>
      )}
      <AddAccountDialog open={adding} onClose={() => setAdding(false)} />
    </SettingsGroup>
  );
}

/**
 * Свой аккаунт в настройках. Удаление подтверждается в той же строке, без отдельного окна.
 * Удаляется только отметка «мой»: скачанные матчи остаются, профиль можно открыть поиском как чужой.
 */
function OwnAccountRow({ a }: { a: AccountDto }) {
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => removeAccount(a.puuid),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['accounts'] });
      await qc.invalidateQueries({ queryKey: ['profile', a.puuid] });
    },
  });

  return (
    <li className={cx('flex h-11 items-center gap-2.5 px-2 text-sm', confirming && 'bg-loss/10')}>
      <img src={profileIcon(a.profileIconId)} alt="" className="size-7 shrink-0 rounded-full bg-raised" draggable={false} />
      {confirming ? (
        <>
          <span className="min-w-0 flex-1 truncate">
            Удалить <span className="font-medium">{a.gameName}</span> из моих? <span className="text-ink-3">Матчи останутся в базе.</span>
          </span>
          <button
            type="button"
            className="btn h-7 shrink-0 bg-loss px-2.5 text-xs font-semibold text-white hover:bg-loss/85"
            disabled={remove.isPending}
            autoFocus
            onClick={() => remove.mutate()}
          >
            {remove.isPending && <LoaderCircle size={12} className="animate-spin-slow" />}
            Удалить
          </button>
          <button type="button" className="btn btn-ghost h-7 shrink-0 px-2.5 text-xs" disabled={remove.isPending} onClick={() => setConfirming(false)}>
            Отмена
          </button>
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate">
            {a.gameName}
            <span className="text-ink-3">#{a.tagLine}</span>
          </span>
          <button
            type="button"
            className="btn btn-ghost size-7 shrink-0 p-0 text-ink-3 hover:text-loss"
            onClick={() => setConfirming(true)}
            aria-label={`Удалить ${a.gameName}#${a.tagLine} из моих аккаунтов`}
            title="Удалить из моих аккаунтов"
          >
            <Trash2 size={14} />
          </button>
        </>
      )}
      {remove.isError && <span className="sr-only">Не удалось удалить аккаунт</span>}
    </li>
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
