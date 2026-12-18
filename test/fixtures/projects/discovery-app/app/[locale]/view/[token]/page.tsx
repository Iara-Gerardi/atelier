import { Suspense } from 'react'
import { PublicCanvas } from '@/components/PublicCanvas'
export default function ViewTokenPage({ params }: { params: { token: string } }) {
  return <Suspense fallback={null}><PublicCanvas token={params.token} /></Suspense>
}
