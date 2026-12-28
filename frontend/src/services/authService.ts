/**
 * Authentication Service for Modern EkoSim Frontend
 * The session itself is an HttpOnly cookie set by the API
 */

import type { User, AuthCredentials, AuthResponse } from '@/types/simulation'

export interface AuthConfig {
  baseURL: string
  apiPath: string
}

export class AuthService {
  private config: AuthConfig
  private user: User | null = null

  constructor(config?: Partial<AuthConfig>) {
    this.config = {
      baseURL: import.meta.env.BASE_URL.replace(/\/$/, ''),
      apiPath: '/api/auth',
      ...config
    }
    // Sessions used to be kept here, readable by any script.
    localStorage.removeItem('ekosim_auth_token')
    localStorage.removeItem('ekosim_auth_user')
  }

  /**
   * Register a new user
   */
  async register(credentials: AuthCredentials): Promise<AuthResponse> {
    try {
      const response = await fetch(`${this.config.baseURL}${this.config.apiPath}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials)
      })

      const data = await response.json()

      if (data.success) {
        this.user = data.data.user
        return { success: true, user: data.data.user }
      } else {
        return { success: false, error: data.error }
      }
    } catch (error) {
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Network error' 
      }
    }
  }

  /**
   * Login user
   */
  async login(email: string, password: string): Promise<AuthResponse> {
    try {
      const response = await fetch(`${this.config.baseURL}${this.config.apiPath}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      })

      const data = await response.json()

      if (data.success) {
        this.user = data.data.user
        return { success: true, user: data.data.user }
      } else {
        return { success: false, error: data.error }
      }
    } catch (error) {
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Network error' 
      }
    }
  }

  /** Whether to offer Google. Any failure counts as no. */
  async isGoogleAvailable(): Promise<boolean> {
    try {
      const response = await fetch(`${this.config.baseURL}${this.config.apiPath}/shared-login`)
      return response.ok && (await response.json()).data?.enabled === true
    } catch {
      return false
    }
  }

  /** Leaves the page for Google. The API brings the user back to `redirect`, signed in. */
  startGoogleLogin(redirect: string): void {
    const query = new URLSearchParams({ redirect })
    window.location.assign(`${this.config.baseURL}${this.config.apiPath}/google?${query}`)
  }

  /** Connects the Google login that just returned to the existing account with this password. */
  async linkGoogle(password: string): Promise<{ redirect?: string; error?: string }> {
    try {
      const response = await fetch(`${this.config.baseURL}${this.config.apiPath}/google/link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
      })
      const data = await response.json()
      return data.success ? { redirect: data.data.redirect } : { error: data.error }
    } catch {
      return { error: 'Could not connect. Please try again.' }
    }
  }

  /**
   * Logout user. Throws if the API could not end the session.
   */
  async logout(): Promise<void> {
    const response = await fetch(`${this.config.baseURL}${this.config.apiPath}/logout`, { method: 'POST' })
    if (!response.ok) throw new Error('Could not sign out. Please try again.')
    this.user = null
  }

  /**
   * Get current user
   */
  getCurrentUser(): User | null {
    return this.user
  }

  /** The session is a cookie that scripts cannot read, so only the API knows whether it is valid. */
  async restoreSession(): Promise<User | null> {
    try {
      const response = await fetch(`${this.config.baseURL}${this.config.apiPath}/profile`)
      this.user = response.ok ? (await response.json()).data?.user ?? null : null
    } catch {
      this.user = null
    }
    return this.user
  }
}

// Singleton instance
export const authService = new AuthService()
