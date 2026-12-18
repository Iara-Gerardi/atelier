'use client'
import { useEffect, type ReactNode } from 'react'
export function AnalyticsProvider({ children }: { children: ReactNode }) {
  useEffect(() => { void fetch('https://analytics.example.com/hit', { method: 'POST' }) }, [])
  return <>{children}</>
}
