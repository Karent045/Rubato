import { customAlphabet } from 'nanoid';
// URL/start-param safe ids (Telegram start params allow A-Za-z0-9_-; we avoid '_' as it separates kind and id)
export const newId = customAlphabet('0123456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ', 10);
export const newToken = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ', 40);
