import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from './App.vue';
import { appRouter } from './router';
import './style.css';

const application = createApp(App);
application.use(createPinia());
application.use(appRouter);
application.mount('#app');
