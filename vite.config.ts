import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const HORIZONS = {
  kau: 'https://kau-mainnet.kinesisgroup.io',
  kag: 'https://kag-mainnet.kinesisgroup.io',
};

// `npm run dev` proxies to the local Supply Signals server (default :4173).
const SIGNAL_API = {
  '/api/v1': { target: 'http://127.0.0.1:4173', changeOrigin: false },
  '/healthz': { target: 'http://127.0.0.1:4173', changeOrigin: false },
};

function input(name: string, file: string): [string, string] {
  return [name, fileURLToPath(new URL(file, import.meta.url))];
}

export default defineConfig(({ mode }) => {
  const isStatic = mode === 'static';
  const allInputs = Object.fromEntries([
    input('main', './index.html'),
    input('signals', './signals.html'),
    input('tools', './tools.html'),
    input('addressCheck', './address-check.html'),
    input('paymentTrace', './payment-trace.html'),
    input('statements', './statements.html'),
    input('backing', './backing.html'),
  ]);
  // Static trust build: Address Check + Backing Verify (+ tools hub), no backend.
  const staticInputs = Object.fromEntries([
    input('tools', './tools.html'),
    input('addressCheck', './address-check.html'),
    input('backing', './backing.html'),
  ]);
  return {
    base: isStatic ? './' : '/',
    plugins: [react()],
    build: {
      outDir: isStatic ? 'dist-static' : 'dist',
      emptyOutDir: true,
      rollupOptions: { input: isStatic ? staticInputs : allInputs },
    },
    server: {
      port: 5173,
      proxy:
        mode === 'demo'
          ? {
              ...Object.fromEntries(
                Object.entries(HORIZONS).map(([metal, target]) => [
                  `/api/horizon/${metal}`,
                  {
                    target,
                    changeOrigin: true,
                    rewrite: (path: string) => path.replace(new RegExp(`^/api/horizon/${metal}`), ''),
                  },
                ]),
              ),
              ...SIGNAL_API,
            }
          : undefined,
    },
    preview: {
      port: 4173,
    },
  };
});
