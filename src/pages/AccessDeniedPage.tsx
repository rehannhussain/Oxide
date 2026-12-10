import { Link } from 'react-router-dom'
import { ShieldX } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function AccessDeniedPage() {
  return (
    <div className="flex flex-col items-center justify-center py-24 text-center">
      <ShieldX className="mb-4 h-14 w-14 text-danger" />
      <h1 className="text-xl font-semibold">Access Denied</h1>
      <p className="mt-1 max-w-sm text-sm text-slate-500">
        You do not have permission to open this screen. Ask your Shop Admin if you need access.
      </p>
      <Button asChild className="mt-6">
        <Link to="/">Go to home</Link>
      </Button>
    </div>
  )
}
