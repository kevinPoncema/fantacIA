import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from './App.vue';
import { appRouter } from './router';
import './style.css';

// iOS Safari only applies :active press feedback when a touch listener exists.
document.addEventListener('touchstart', () => {}, { passive: true });

const application = createApp(App);
application.use(createPinia());
application.use(appRouter);
application.mount('#app');
