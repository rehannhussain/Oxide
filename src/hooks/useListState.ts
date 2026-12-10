import { useEffect, useState } from 'react'

/** Search (debounced), sort and page state shared by every list screen. */
export function useListState(defaultSort: string, pageSize = 25) {
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [page, setPage] = useState(0)
  const [sort, setSort] = useState({ field: defaultSort, asc: true })

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(search.trim())
      setPage(0)
    }, 300)
    return () => clearTimeout(t)
  }, [search])

  const toggleSort = (field: string) => setSort((s) => ({ field, asc: s.field === field ? !s.asc : true }))
  const range: [number, number] = [page * pageSize, page * pageSize + pageSize - 1]

  return { search, setSearch, debounced, page, setPage, sort, toggleSort, pageSize, range }
}
