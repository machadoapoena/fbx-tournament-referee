import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { markAppBooted, recoverFromStaleCache } from './lib/pwaRecovery';

markAppBooted();

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  void recoverFromStaleCache('vite-preload-error');
});

const rootElement = document.getElementById('root');
if (rootElement) {
  createRoot(rootElement).render(<App />);
}
