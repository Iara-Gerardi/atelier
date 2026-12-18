import Link from 'next/link'
import { GuestLibrary } from '@/components/GuestLibrary'
export default function GuestPage() { return <div><GuestLibrary /><Link href="/login">Login</Link></div> }
