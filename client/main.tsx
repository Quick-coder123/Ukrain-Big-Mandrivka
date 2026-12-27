import { createRoot } from 'react-dom/client';
import '@fontsource/unbounded/500.css';
import '@fontsource/unbounded/800.css';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import '@fontsource/sofia-sans-extra-condensed/700.css';
import '@fontsource/sofia-sans-extra-condensed/800.css';
import './ui/styles/tokens.css';
import './ui/styles/controls.css';
import './ui/styles/screens.css';
import './ui/styles/game.css';
import './ui/styles/cards.css';
import { App } from './app';

createRoot(document.getElementById('root')!).render(<App />);
if (import.meta.env.PROD && 'serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !('Capacitor' in window)) addEventListener('load', () => void navigator.serviceWorker.register('./sw.js').catch(() => undefined));
