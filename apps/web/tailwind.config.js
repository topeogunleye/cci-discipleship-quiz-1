/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        serif: ['"Newsreader"', 'Georgia', 'Cambria', '"Times New Roman"', 'serif'],
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      colors: {
        brand: {
          DEFAULT: '#B5173A', // CCI Crimson wax seal
          dark: '#8E1230',
          light: '#E85D78',
        },
        canvas: 'var(--bg-canvas)',
        card: 'var(--bg-card)',
        subtle: 'var(--bg-subtle)',
        inset: 'var(--bg-inset)',
        surface: 'var(--bg-subtle)',
        ink: {
          DEFAULT: 'var(--ink-primary)',
          secondary: 'var(--ink-secondary)',
          muted: 'var(--ink-muted)',
        },
        olive: {
          DEFAULT: 'var(--olive-fill)',
          text: 'var(--olive-text)',
          soft: 'var(--olive-soft)',
        },
        brass: {
          DEFAULT: 'var(--brass-fill)',
          text: 'var(--brass-text)',
          soft: 'var(--brass-soft)',
        },
        crimson: {
          DEFAULT: '#B5173A',
          deep: '#8E1230',
          text: 'var(--crimson-text)',
          soft: 'var(--crimson-soft)',
        },
        hairline: 'var(--border-hairline)',
        edge: 'var(--border-strong)',
      },
      boxShadow: {
        paper: 'var(--shadow-paper)',
        'paper-lg': 'var(--shadow-paper-lg)',
        'index-card': 'var(--shadow-index-card)',
        pill: 'var(--shadow-pill)',
        seal: '0 2px 8px -1px rgba(181, 23, 58, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.22)',
      },
      borderRadius: {
        '2.5xl': '1.25rem',
        '3.5xl': '1.75rem',
      },
      keyframes: {
        'study-shimmer': {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        'card-reveal': {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'sheet-in': {
          '0%': { opacity: '0', transform: 'translateX(14px)' },
          '100%': { opacity: '1', transform: 'translateX(0)' },
        },
      },
      animation: {
        'study-shimmer': 'study-shimmer 2.1s linear infinite',
        'card-reveal': 'card-reveal 260ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'sheet-in': 'sheet-in 240ms cubic-bezier(0.22, 1, 0.36, 1) both',
      },
    },
  },
  plugins: [],
};
