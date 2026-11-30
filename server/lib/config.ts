// Settings of a service: the unit's environment (EnvironmentFile=%h/.config/weft/weft.env on asus), with defaults.
import { homedir } from 'node:os';
import { join } from 'node:path';

/** `~/x` and `%h/x` (systemd's home) become absolute. */
export const expandHome = (path: string) => path.replace(/^(~|%h)(?=\/|$)/, homedir());

export function env(name: string, fallback?: string) {
  const value = process.env[name];
  if (value !== undefined && value !== '') return value;
  if (fallback === undefined) throw new Error(`${name} is not set`);
  return fallback;
}

export const envInt = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && process.env[name] !== '' ? value : fallback;
};

/** The served data of a service on asus: ~/matrix-spike/<name>, or $DATA. */
export const dataDir = (name: string) => expandHome(env('DATA', join(homedir(), 'matrix-spike', name)));
