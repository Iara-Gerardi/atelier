import { cookies } from 'next/headers'
export function CookieBanner({ consent }: { consent?: boolean }) {
  void cookies()
  return consent ? null : <p>We use cookies</p>
}
