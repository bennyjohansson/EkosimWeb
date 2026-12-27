/**
 * "Continue with Google" through the shared Supabase login (OAuth with PKCE).
 * EkoSim keeps its own session: the Supabase token is only used once, to get an EkoSim token.
 */

interface SharedLoginSettings {
  url: string
  publishableKey: string
}

const VERIFIER_KEY = 'ekosim_login_verifier'
const REDIRECT_KEY = 'ekosim_login_redirect'

async function getSettings(): Promise<SharedLoginSettings | null> {
  const response = await fetch(`${import.meta.env.BASE_URL}api/auth/shared-login`)
  if (!response.ok) return null
  const { data } = await response.json()
  return data?.enabled ? { url: data.url, publishableKey: data.publishableKey } : null
}

/** Whether to offer Google. Any failure counts as no. */
export async function isGoogleAvailable(): Promise<boolean> {
  try {
    const settings = await getSettings()
    if (!settings) return false
    const response = await fetch(`${settings.url}/auth/v1/settings`, {
      headers: { apikey: settings.publishableKey }
    })
    return response.ok && (await response.json()).external?.google === true
  } catch {
    return false
  }
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Leaves the page for Google. `redirect` is the EkoSim page to open afterwards. */
export async function startGoogleLogin(redirect: string): Promise<void> {
  const settings = await getSettings()
  if (!settings) throw new Error('Google sign-in is not available right now.')
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)))
  const challenge = base64Url(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  )
  sessionStorage.setItem(VERIFIER_KEY, verifier)
  sessionStorage.setItem(REDIRECT_KEY, redirect)
  const target = new URL(`${settings.url}/auth/v1/authorize`)
  target.search = new URLSearchParams({
    provider: 'google',
    redirect_to: `${window.location.origin}${import.meta.env.BASE_URL}login`,
    code_challenge: challenge,
    code_challenge_method: 's256'
  }).toString()
  window.location.assign(target)
}

/** The page the user wanted before leaving for Google. */
export function takeRedirect(): string {
  const redirect = sessionStorage.getItem(REDIRECT_KEY) || '/'
  sessionStorage.removeItem(REDIRECT_KEY)
  return redirect
}

/** Exchanges the code from the return address for a Supabase access token. */
export async function finishGoogleLogin(code: string): Promise<string> {
  const verifier = sessionStorage.getItem(VERIFIER_KEY)
  sessionStorage.removeItem(VERIFIER_KEY)
  const settings = verifier ? await getSettings() : null
  if (!verifier || !settings) throw new Error('Sign-in was not completed. Please try again.')
  const response = await fetch(`${settings.url}/auth/v1/token?grant_type=pkce`, {
    method: 'POST',
    headers: { apikey: settings.publishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ auth_code: code, code_verifier: verifier })
  })
  const token = response.ok ? (await response.json()).access_token : null
  if (!token) throw new Error('Sign-in was not completed. Please try again.')
  return token
}
