import { Switch } from '../../components/overlay';
import { SettingsGroup } from '../settings/ui';
import { PROFILE_SITES, profileUrl } from '../../lib/profileSites';
import { SITE_ICONS, useSiteLinks } from './useSiteLinks';

/** Настройка: какие сайты статистики показывать кнопками в шапке профиля. Сохраняется в localStorage. */
export function SiteLinksSettings() {
  const hidden = useSiteLinks((s) => s.hidden);
  const setShown = useSiteLinks((s) => s.setShown);
  return (
    <SettingsGroup title="Профиль на сайтах" hint="Кнопки в шапке профиля открывают того же игрока на сайтах статистики в браузере.">
      <ul className="max-w-[560px] divide-y divide-line-soft">
        {PROFILE_SITES.map((s) => {
          const host = new URL(profileUrl(s.id, 'Имя', 'тег')).host.replace(/^www\./, '');
          return (
            <li key={s.id} className="flex items-center gap-3">
              <img src={SITE_ICONS[s.id]} alt="" width={24} height={24} className="size-6 shrink-0 rounded-[6px]" draggable={false} />
              <div className="min-w-0 flex-1">
                <Switch
                  label={s.name}
                  hint={host.toLowerCase() === s.name.toLowerCase() ? undefined : host}
                  checked={!hidden.includes(s.id)}
                  onChange={(v) => setShown(s.id, v)}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </SettingsGroup>
  );
}
