import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { RoomSettings } from '@shared/schemas';

export type Quality = 'auto' | 'low' | 'medium' | 'high';
interface Settings {
  music: number; effects: number; muted: boolean;
  quality: Quality; shadows: boolean; speed: 1 | 1.75 | 3; /** Камера сама показує кубики й фішку у свій хід. */ autoCamera: boolean; reducedMotion: boolean;
  name: string; server: string; /** Останні налаштування партії: з них починається нова. */ rules: RoomSettings | null;
  set(p: Partial<Omit<Settings, 'set'>>): void;
}
export const isTouch = (): boolean => matchMedia('(pointer: coarse)').matches;
export const useSettings = create<Settings>()(persist(set => ({
  music: 0.45, effects: 0.8, muted: false, quality: 'auto', shadows: true, speed: 1, autoCamera: true,
  reducedMotion: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches, name: '', server: '', rules: null,
  set: p => set(p),
}), { name: 'mandrivka.settings' }));

export interface Graphics { mobile: boolean; dpr: number; shadows: boolean; texture: number; antialias: boolean }
export function graphicsOf(q: Quality, shadows: boolean): Graphics {
  const touch = isTouch(), cores = navigator.hardwareConcurrency || 4, mem = (navigator as { deviceMemory?: number }).deviceMemory ?? 4;
  const real = q !== 'auto' ? q : touch ? (cores >= 6 ? 'medium' : 'low') : cores <= 4 || mem < 4 ? 'medium' : 'high';
  const px = window.devicePixelRatio || 1;
  return real === 'low' ? { mobile: true, dpr: Math.min(1.25, px), shadows: false, texture: 2048, antialias: false }
    : real === 'medium' ? { mobile: touch, dpr: Math.min(1.75, px), shadows, texture: touch ? 2048 : 4096, antialias: true }
    : { mobile: false, dpr: Math.min(2, px), shadows, texture: 4096, antialias: true };
}
/** Адреса сервера: у вебверсії — той самий хост, у застосунках — із налаштувань або збірки. */
export function serverUrl(): string {
  const s = useSettings.getState().server.trim() || (import.meta.env.VITE_SERVER_URL as string | undefined) || '';
  if (s) return `${s.replace(/^http/, 'ws').replace(/\/+$/, '').replace(/\/ws$/, '')}/ws`;
  if (!/^https?:$/.test(location.protocol) || (window as { Capacitor?: unknown }).Capacitor) return '';
  return `${location.origin.replace(/^http/, 'ws')}/ws`;
}
