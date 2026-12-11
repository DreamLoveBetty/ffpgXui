import { useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { Moon, Sun } from 'lucide-react';
import { useThemeStore } from '@renderer/stores/useThemeStore';
import { transitionThemeWithRipple } from '@renderer/utils/themeTransition';

export function ThemeToggle() {
  const theme = useThemeStore((s) => s.theme);
  const lightRef = useRef<HTMLButtonElement>(null);
  const darkRef = useRef<HTMLButtonElement>(null);

  const getClickOrigin = (e: MouseEvent<HTMLButtonElement>): { x: number; y: number } => {
    if (e.clientX !== 0 || e.clientY !== 0) {
      return { x: e.clientX, y: e.clientY };
    }
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = theme === 'light' ? 'dark' : 'light';
    const targetBtn = next === 'dark' ? darkRef.current : lightRef.current;
    const rect = targetBtn?.getBoundingClientRect();
    const origin = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : undefined;
    transitionThemeWithRipple(next, origin);
    targetBtn?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label="外观模式"
      className="glass-segment-track relative grid h-[30px] w-[64px] grid-cols-2 items-center rounded-full p-[3px]"
    >
      <span
        aria-hidden="true"
        className={`glass-segment-thumb pointer-events-none absolute inset-y-[3px] left-[3px] w-[calc(50%-3px)] rounded-full transition-transform duration-200 ease-[var(--ease-out)] ${
          theme === 'dark' ? 'translate-x-full' : 'translate-x-0'
        }`}
      />
      <button
        ref={lightRef}
        type="button"
        role="radio"
        aria-checked={theme === 'light'}
        aria-label="日间模式"
        title="日间模式"
        tabIndex={theme === 'light' ? 0 : -1}
        onClick={(e) => transitionThemeWithRipple('light', getClickOrigin(e))}
        onKeyDown={handleKeyDown}
        className={`pressable relative z-10 flex h-full w-full items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
          theme === 'light' ? 'text-ink' : 'text-ink-muted hover:text-ink'
        }`}
      >
        <Sun className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      <button
        ref={darkRef}
        type="button"
        role="radio"
        aria-checked={theme === 'dark'}
        aria-label="夜间模式"
        title="夜间模式"
        tabIndex={theme === 'dark' ? 0 : -1}
        onClick={(e) => transitionThemeWithRipple('dark', getClickOrigin(e))}
        onKeyDown={handleKeyDown}
        className={`pressable relative z-10 flex h-full w-full items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
          theme === 'dark' ? 'text-ink' : 'text-ink-muted hover:text-ink'
        }`}
      >
        <Moon className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
