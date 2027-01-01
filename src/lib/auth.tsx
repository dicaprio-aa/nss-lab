import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'

export type Role = 'admin' | 'po' | 'apo' | 'vs' | 'volunteer'
export type Profile = { id: string; username: string | null; full_name: string; email: string | null; phone: string | null; role: Role; is_active: boolean; unit_id: string | null; department: string | null; semester: number | null; designation: string | null; must_change_password: boolean }
type Auth = { loading: boolean; session: Session | null; profile: Profile | null; error: string; reload: () => Promise<void> }
const Ctx = createContext<Auth>(null!)
export const useAuth = () => useContext(Ctx)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [loaded, setLoaded] = useState<{ id: string; profile: Profile | null; error: string }>()

  useEffect(() => {
    const { data } = supabase!.auth.onAuthStateChange((_e, s) => {
      setSession(s)
      if (!s) setLoaded(undefined)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  const uid = session?.user.id
  async function load(id: string) {
    const { data, error } = await supabase!.from('profiles').select('*').eq('id', id).single()
    setLoaded({ id, profile: data, error: error?.message ?? '' })
  }
  useEffect(() => { if (uid) void load(uid) }, [uid])

  const current = uid && loaded?.id === uid ? loaded : undefined
  return <Ctx.Provider value={{
    loading: session === undefined || (!!uid && !current),
    session: session ?? null, profile: current?.profile ?? null, error: current?.error ?? '',
    reload: async () => { if (uid) await load(uid) },
  }}>{children}</Ctx.Provider>
}
