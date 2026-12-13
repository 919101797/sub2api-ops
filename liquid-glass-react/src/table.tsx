import { useMemo, useState, type ReactNode, type Key } from 'react'
import { GlassSurface, type GlassProps } from './surface.js'
import { GlassButton } from './controls.js'

export function GlassPagination({
  page,
  total,
  onChange,
  material,
  'aria-label': label = '分页',
}: GlassProps & { page: number; total: number; onChange: (page: number) => void; 'aria-label'?: string }) {
  const count = Math.max(1, Math.trunc(total) || 1),
    current = Math.min(count, Math.max(1, Math.trunc(page) || 1))
  return (
    <nav aria-label={label} className="lg-pagination">
      <GlassButton
        material={material}
        aria-label="上一页"
        disabled={current <= 1}
        onClick={() => onChange(current - 1)}
      >
        <span className="lg-chevron" aria-hidden="true" />
      </GlassButton>
      <span aria-live="polite">
        {current} / {count}
      </span>
      <GlassButton
        material={material}
        aria-label="下一页"
        disabled={current >= count}
        onClick={() => onChange(current + 1)}
      >
        <span className="lg-chevron" aria-hidden="true" />
      </GlassButton>
    </nav>
  )
}
export type GlassColumn<T> = {
  id: string
  label: string
  value: (row: T) => string | number
  render?: (row: T) => ReactNode
  sortable?: boolean
  align?: 'start' | 'center' | 'end'
}
type TableProps<T> = GlassProps & {
  'aria-label': string
  columns: readonly GlassColumn<T>[]
  rows: readonly T[]
  rowKey: (row: T) => Key
  pageSize?: number
  empty?: ReactNode
  className?: string
}
const collator = new Intl.Collator(undefined, { numeric: true })
export function GlassTable<T>({
  'aria-label': label,
  columns,
  rows,
  rowKey,
  material,
  pageSize = 10,
  empty = '暂无数据',
  className = '',
}: TableProps<T>) {
  const [sort, setSort] = useState<{ id: string; asc: boolean } | null>(null)
  const [requested, setPage] = useState(1)
  const size = Math.max(1, Math.floor(pageSize) || 10)
  const pages = Math.max(1, Math.ceil(rows.length / size)),
    page = Math.min(pages, requested)
  const by = columns.find((c) => c.id === sort?.id && c.sortable)
  const ordered = useMemo(() => {
    if (!by || !sort) return rows
    const direction = sort.asc ? 1 : -1
    return [...rows].sort((x, y) => {
      const a = by.value(x),
        b = by.value(y)
      return (
        direction *
        (typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b)))
      )
    })
  }, [rows, by, sort])
  return (
    <GlassSurface edge className={'lg-data lg-table ' + className} material={material}>
      <div className="lg-table-scroll" tabIndex={0} role="region" aria-label={label}>
        <table aria-label={label}>
          <thead>
            <tr>
              {columns.map((col) => (
                <th
                  key={col.id}
                  scope="col"
                  style={{ textAlign: col.align }}
                  aria-sort={by === col ? (sort?.asc ? 'ascending' : 'descending') : undefined}
                >
                  {col.sortable ? (
                    <button
                      type="button"
                      onClick={() => {
                        setPage(1)
                        setSort({ id: col.id, asc: by !== col || !sort?.asc })
                      }}
                    >
                      {col.label}
                      <span aria-hidden="true">{by === col ? (sort?.asc ? '↑' : '↓') : '↕'}</span>
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ordered.length ? (
              ordered.slice((page - 1) * size, page * size).map((row) => (
                <tr key={rowKey(row)}>
                  {columns.map((col) => (
                    <td key={col.id} style={{ textAlign: col.align }}>
                      {col.render ? col.render(row) : col.value(row)}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td className="lg-empty" colSpan={columns.length}>
                  {empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <GlassPagination
          page={page}
          total={pages}
          onChange={setPage}
          material={material}
          aria-label={label + '分页'}
        />
      )}
    </GlassSurface>
  )
}
