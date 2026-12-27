import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { isNativePlatform } from './lib/nativeBridge';
import './index.css';

// Register offline-first Service Worker on http/https web origins (Capacitor native uses bundled assets)
if (
  typeof window !== 'undefined' &&
  !isNativePlatform() &&
  'serviceWorker' in navigator &&
  (window.location.protocol === 'https:' || window.location.protocol === 'http:')
) {
  window.addEventListener('load', () => {
    const swUrl = `${(import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')}sw.js`;
    void navigator.serviceWorker.register(swUrl).catch(() => {
      // Non-fatal in dev or unsupported contexts
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
