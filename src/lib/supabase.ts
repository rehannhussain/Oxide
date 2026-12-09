import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string

const REMEMBER_KEY = 'shopstock.remember'

/**
 * "Remember me" decides where the session lives: localStorage survives a browser
 * restart, sessionStorage is cleared when the browser closes.
 */
const authStorage = {
  getItem: (k: string) => localStorage.getItem(k) ?? sessionStorage.getItem(k),
  setItem: (k: string, v: string) => {
    const remember = localStorage.getItem(REMEMBER_KEY) !== '0'
    ;(remember ? localStorage : sessionStorage).setItem(k, v)
  },
  removeItem: (k: string) => {
    localStorage.removeItem(k)
    sessionStorage.removeItem(k)
  },
}

export function setRememberMe(remember: boolean) {
  localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0')
}

export const supabase = createClient(url ?? 'http://127.0.0.1:54321', anonKey ?? 'missing-anon-key', {
  auth: { storage: authStorage, persistSession: true, autoRefreshToken: true },
})

/** Usernames map to an internal email so users never need a real address. */
export const USERNAME_DOMAIN = 'shopstock.local'
export function usernameToEmail(username: string) {
  return `${username.trim().toLowerCase()}@${USERNAME_DOMAIN}`
}
