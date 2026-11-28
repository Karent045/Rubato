import { Api, InlineKeyboard } from 'grammy';
import { config } from '../config.js';

let api: Api | null = null;
export function botApi() {
  if (!config.BOT_TOKEN) return null;
  if (!api) api = new Api(config.BOT_TOKEN, { apiRoot: config.TELEGRAM_API_ROOT } as any);
  return api;
}
export function webAppUrl(path = '/') { return `${config.WEBAPP_URL}${path}`; }
export function canUseWebAppButtons() { return config.WEBAPP_URL.startsWith('https://'); }

/** Keyboard with a Mini App button (falls back to a URL button when WEBAPP_URL is not HTTPS). */
export function openAppKeyboard(label: string, path: string) {
  const kb = new InlineKeyboard();
  return canUseWebAppButtons() ? kb.webApp(label, webAppUrl(path)) : kb.url(label, webAppUrl(path));
}
