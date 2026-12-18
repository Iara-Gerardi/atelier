import { setRequestLocale } from 'next-intl/server'
import Link from 'next/link'
export default async function CanvasIdPage({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; setRequestLocale('en'); return <div>{id}<Link href="/login">Login</Link></div> }
