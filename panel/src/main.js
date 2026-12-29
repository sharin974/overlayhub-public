import { createApp } from 'vue';
import App from './App.vue';
// Polices embarquées (aucune dépendance Internet) : graisses utilisées, sous-ensembles latins
import '@fontsource/fira-sans/latin-400.css';
import '@fontsource/fira-sans/latin-ext-400.css';
import '@fontsource/fira-sans/latin-500.css';
import '@fontsource/fira-sans/latin-ext-500.css';
import '@fontsource/fira-sans/latin-600.css';
import '@fontsource/fira-sans/latin-ext-600.css';
import '@fontsource/fira-sans/latin-700.css';
import '@fontsource/fira-sans/latin-ext-700.css';
import '@fontsource/fira-code/latin-400.css';
import '@fontsource/fira-code/latin-ext-400.css';
import '@fontsource/fira-code/latin-600.css';
import '@fontsource/fira-code/latin-ext-600.css';
import './styles/tokens.css';
import './style.css';

createApp(App).mount('#app');
