import type { HorizonMode } from './horizon';

export function browserHorizonMode(): HorizonMode {
  return import.meta.env.VITE_HORIZON_MODE === 'proxy' ? 'proxy' : 'direct';
}

export function isDemoProxy(): boolean {
  return browserHorizonMode() === 'proxy';
}

export function evidenceUrl(file: string): string {
  const cleaned = file.replace(/^\/+/, '');
  return `/evidence/${cleaned}`;
}
