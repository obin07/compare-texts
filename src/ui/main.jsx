import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import { loadPrefs, isPanel } from '../platform/index.js';

if (isPanel) document.documentElement.classList.add('in-panel');

// Settings are read before the first render so the UI never flashes the defaults.
loadPrefs().then(() => {
  ReactDOM.createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
});
