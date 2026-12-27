/**
 * Authentication Service for Modern EkoSim Frontend
 * Integrates with JWT-based backend authentication system
 */

import type { User, AuthCredentials, AuthResponse } from '@/types/simulation'

export interface AuthConfig {
  baseURL: string
  apiPath: string
  tokenKey: string
  userKey: string
}

export class AuthService {
  private config: AuthConfig
  private token: string | null = null
  private user: User | null = null

  constructor(config?: Partial<AuthConfig>) {
    this.config = {
      baseURL: import.meta.env.BASE_URL.replace(/\/$/, ''),
      apiPath: '/api/auth',
      tokenKey: 'ekosim_auth_token',
      userKey: 'ekosim_auth_user',
      ...config
    }
    
    this.loadFromStorage()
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
        this.setAuthData(data.data.token, data.data.user)
        return { success: true, user: data.data.user, token: data.data.token }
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
        this.setAuthData(data.data.token, data.data.user)
        return { success: true, user: data.data.user, token: data.data.token }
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
   * Sign in with a token from the shared login. `password` connects an existing EkoSim account.
   */
  async sharedLogin(accessToken: string, password?: string): Promise<AuthResponse> {
    try {
      const response = await fetch(`${this.config.baseURL}${this.config.apiPath}/shared-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken, password })
      })
      const data = await response.json()
      if (!data.success) return { success: false, error: data.error, code: data.code }
      this.setAuthData(data.data.token, data.data.user)
      return { success: true, user: data.data.user, token: data.data.token }
    } catch {
      return { success: false, error: 'Could not connect. Please try again.' }
    }
  }

  /**
   * Logout user
   */
  logout(): void {
    this.clearAuthData()
  }

  /**
   * Get current user
   */
  getCurrentUser(): User | null {
    return this.user
  }

  /**
   * Check if authenticated
   */
  isAuthenticated(): boolean {
    return !!(this.token && this.user)
  }

  async restoreSession(): Promise<User | null> {
    if (!this.token || !this.user) { this.clearAuthData(); return null }
    try {
      const response = await fetch(`${this.config.baseURL}${this.config.apiPath}/profile`, {
        headers: this.getAuthHeaders()
      })
      if (!response.ok) { this.clearAuthData(); return null }
      const result = await response.json()
      if (!result.success || !result.data?.user) { this.clearAuthData(); return null }
      this.user = result.data.user
      localStorage.setItem(this.config.userKey, JSON.stringify(this.user))
      return this.user
    } catch {
      return null // retain credentials during transient network failure, but do not authenticate this load
    }
  }

  /**
   * Get auth token
   */
  getToken(): string | null {
    return this.token
  }

  /**
   * Get auth headers for API requests
   */
  getAuthHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    }

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`
    }

    return headers
  }

  /**
   * Private methods
   */
  private setAuthData(token: string, user: User): void {
    this.token = token
    this.user = user
    localStorage.setItem(this.config.tokenKey, token)
    localStorage.setItem(this.config.userKey, JSON.stringify(user))
  }

  private clearAuthData(): void {
    this.token = null
    this.user = null
    localStorage.removeItem(this.config.tokenKey)
    localStorage.removeItem(this.config.userKey)
  }

  private loadFromStorage(): void {
    this.token = localStorage.getItem(this.config.tokenKey)
    const storedUser = localStorage.getItem(this.config.userKey)
    
    if (storedUser) {
      try {
        this.user = JSON.parse(storedUser)
      } catch {
        this.clearAuthData()
      }
    }
  }
}

// Singleton instance
export const authService = new AuthService()
