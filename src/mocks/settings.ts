// Макет настроек и панели «Состояние» для превью в браузере: ключ, лимиты, поведение окна, занятость лимитов.
import type { ApiSettingsDto, AppSettingsDto, KeySaveDto, RateStatusDto } from '../lib/types';

export const apiSettings: ApiSettingsDto = {
  keySource: 'env',
  keyHint: '7f3a',
  keyStatus: 'ok',
  keyReason: null,
  credentialTarget: 'LolBuff:riot-api-key',
  envPath: 'C:\\Games\\LolBuff\\.env',
  envKeyUsable: true,
  ratePerSecond: 20,
  ratePer2min: 100,
  ratesFromSettings: false,
  defaultRatePerSecond: 20,
  defaultRatePer2min: 100,
  maxRatePerSecond: 500,
  maxRatePer2min: 100_000,
};

export const appSettings: AppSettingsDto = {
  closeToTray: false,
  autostart: false,
  startHidden: false,
  closeAsked: false,
  autostartAsked: false,
  autostartError: null,
};

/** Ключ в макете: «RGAPI-…» с «403» внутри — Riot его не примет, «401» — тоже; остальные принимаются. */
export function checkKey(key: string): KeySaveDto['status'] {
  const k = key.trim();
  if (!k.startsWith('RGAPI-') || k.length < 20) return 'invalid';
  if (k.includes('403')) return 'forbidden';
  if (k.includes('401')) return 'unauthorized';
  return 'ok';
}

// ——— Занятость лимитов: тикает раз в секунду, как событие `rate-status` бэкенда ———

const sentLog: number[] = [];
let total = 0;
let blockedUntil = 0;
let rate: RateStatusDto = snapshot();
const listeners = new Set<(s: RateStatusDto) => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function snapshot(): RateStatusDto {
  const now = Date.now();
  while (sentLog.length && sentLog[0] < now - 120_000) sentLog.shift();
  const inSec = sentLog.filter((t) => t > now - 1000).length;
  return {
    windows: [
      { host: 'euw1', windowSecs: 1, limit: apiSettings.ratePerSecond, used: Math.ceil(inSec / 2) },
      { host: 'euw1', windowSecs: 120, limit: apiSettings.ratePer2min, used: Math.ceil(sentLog.length / 3) },
      { host: 'europe', windowSecs: 1, limit: apiSettings.ratePerSecond, used: Math.floor(inSec / 2) },
      { host: 'europe', windowSecs: 120, limit: apiSettings.ratePer2min, used: sentLog.length - Math.ceil(sentLog.length / 3) },
    ],
    queued: [0, Math.max(0, sentLog.length - 60) % 4, 0, sentLog.length > 70 ? 6 : 0],
    sent: [Math.round(total * 0.2), Math.round(total * 0.5), Math.round(total * 0.1), total - Math.round(total * 0.2) - Math.round(total * 0.5) - Math.round(total * 0.1)],
    total,
    blockedSecs: Math.max(0, Math.ceil((blockedUntil - now) / 1000)),
  };
}

function tick() {
  const now = Date.now();
  // Всплески запросов, как при открытии лайв-игры: иногда 5–12 за секунду, обычно 0–2.
  const burst = Math.random() < 0.12 ? 5 + Math.floor(Math.random() * 8) : Math.floor(Math.random() * 3);
  if (now >= blockedUntil) {
    const room = Math.max(0, apiSettings.ratePer2min - 10 - sentLog.length);
    for (let i = 0; i < Math.min(burst, room); i++) sentLog.push(now - Math.random() * 900);
    sentLog.sort((a, b) => a - b);
    total += Math.min(burst, room);
  }
  rate = snapshot();
  for (const cb of listeners) cb(rate);
}

export function rateStatus(): RateStatusDto {
  return rate;
}

export function onRateStatus(cb: (s: RateStatusDto) => void): () => void {
  listeners.add(cb);
  if (!timer) {
    // Стартовая картина: окно 2 мин уже наполовину занято.
    if (!total) {
      const now = Date.now();
      for (let i = 0; i < 46; i++) sentLog.push(now - 110_000 + i * 2300);
      total = 128;
      rate = snapshot();
    }
    timer = setInterval(tick, 1000);
  }
  return () => {
    listeners.delete(cb);
    if (!listeners.size && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** Riot ответил 429: пауза по Retry-After видна в панели «Состояние». */
export function block(secs: number) {
  blockedUntil = Date.now() + secs * 1000;
  rate = snapshot();
  for (const cb of listeners) cb(rate);
}
