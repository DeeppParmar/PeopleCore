import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#F5F6F4',
        surface: '#FFFFFF',
        ink: '#15191E',
        muted: '#596270',
        line: '#E2E5E9',
        accent: '#27476E',
        'accent-hover': '#1E3A5C',
        ok: '#14663B',
        warn: '#8F4B00',
        danger: '#B42318',
      },
      fontFamily: {
        sans: ['var(--font-ibm-plex)', 'sans-serif'],
      },
      borderRadius: {
        DEFAULT: '8px',
      },
    },
  },
  plugins: [],
};

export default config;
