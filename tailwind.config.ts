import type { Config } from 'tailwindcss';
const config: Config = { content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'], theme: { extend: { colors: { ink: '#1E1B6B', accent: '#FF8A2A' }, boxShadow: { soft: '0 14px 40px rgba(31, 35, 72, .08)' } } }, plugins: [] };
export default config;
