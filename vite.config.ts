import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const HORIZONS = {
  kau: 'https://kau-mainnet.kinesisgroup.io',
  kag: 'https://kag-mainnet.kinesisgroup.io',
};

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  server: {
    port: 5173,
    proxy:
      mode === 'demo'
        ? Object.fromEntries(
            Object.entries(HORIZONS).map(([metal, target]) => [
              `/api/horizon/${metal}`,
              {
                target,
                changeOrigin: true,
                rewrite: (path: string) => path.replace(new RegExp(`^/api/horizon/${metal}`), ''),
              },
            ]),
          )
        : undefined,
  },
  preview: {
    port: 4173,
  },
}));
