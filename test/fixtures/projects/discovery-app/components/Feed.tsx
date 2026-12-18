'use client'
import { useAuth } from '@/context/AuthContext'
export function Feed() {
  const { user, loading } = useAuth()
  if (loading) return <span>…</span>
  if (!user) return <p>Sign in</p>
  return <ul><li>{user.name}</li></ul>
}
