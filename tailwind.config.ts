import type { Config } from 'tailwindcss';
const config: Config = { content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'], theme: { extend: { colors: { ink: '#1E1B6B', accent: '#FF8A2A', teal: '#168C86', sunset: '#E96D8A', sand: '#F4E7CF' }, boxShadow: { soft: '0 16px 44px rgba(31, 35, 72, .11)', lift: '0 22px 54px rgba(31, 35, 72, .16)' }, borderRadius: { '4xl': '2rem' }, fontFamily: { display: ['var(--font-display)', 'sans-serif'], sans: ['var(--font-body)', 'sans-serif'] } } }, plugins: [] };
export default config;
