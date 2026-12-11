import { create } from 'zustand';
import type { AppTheme } from '@shared/ipc';

export const THEME_STORAGE_KEY = 'ffpgxui.theme';

export function readStoredTheme(): AppTheme {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return raw === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function syncNativeTheme(theme: AppTheme): void {
  try {
    void window.ffpgx?.app?.setNativeTheme?.(theme)?.catch(() => undefined);
  } catch {
    // Ignore bridge unavailability during isolated tests
  }
}

export function applyTheme(theme: AppTheme, options?: { syncNative?: boolean }): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }

  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage quota or security errors in restricted environments
  }

  if (options?.syncNative !== false) {
    syncNativeTheme(theme);
  }
}

interface ThemeState {
  theme: AppTheme;
  setTheme: (theme: AppTheme, options?: { syncNative?: boolean }) => void;
  toggleTheme: () => void;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: readStoredTheme(),
  setTheme: (theme, options) => {
    applyTheme(theme, options);
    set({ theme });
  },
  toggleTheme: () => {
    const next: AppTheme = get().theme === 'dark' ? 'light' : 'dark';
    get().setTheme(next);
  }
}));
