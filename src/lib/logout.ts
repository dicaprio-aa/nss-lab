import { supabase } from './supabase'

export type LogoutResult = { status: 'cancelled' | 'signed-out' } | { status: 'error'; message: string }

export async function confirmLocalSignOut(): Promise<LogoutResult> {
  if (!window.confirm('Log out of NSS LAB on this device?')) return { status: 'cancelled' }
  const { error } = await supabase!.auth.signOut({ scope: 'local' })
  if (error) return { status: 'error', message: error.message }
  return { status: 'signed-out' }
}
