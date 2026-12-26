<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiClientError } from '@/api/http-client';
import { useAuthStore } from '@/stores/auth.store';
import { useToastStore } from '@/stores/toast.store';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const toastStore = useToastStore();

const activeTab = ref<'login' | 'register'>('login');
const username = ref('');
const email = ref('');
const password = ref('');
const formError = ref('');

async function handleSubmit(): Promise<void> {
  formError.value = '';
  try {
    if (activeTab.value === 'login') {
      await authStore.login({
        email: email.value.trim(),
        password: password.value,
      });
      toastStore.success('Bienvenido de nuevo.');
    } else {
      await authStore.register({
        username: username.value.trim(),
        email: email.value.trim(),
        password: password.value,
      });
      toastStore.success('Cuenta creada correctamente.');
    }

    const redirectPath = typeof route.query.redirect === 'string' ? route.query.redirect : '/chats';
    await router.push(redirectPath);
  } catch (error) {
    formError.value =
      error instanceof ApiClientError
        ? error.message
        : 'No fue posible autenticar tu cuenta. Intenta de nuevo.';
  }
}
</script>

<template>
  <div class="min-h-screen bg-background text-on-background flex">
    <!-- Left Atmospheric Panel (Desktop only) -->
    <aside class="hidden lg:flex lg:w-1/2 relative overflow-hidden border-r border-outline-variant bg-surface-container-lowest p-12 flex-col justify-between">
      <div class="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_25%_20%,rgba(232,54,86,0.18),transparent_45%),radial-gradient(circle_at_80%_80%,rgba(229,154,56,0.14),transparent_48%)]" />

      <div class="relative z-10 flex items-center gap-3">
        <div class="w-11 h-11 rounded-md bg-gradient-to-br from-primary to-primary-container flex items-center justify-center shadow-lg shadow-primary-container/25">
          <span class="material-symbols-outlined is-filled text-white text-[24px]">auto_stories</span>
        </div>
        <div>
          <p class="font-headline font-bold text-headline-md text-on-surface">fantacIA</p>
          <p class="text-body-sm text-on-surface-variant">Crónica Arcana · Plataforma BYOK</p>
        </div>
      </div>

      <div class="relative z-10 max-w-lg">
        <h1 class="font-headline text-display-lg text-on-surface leading-tight">
          Tus mundos, tus personajes y tu propia clave de IA.
        </h1>
        <p class="mt-5 text-body-lg text-on-surface-variant leading-relaxed">
          Alterna entre <span class="text-primary font-medium">chat narrativo</span> y
          <span class="text-secondary font-medium">juego de rol con Maestro de Juego</span>,
          ficha viva, tiradas de dado reales en servidor y almacenamiento cifrado AES-256-GCM.
        </p>

        <div class="mt-8 grid grid-cols-3 gap-3">
          <div class="rounded-md border border-outline-variant bg-surface-container/70 p-3.5">
            <span class="material-symbols-outlined text-primary text-[20px]">lock</span>
            <p class="mt-2 text-title-sm text-on-surface">BYOK Seguro</p>
            <p class="mt-0.5 text-[11px] text-on-surface-variant">Claves cifradas en reposo</p>
          </div>
          <div class="rounded-md border border-outline-variant bg-surface-container/70 p-3.5">
            <span class="material-symbols-outlined text-secondary text-[20px]">casino</span>
            <p class="mt-2 text-title-sm text-on-surface">Rol Game (GM)</p>
            <p class="mt-0.5 text-[11px] text-on-surface-variant">Ficha viva y dados reales</p>
          </div>
          <div class="rounded-md border border-outline-variant bg-surface-container/70 p-3.5">
            <span class="material-symbols-outlined text-tertiary text-[20px]">dns</span>
            <p class="mt-2 text-title-sm text-on-surface">Local o Remoto</p>
            <p class="mt-0.5 text-[11px] text-on-surface-variant">OpenRouter y Ollama</p>
          </div>
        </div>
      </div>

      <p class="relative z-10 text-body-sm text-on-surface-variant">
        Sin Redis · Respaldos JSON portables · Streaming SSE en tiempo real
      </p>
    </aside>

    <!-- Right Form Panel -->
    <main class="flex-1 flex flex-col justify-center items-center p-6 sm:p-10 relative">
      <div class="w-full max-w-md">
        <!-- Mobile Brand -->
        <div class="lg:hidden flex items-center gap-3 mb-8">
          <div class="w-10 h-10 rounded-md bg-gradient-to-br from-primary to-primary-container flex items-center justify-center shadow-lg shadow-primary-container/25">
            <span class="material-symbols-outlined is-filled text-white text-[22px]">auto_stories</span>
          </div>
          <div>
            <p class="font-headline font-bold text-headline-md text-on-surface">fantacIA</p>
            <p class="text-[12px] text-on-surface-variant">Crónica Arcana</p>
          </div>
        </div>

        <div class="rounded-lg border border-outline-variant bg-surface-container p-6 sm:p-8 shadow-2xl">
          <div class="grid grid-cols-2 p-1 rounded-md bg-surface-container-lowest border border-outline-variant mb-6">
            <button
              type="button"
              class="py-2 rounded-sm text-label-lg transition-colors"
              :class="
                activeTab === 'login'
                  ? 'bg-surface-container-high text-on-surface shadow-sm'
                  : 'text-on-surface-variant hover:text-on-surface'
              "
              @click="activeTab = 'login'; formError = ''"
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              class="py-2 rounded-sm text-label-lg transition-colors"
              :class="
                activeTab === 'register'
                  ? 'bg-surface-container-high text-on-surface shadow-sm'
                  : 'text-on-surface-variant hover:text-on-surface'
              "
              @click="activeTab = 'register'; formError = ''"
            >
              Crear cuenta
            </button>
          </div>

          <h2 class="font-headline text-headline-lg text-on-surface">
            {{ activeTab === 'login' ? 'Regresa a tu historia' : 'Empieza tu crónica' }}
          </h2>
          <p class="mt-1 text-body-sm text-on-surface-variant">
            {{
              activeTab === 'login'
                ? 'Ingresa tus credenciales para acceder a tus partidas y personajes.'
                : 'Tu cuenta protege tus conversaciones y tus API keys cifradas.'
            }}
          </p>

          <form class="mt-6 flex flex-col gap-4" @submit.prevent="handleSubmit">
            <div v-if="activeTab === 'register'">
              <label for="auth-username" class="block text-label-md text-on-surface-variant mb-1.5">
                Nombre de usuario
              </label>
              <input
                id="auth-username"
                v-model="username"
                type="text"
                required
                minlength="3"
                maxlength="50"
                autocomplete="username"
                placeholder="ej. kevin_gm"
                class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-body-md text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
              />
            </div>

            <div>
              <label for="auth-email" class="block text-label-md text-on-surface-variant mb-1.5">
                Correo electrónico
              </label>
              <input
                id="auth-email"
                v-model="email"
                type="email"
                required
                autocomplete="email"
                placeholder="tu@correo.com"
                class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-body-md text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
              />
            </div>

            <div>
              <label for="auth-password" class="block text-label-md text-on-surface-variant mb-1.5">
                Contraseña
              </label>
              <input
                id="auth-password"
                v-model="password"
                type="password"
                required
                :minlength="activeTab === 'register' ? 8 : 1"
                :autocomplete="activeTab === 'login' ? 'current-password' : 'new-password'"
                placeholder="••••••••"
                class="w-full rounded-sm border border-outline-variant bg-surface-container-lowest px-3.5 py-2.5 text-body-md text-on-surface placeholder:text-outline focus:outline-none focus:border-primary"
              />
            </div>

            <div
              v-if="formError"
              class="rounded-sm border border-error/40 bg-error-container/40 px-3.5 py-2.5 text-body-sm text-on-error-container flex items-center gap-2"
            >
              <span class="material-symbols-outlined text-[18px] text-error shrink-0">error</span>
              <span>{{ formError }}</span>
            </div>

            <button
              type="submit"
              class="mt-2 w-full py-2.5 rounded-sm bg-primary-container hover:bg-primary text-white text-label-lg font-semibold transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2 min-h-[44px]"
              :disabled="authStore.isLoading"
            >
              <span
                v-if="authStore.isLoading"
                class="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"
              />
              {{ activeTab === 'login' ? 'Entrar' : 'Registrarme' }}
            </button>
          </form>
        </div>
      </div>
    </main>
  </div>
</template>
