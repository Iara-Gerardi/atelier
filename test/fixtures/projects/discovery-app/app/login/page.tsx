'use client'
import { useRouter } from 'next/navigation'
export default function LoginPage() { const router = useRouter(); return <form onSubmit={() => router.push('/canvas')}><input name="email" /></form> }
