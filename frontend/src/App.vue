<script setup lang="ts">
const stackLabels: readonly string[] = [
  'Vue 3 + TypeScript',
  'Vite + Pinia',
  'NestJS + TypeORM',
  'PostgreSQL 16',
  'Nginx (SSE)',
];
</script>

<template>
  <main class="app-shell">
    <section class="status-card">
      <h1>fantacIA</h1>
      <p>
        Entorno base configurado para chat y juego de rol con personajes de fantasía
        bajo el modelo BYOK.
      </p>
      <ul class="badge-list" aria-label="Tecnologías del entorno">
        <li v-for="stackLabel in stackLabels" :key="stackLabel" class="badge-item">
          {{ stackLabel }}
        </li>
      </ul>
    </section>
  </main>
</template>
