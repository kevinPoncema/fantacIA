<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import AppShell from '@/components/AppShell.vue';
import ToastHost from '@/components/ToastHost.vue';

const route = useRoute();
const shouldHideShell = computed(() => Boolean(route.meta.hideShell));
</script>

<template>
  <ToastHost />
  <RouterView v-if="shouldHideShell" />
  <AppShell v-else>
    <RouterView />
  </AppShell>
</template>
