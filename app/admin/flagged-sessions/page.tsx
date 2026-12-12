import { Suspense } from "react"
import AdminLoadingFallback from "@/components/admin/AdminLoadingFallback"
import FlaggedSessionsClient from "@/components/admin/FlaggedSessionsClient"
import { getFlaggedSessionsPageData } from "@/lib/admin/flagged-sessions-actions"

export const revalidate = 0

type Params = Promise<{ view?: string }>

async function FlaggedSessionsContent({ searchParams }: { searchParams: Params }) {
  const [params, data] = await Promise.all([searchParams, getFlaggedSessionsPageData()])
  return <FlaggedSessionsClient {...data} initialView={params.view === "cleared" ? "cleared" : "flagged"} />
}

export default function AdminFlaggedSessionsPage({ searchParams }: { searchParams: Params }) {
  return (
    <Suspense fallback={<AdminLoadingFallback />}>
      <FlaggedSessionsContent searchParams={searchParams} />
    </Suspense>
  )
}
