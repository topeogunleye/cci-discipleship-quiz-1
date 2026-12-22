import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

// Register offline-first Service Worker on http/https web origins (Capacitor native uses bundled assets)
if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  (window.location.protocol === 'https:' || window.location.protocol === 'http:')
) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // Non-fatal in dev or unsupported contexts
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
