'use client'
import { createContext, useContext, useState, type ReactNode } from 'react'
type Auth = { user: { name: string } | null; loading: boolean }
const AuthContext = createContext<Auth>({ user: null, loading: true })
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state] = useState<Auth>({ user: null, loading: true })
  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>
}
export const useAuth = () => useContext(AuthContext)
