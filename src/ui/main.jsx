import React from 'react';
import ReactDOM from 'react-dom/client';
// Fonts are bundled, so the page makes no outside requests and works offline.
import '@fontsource/syne/400.css';
import '@fontsource/syne/500.css';
import '@fontsource/syne/600.css';
import '@fontsource/syne/700.css';
import '@fontsource/syne/800.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import './index.css';
import App from './App.jsx';
import { loadPrefs, isPanel } from '../platform/index.js';

if (isPanel) document.documentElement.classList.add('in-panel');

// Settings are read before the first render so the UI never flashes the defaults.
loadPrefs().then(() => {
  ReactDOM.createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
});
