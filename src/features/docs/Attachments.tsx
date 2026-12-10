import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Paperclip, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import { Button } from '@/components/ui/button'

const TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp']

/** Files kept under <shop>/<folder>/<docId>/ in the private bucket. */
export function Attachments({ folder, docId, canAdd, canRemove }: { folder: string; docId: string; canAdd: boolean; canRemove: boolean }) {
  const { shop } = useAuth()
  const qc = useQueryClient()
  const prefix = `${shop!.id}/${folder}/${docId}`
  const key = ['attachments', prefix]
  const { data: files = [] } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data } = await supabase.storage.from('shop-files').list(prefix, { sortBy: { column: 'created_at', order: 'asc' } })
      return (data ?? []).filter((f) => f.id)
    },
  })

  const upload = async (file: File | undefined) => {
    if (!file) return
    if (!TYPES.includes(file.type)) return void toast.error('Attach a PDF or an image (PNG, JPG, WebP)')
    if (file.size > 5 * 1024 * 1024) return void toast.error('Files must be 5 MB or smaller')
    const safe = file.name.replace(/[^\w.-]+/g, '_').slice(-80)
    const { error } = await supabase.storage.from('shop-files').upload(`${prefix}/${Date.now()}-${safe}`, file, { contentType: file.type })
    if (error) return void toast.error(error.message)
    toast.success('Attached')
    qc.invalidateQueries({ queryKey: key })
  }
  const open = async (name: string) => {
    const { data } = await supabase.storage.from('shop-files').createSignedUrl(`${prefix}/${name}`, 300)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener')
  }
  const remove = async (name: string) => {
    const { error } = await supabase.storage.from('shop-files').remove([`${prefix}/${name}`])
    if (error) return void toast.error(error.message)
    qc.invalidateQueries({ queryKey: key })
  }

  return (
    <div className="no-print space-y-2">
      {files.length === 0 && <p className="text-sm text-slate-400">No attachments</p>}
      <ul className="space-y-1">
        {files.map((f) => (
          <li key={f.name} className="flex items-center gap-2 text-sm">
            <Paperclip className="h-4 w-4 shrink-0 text-slate-400" />
            <button type="button" className="truncate text-accent hover:underline" onClick={() => open(f.name)}>{f.name.replace(/^\d+-/, '')}</button>
            {canRemove && (
              <Button type="button" size="sm" variant="ghost" aria-label="Remove attachment" onClick={() => remove(f.name)}>
                <Trash2 className="h-4 w-4 text-danger" />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {canAdd && (
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-50">
          <Paperclip className="h-4 w-4" /> Attach file
          <input type="file" className="hidden" accept=".pdf,image/png,image/jpeg,image/webp" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} />
        </label>
      )}
    </div>
  )
}
