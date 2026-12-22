import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

const siteUrl = (process.env.SITE_URL || 'https://linkmedic.ichim.me').replace(/\/$/, '');

export default defineConfig({
  site: siteUrl,
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
  },
});
