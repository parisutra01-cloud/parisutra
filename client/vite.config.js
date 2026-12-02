import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  // Only explicitly approved browser values may be embedded in the bundle.
  const clean = (env) =>
    Object.fromEntries(
      Object.entries(env).map(([key, value]) => [key, String(value).trim().replace(/^["']+|["']+$/g, '')])
    );
  const fromServer = clean(loadEnv(mode, path.resolve(__dirname, '../server'), 'VITE_'));
  const fromClient = clean(loadEnv(mode, __dirname, 'VITE_'));
  const publicKeys = [
    'VITE_API_URL',
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_APP_ID',
    'VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_MESSAGING_SENDER_ID',
    'VITE_FIREBASE_PROJECT_ID',
    'VITE_FIREBASE_STORAGE_BUCKET',
  ];
  const viteEnv = Object.fromEntries(publicKeys.map((key) => [key, fromClient[key] || fromServer[key] || '']));

  return {
    plugins: [react()],
    envDir: __dirname,
    envPrefix: [],
    define: Object.fromEntries(
      Object.entries(viteEnv).map(([key, value]) => [`import.meta.env.${key}`, JSON.stringify(value)])
    ),
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://localhost:5050',
          changeOrigin: true,
        },
      },
    },
  };
});
