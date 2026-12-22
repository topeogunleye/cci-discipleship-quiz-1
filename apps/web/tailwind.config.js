/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: '#B5173A', // v1 theme color — keep for visual continuity
          dark: '#8E1230',
        },
        surface: '#F5F6FB', // v1 background color
      },
    },
  },
  plugins: [],
};
