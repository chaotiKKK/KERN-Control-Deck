import '@fontsource-variable/syne';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
import './styles-pages.css';
import { createRoot } from 'react-dom/client';
import App from './App';
import { StoreProvider } from './lib/store';

createRoot(document.getElementById('root')!).render(
  <StoreProvider>
    <App />
  </StoreProvider>,
);
