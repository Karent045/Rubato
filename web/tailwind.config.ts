import type { Config } from 'tailwindcss';
export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#0a0507', 900: '#0a0507', 800: '#110a0c', 700: '#181013', 600: '#211619', 500: '#2c1e22' },
        wine: { DEFAULT: '#5c1226', 900: '#1f070d', 800: '#2e0a14', 700: '#430e1d', 600: '#5c1226', 500: '#7d1933' },
        ember: { DEFAULT: '#ff4d6d', 400: '#ff6b85', 300: '#ff8fa3', 200: '#ffb3c1', 600: '#e63956', 700: '#c22a46' },
        rose: { soft: '#ffb3c1' },
        fog: { DEFAULT: '#a8949a', 300: '#c9b8bd', 400: '#a8949a', 500: '#7d6b70', 600: '#5a4b4f' },
        snow: '#f7eff1',
      },
      fontFamily: {
        display: ['"Unbounded Variable"', 'system-ui', 'sans-serif'],
        sans: ['"Manrope Variable"', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      boxShadow: {
        glow: '0 0 40px -8px rgba(255,77,109,.55)',
        'glow-lg': '0 20px 80px -20px rgba(255,77,109,.6)',
        card: '0 10px 40px -12px rgba(0,0,0,.7)',
      },
      borderRadius: { '4xl': '2rem' },
      keyframes: {
        'eq': { '0%,100%': { transform: 'scaleY(.3)' }, '50%': { transform: 'scaleY(1)' } },
        'spin-slow': { to: { transform: 'rotate(360deg)' } },
        'float': { '0%,100%': { transform: 'translate3d(0,0,0) scale(1)' }, '50%': { transform: 'translate3d(3%,-4%,0) scale(1.08)' } },
        'shimmer': { '100%': { transform: 'translateX(100%)' } },
      },
      animation: {
        eq: 'eq 1s ease-in-out infinite',
        'spin-slow': 'spin-slow 18s linear infinite',
        float: 'float 18s ease-in-out infinite',
        shimmer: 'shimmer 1.6s infinite',
      },
    },
  },
  plugins: [],
} satisfies Config;
