import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: ['selector', '[data-theme="dark"]'],
  content: ['./src/renderer/index.html', './src/renderer/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          DEFAULT: 'rgb(var(--c-ink) / <alpha-value>)',
          2: 'rgb(var(--c-ink-2) / <alpha-value>)',
          3: 'rgb(var(--c-ink-3) / <alpha-value>)',
          muted: 'rgb(var(--c-ink-muted) / <alpha-value>)',
          subtle: 'rgb(var(--c-ink-subtle) / <alpha-value>)'
        },
        primary: {
          DEFAULT: 'rgb(var(--c-primary) / <alpha-value>)',
          hover: 'rgb(var(--c-primary-hover) / <alpha-value>)'
        },
        'on-primary': 'rgb(var(--c-on-primary) / <alpha-value>)',
        surface: 'rgb(var(--c-surface) / <alpha-value>)',
        line: {
          DEFAULT: 'rgb(var(--c-line) / <alpha-value>)',
          strong: 'rgb(var(--c-line-strong) / <alpha-value>)',
          stronger: 'rgb(var(--c-line-stronger) / <alpha-value>)'
        },
        fill: {
          DEFAULT: 'rgb(var(--c-fill) / <alpha-value>)',
          2: 'rgb(var(--c-fill-2) / <alpha-value>)'
        },
        'track-audio-blue': '#2563EB',
        'track-audio-orange': '#EA580C'
      },
      borderRadius: {
        card: '16px',
        glass: '22px',
        bar: '18px',
        modal: '24px'
      },
      boxShadow: {
        card: '0 1px 2px rgba(17, 24, 39, 0.04)',
        floating: '0 8px 24px rgba(17, 24, 39, 0.08)',
        glass:
          'inset 0 1px 0 rgba(255, 255, 255, 0.90), 0 8px 28px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04)',
        'glass-strong':
          'inset 0 1px 0 rgba(255, 255, 255, 0.94), 0 20px 56px rgba(15, 23, 42, 0.14), 0 2px 8px rgba(15, 23, 42, 0.06)'
      }
    }
  },
  plugins: []
};

export default config;
