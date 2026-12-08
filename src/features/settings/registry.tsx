// Реестр настроек: разделы слева и секции в них.
//
// Новая секция — одна строка в SECTIONS: { category, id, component }.
// - component — компонент без пропсов. Свои группы он рисует через <SettingsGroup> из ./ui (заголовок, пояснение,
//   элементы); внешних отступов у него нет: интервалы и разделители между секциями ставит экран настроек.
// - Порядок в разделе — порядок строк. Раздел без секций показывает заглушку из CATEGORIES[].empty.
// - previewOnly — только в превью в браузере (на моках); tauriOnly — только в приложении.
import { AppWindow, FlaskConical, Info, KeyRound, Palette, Radio, UserRound, Users, type LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { SettingsCategory } from '../../app/store';
import { AppearanceSettings } from '../accounts/AppearanceSettings';
import { LcuSettings } from '../accounts/LcuPanel';
import { OwnAccountsSettings } from '../accounts/OwnAccountsSettings';
import { AboutSettings } from './AboutSettings';
import { ApiKeySettings } from './ApiKeySettings';
import { AppShellSettings } from './AppShellSettings';
import { MockSettings } from './MockSettings';
import { RateLimitSettings } from './RateLimitSettings';

export interface SettingsSection {
  category: SettingsCategory;
  /** Уникальный id (ключ React и якорь). */
  id: string;
  component: ComponentType;
  previewOnly?: boolean;
  tauriOnly?: boolean;
}

export const SECTIONS: SettingsSection[] = [
  { category: 'accounts', id: 'own-accounts', component: OwnAccountsSettings },
  { category: 'accounts', id: 'lol-client', component: LcuSettings },
  { category: 'riot', id: 'api-key', component: ApiKeySettings },
  { category: 'riot', id: 'rate-limits', component: RateLimitSettings },
  // Секции других веток — подключаются при слиянии, по строке на компонент (и импорт сверху):
  // { category: 'live', id: 'load-order', component: LoadOrderSettings }, // src/features/live/LoadOrderSettings.tsx
  // { category: 'live', id: 'live-search', component: LiveSearchSettings }, // src/features/live/LiveSearchSettings.tsx
  // { category: 'profile', id: 'site-links', component: SiteLinksSettings }, // SiteLinksSettings.tsx (шапка профиля)
  { category: 'appearance', id: 'appearance', component: AppearanceSettings },
  { category: 'app', id: 'window', component: AppShellSettings },
  { category: 'about', id: 'about', component: AboutSettings },
  { category: 'mock', id: 'mock', component: MockSettings, previewOnly: true },
];

export interface SettingsCategoryDef {
  id: SettingsCategory;
  label: string;
  icon: LucideIcon;
  /** Подзаголовок раздела. */
  description: string;
  /** Что будет в разделе, пока в нём нет секций. */
  empty?: string;
  previewOnly?: boolean;
}

export const CATEGORIES: SettingsCategoryDef[] = [
  { id: 'accounts', label: 'Аккаунты', icon: Users, description: 'Свои аккаунты и клиент League of Legends на этом компьютере.' },
  { id: 'riot', label: 'Riot API', icon: KeyRound, description: 'Ключ, с которым LolBuff обращается к Riot, и лимиты запросов.' },
  {
    id: 'live',
    label: 'Текущая игра',
    icon: Radio,
    description: 'Как LolBuff находит игру и в каком порядке загружает игроков.',
    empty: 'Здесь появятся порядок загрузки игроков и интервал поиска игры через Riot API.',
  },
  {
    id: 'profile',
    label: 'Профиль и сайты',
    icon: UserRound,
    description: 'Шапка профиля и ссылки на внешние сайты статистики.',
    empty: 'Здесь можно будет выбрать, какие кнопки сайтов показывать в шапке профиля.',
  },
  { id: 'appearance', label: 'Внешний вид', icon: Palette, description: 'Тема, цвет акцента и верхняя панель окна.' },
  { id: 'app', label: 'Приложение', icon: AppWindow, description: 'Что делает крестик, трей и запуск вместе с Windows.' },
  { id: 'about', label: 'О программе', icon: Info, description: 'Версия, лицензии и уведомление Riot Games.' },
  { id: 'mock', label: 'Макет', icon: FlaskConical, description: 'Переключатели состояний для проверки интерфейса на тестовых данных.', previewOnly: true },
];
