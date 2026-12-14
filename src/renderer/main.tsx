import React from 'react';
import ReactDOM from 'react-dom/client';

// SIL OFL 1.1 Thai Fonts for crisp UI, animated watermarks, and subtitle rendering
import '@fontsource/ibm-plex-sans-thai/400.css';
import '@fontsource/ibm-plex-sans-thai/600.css';
import '@fontsource/ibm-plex-sans-thai/700.css';
import '@fontsource/kanit/600.css';
import '@fontsource/kanit/700.css';
import '@fontsource/prompt/600.css';
import '@fontsource/sarabun/600.css';
import '@fontsource/mitr/600.css';
import '@fontsource/chakra-petch/600.css';
import '@fontsource/bai-jamjuree/600.css';
import '@fontsource/mali/600.css';
import '@fontsource/itim/400.css';
import '@fontsource/sriracha/400.css';

import './index.css';
import { App } from './App';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
