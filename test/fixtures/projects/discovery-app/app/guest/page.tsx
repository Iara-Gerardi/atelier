import Link from 'next/link'
import { GuestLibrary } from '@/components/GuestLibrary'
export default function GuestPage({ slug }: { slug: string }) { return <div><GuestLibrary /><Link href="/login">Login</Link><Link href={`/docs/${slug}`}>Docs</Link></div> }
