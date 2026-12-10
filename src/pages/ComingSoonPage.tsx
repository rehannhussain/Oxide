import { Construction } from 'lucide-react'
import { PageHeader } from '@/components/layout/AppShell'
import { Card, CardContent } from '@/components/ui/card'

export function ComingSoonPage({ title, phase }: { title: string; phase: number }) {
  return (
    <div>
      <PageHeader title={title} />
      <Card>
        <CardContent className="flex items-center gap-3 p-6 text-slate-500">
          <Construction className="h-5 w-5 text-warn" />
          This screen is built in Phase {phase}.
        </CardContent>
      </Card>
    </div>
  )
}
