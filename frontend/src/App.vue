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
  <RouterView v-if="shouldHideShell" v-slot="{ Component }">
    <Transition name="page-fade" mode="out-in">
      <component :is="Component" />
    </Transition>
  </RouterView>
  <AppShell v-else>
    <RouterView v-slot="{ Component, route: currentRoute }">
      <Transition name="page-fade" mode="out-in">
        <component :is="Component" :key="currentRoute.path" />
      </Transition>
    </RouterView>
  </AppShell>
</template>
