import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { API_BASE } from './services/config';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    // The API address lets the worker re-register an expired alert subscription on its own.
    const api = encodeURIComponent(API_BASE || window.location.origin);
    navigator.serviceWorker.register(`/sw.js?api=${api}`).catch(() => {});
  });
}
