/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './{App,index}.tsx', './{components,pages,store,lib,data}/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: '#4F46E5',
        'primary-dark': '#4338CA',
        secondary: '#0D9488',
        // These five follow the light/dark theme (variables defined in index.css); the sidebar is dark in both.
        background: 'rgb(var(--c-background) / <alpha-value>)',
        sidebar: '#0F172A',
        'sidebar-hover': '#1E293B',
        'text-main': 'rgb(var(--c-text-main) / <alpha-value>)',
        'text-light': 'rgb(var(--c-text-light) / <alpha-value>)',
        card: 'rgb(var(--c-card) / <alpha-value>)',
        border: 'rgb(var(--c-border) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['Inter', 'sans-serif'],
      },
    },
  },
  plugins: [],
};