import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from './ui'

export function Pagination({ page, total, onChange, 'aria-label': label }: {
  page: number; total: number; onChange: (page: number) => void; 'aria-label': string
}) {
  return (
    <nav aria-label={label} className="pagination">
      <Button variant="secondary" aria-label="上一页" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft aria-hidden />
      </Button>
      <span aria-live="polite">{page} / {total}</span>
      <Button variant="secondary" aria-label="下一页" disabled={page >= total} onClick={() => onChange(page + 1)}>
        <ChevronRight aria-hidden />
      </Button>
    </nav>
  )
}
