import React from 'react';
import ReactDOM from 'react-dom/client';
import { applyTheme, readStoredTheme } from '@renderer/stores/useThemeStore';
import App from './App';

applyTheme(readStoredTheme());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
