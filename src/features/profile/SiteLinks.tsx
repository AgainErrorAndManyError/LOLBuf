import { Tip } from '../../components/overlay';
import { openExternal } from '../../lib/openExternal';
import { PROFILE_SITES, profileUrl } from '../../lib/profileSites';
import type { AccountDto } from '../../lib/types';
import { SITE_ICONS, useSiteLinks } from './useSiteLinks';

/** Кнопки-иконки в шапке профиля: профиль игрока на op.gg, League of Graphs, Mobalytics в системном браузере. */
export function SiteLinks({ account }: { account: Pick<AccountDto, 'gameName' | 'tagLine' | 'platform'> }) {
  const hidden = useSiteLinks((s) => s.hidden);
  const sites = PROFILE_SITES.filter((s) => !hidden.includes(s.id));
  if (!sites.length) return null;
  return (
    <ul className="flex items-center gap-1.5" aria-label="Профиль на сайтах статистики">
      {sites.map((s) => (
        <li key={s.id}>
          <Tip label={`Открыть на ${s.name}`} side="bottom">
            <button
              type="button"
              aria-label={`Открыть профиль на ${s.name}`}
              onClick={() => openExternal(profileUrl(s.id, account.gameName, account.tagLine, account.platform)).catch(() => {})}
              className="flex size-8 items-center justify-center rounded-[8px] border border-line-soft bg-panel transition-[border-color,transform] duration-150 hover:-translate-y-px hover:border-ink-4 active:translate-y-0"
            >
              <img src={SITE_ICONS[s.id]} alt="" width={20} height={20} className="size-5 rounded-[5px]" draggable={false} />
            </button>
          </Tip>
        </li>
      ))}
    </ul>
  );
}
