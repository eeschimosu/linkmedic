import { defineConfig } from 'astro/config';
import cspHashes from './scripts/csp-hashes.mjs';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

const siteUrl = (process.env.SITE_URL || 'https://linkmedic.iglustar.io').replace(/\/$/, '');

export default defineConfig({
  site: siteUrl,
  integrations: [react(), cspHashes()],
  vite: {
    plugins: [tailwindcss()],
  },
});
