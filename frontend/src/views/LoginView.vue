<template>
  <div class="login-page">
    <a class="login-back" href="https://bennyjohansson.dev">← All apps</a>
    <div class="login-card">
      <svg class="login-icon" viewBox="0 0 32 32" aria-hidden="true">
        <circle cx="16" cy="16" r="3" /><circle cx="6" cy="8" r="2" /><circle cx="26" cy="8" r="2" />
        <circle cx="6" cy="25" r="2" /><circle cx="26" cy="25" r="2" />
        <path d="m7.6 9.3 6 4.7M24.4 9.3l-6 4.7M7.5 23.6l6.2-5.5M24.5 23.6l-6.2-5.5" />
      </svg>
      <h1>{{ title }}</h1>
      <p class="login-lead">A simulated economy you can watch and adjust.</p>

      <p v-if="error" class="login-message" role="alert">{{ error }}</p>

      <!-- The Google email already has an EkoSim account: confirm its password once -->
      <form v-if="linkToken" class="login-form" @submit.prevent="connectAccount">
        <p class="login-lead">
          An EkoSim account already uses this email. Enter its password once to connect it to Google.
        </p>
        <label>
          EkoSim password
          <input v-model="password" type="password" autocomplete="current-password" required />
        </label>
        <button class="login-button" type="submit" :disabled="isLoading">
          {{ isLoading ? 'Please wait…' : 'Connect and sign in' }}
        </button>
        <button class="login-link" type="button" :disabled="isLoading" @click="cancelConnect">Cancel</button>
      </form>

      <template v-else>
        <template v-if="google">
          <button class="login-button login-google" type="button" :disabled="isLoading" @click="continueWithGoogle">
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
              <path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" />
              <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.26c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" />
              <path fill="#FBBC05" d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" />
              <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" />
            </svg>
            Continue with Google
          </button>
          <div class="login-or">or use email</div>
        </template>

        <form class="login-form" @submit.prevent="isRegistering ? handleRegister() : handleLogin()">
          <label v-if="isRegistering">
            Username
            <input v-model="username" type="text" autocomplete="username" required />
          </label>
          <label>
            Email
            <input v-model="email" type="email" autocomplete="email" required />
          </label>
          <label>
            Password
            <input
              v-model="password"
              type="password"
              :autocomplete="isRegistering ? 'new-password' : 'current-password'"
              :minlength="isRegistering ? 6 : undefined"
              required
            />
          </label>
          <button class="login-button" type="submit" :disabled="isLoading">
            {{ isLoading ? 'Please wait…' : isRegistering ? 'Create account' : 'Sign in' }}
          </button>
        </form>
        <button class="login-link" type="button" :disabled="isLoading" @click="toggleMode">
          {{ isRegistering ? 'I already have an account' : 'Create account' }}
        </button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSimulationStore } from '@/stores/simulation'
import { authService } from '@/services/authService'
import { finishGoogleLogin, isGoogleAvailable, startGoogleLogin, takeRedirect } from '@/services/sharedLogin'

const router = useRouter()
const route = useRoute()
const store = useSimulationStore()

const isRegistering = ref(false)
const email = ref('')
const password = ref('')
const username = ref('')
const isLoading = ref(false)
const error = ref('')
const google = ref(false)
const linkToken = ref('')

const title = computed(() => {
  if (linkToken.value) return 'Connect your EkoSim account'
  return isRegistering.value ? 'Create your EkoSim account' : 'Sign in to EkoSim'
})

/** Runs a sign-in step with shared loading and error handling. */
async function attempt(step: () => Promise<void>) {
  isLoading.value = true
  error.value = ''
  try {
    await step()
  } catch (err) {
    error.value = err instanceof Error && err.message ? err.message : 'Sign-in failed. Please try again.'
  } finally {
    // Also after leaving for Google: the browser may restore this page if the user goes back.
    isLoading.value = false
  }
}

async function openApp(target: string) {
  await store.initializeAuth()
  if (!store.isAuthenticated) throw new Error('Your session could not be verified. Please sign in again.')
  await router.push(target)
}

function requestedPage() {
  return typeof route.query.redirect === 'string' ? route.query.redirect : '/'
}

function toggleMode() {
  isRegistering.value = !isRegistering.value
  error.value = ''
  password.value = ''
}

const handleLogin = () =>
  attempt(async () => {
    await store.login(email.value, password.value)
    await openApp(requestedPage())
  })

const handleRegister = () =>
  attempt(async () => {
    const result = await authService.register({
      username: username.value,
      email: email.value,
      password: password.value,
      level: 'beginner'
    })
    if (!result.success) throw new Error(result.error || 'Registration failed')
    await openApp(requestedPage())
  })

const continueWithGoogle = () => attempt(() => startGoogleLogin(requestedPage()))

async function signInWithToken(token: string, accountPassword?: string) {
  const result = await authService.sharedLogin(token, accountPassword)
  if (result.success) {
    linkToken.value = ''
    await openApp(takeRedirect())
  } else if (result.code === 'LINK_REQUIRED') {
    linkToken.value = token
    password.value = ''
  } else {
    throw new Error(result.error)
  }
}

const connectAccount = () => attempt(() => signInWithToken(linkToken.value, password.value))

function cancelConnect() {
  linkToken.value = ''
  password.value = ''
  error.value = ''
}

onMounted(async () => {
  void isGoogleAvailable().then((available) => (google.value = available))

  // Returning from Google: ?code=… on success, ?error=… (or #error=…) otherwise.
  const { code } = route.query
  const failed = 'error' in route.query || new URLSearchParams(route.hash.slice(1)).has('error')
  if (!code && !failed) return
  await router.replace({ name: 'Login' })
  if (typeof code === 'string') {
    await attempt(async () => signInWithToken(await finishGoogleLogin(code)))
  } else {
    error.value = 'Sign-in was not completed. Please try again.'
  }
})
</script>

<style scoped>
/* Shared login look, also used by the owner's other apps. Always dark, like bennyjohansson.dev. */
.login-page {
  --login-accent: #c9b06b;
  --login-line: #292d2a;
  --login-muted: #a0a69f;
  color-scheme: dark;
  box-sizing: border-box;
  min-height: 100vh;
  padding: 1.5rem;
  background: #101211;
  color: #eceeea;
  font-family:
    Inter,
    ui-sans-serif,
    system-ui,
    -apple-system,
    'Segoe UI',
    sans-serif;
  line-height: 1.5;
}
.login-page *,
.login-page *::before,
.login-page *::after {
  box-sizing: border-box;
}
.login-page a,
.login-link {
  justify-self: start;
  color: var(--login-accent);
}
.login-page .login-back {
  color: var(--login-muted);
  font-size: 0.88rem;
  text-decoration: none;
}
.login-page .login-back:hover {
  color: inherit;
}
.login-card {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  width: 100%;
  max-width: 22rem;
  margin: clamp(2rem, 9vh, 6rem) auto 2rem;
}
.login-icon {
  width: 36px;
  height: 36px;
  fill: none;
  stroke: var(--login-accent);
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.login-card h1 {
  margin: 0;
  color: inherit;
  font-size: 1.5rem;
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.2;
}
.login-lead {
  margin: -0.5rem 0 0.5rem;
  color: var(--login-muted);
}
.login-form {
  display: grid;
  gap: 1rem;
}
.login-form label {
  display: grid;
  gap: 0.35rem;
  font-size: 0.92rem;
}
.login-form input {
  width: 100%;
  min-height: 44px;
  padding: 0 0.8rem;
  border: 1px solid #6a716b;
  border-radius: 10px;
  background: #171a18;
  color: inherit;
  font: inherit;
  font-size: 1rem;
}
.login-button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.65rem;
  width: 100%;
  min-height: 44px;
  padding: 0 1rem;
  border: 1px solid transparent;
  border-radius: 10px;
  background: var(--login-accent);
  color: #101211;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.login-button:hover:not(:disabled) {
  filter: brightness(1.08);
}
.login-google {
  border-color: #8e918f;
  background: #131314;
  color: #e3e3e3;
  font-weight: 500;
}
.login-google:hover:not(:disabled) {
  background: #232527;
  filter: none;
}
.login-page button:disabled {
  opacity: 0.6;
  cursor: default;
}
.login-page :is(a, button, input):focus-visible {
  outline: 2px solid var(--login-accent);
  outline-offset: 2px;
}
.login-or {
  display: flex;
  align-items: center;
  gap: 0.8rem;
  color: var(--login-muted);
  font-size: 0.85rem;
}
.login-or::before,
.login-or::after {
  flex: 1;
  height: 1px;
  background: var(--login-line);
  content: '';
}
.login-link {
  justify-self: start;
  align-self: flex-start;
  padding: 0.25rem 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: 0.9rem;
  cursor: pointer;
}
.login-link:hover {
  text-decoration: underline;
}
.login-message {
  margin: 0;
  padding: 0.7rem 0.9rem;
  border: 1px solid #3f6349;
  border-radius: 10px;
  background: #16211a;
  color: #b9dfc4;
  font-size: 0.92rem;
}
.login-message[role='alert'] {
  border-color: #7a4038;
  background: #2a1916;
  color: #f1b8ad;
}
</style>
