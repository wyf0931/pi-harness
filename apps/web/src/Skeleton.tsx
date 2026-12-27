import type { CSSProperties } from 'react'

export function Skeleton({
  width,
  height = 14,
  radius,
  className = '',
}: {
  width?: number | string
  height?: number | string
  radius?: number | string
  className?: string
}) {
  const style: CSSProperties = {
    ...(width !== undefined ? { width: typeof width === 'number' ? `${width}px` : width } : {}),
    ...(height !== undefined ? { height: typeof height === 'number' ? `${height}px` : height } : {}),
    ...(radius !== undefined ? { borderRadius: typeof radius === 'number' ? `${radius}px` : radius } : {}),
  }
  return <span className={className ? `skeleton-bar ${className}` : 'skeleton-bar'} style={style} aria-hidden="true" />
}

export function SkeletonCard({ lines = 2 }: { lines?: number }) {
  return <div className="control-card surface-card skeleton-card" aria-hidden="true">
    <div className="skeleton-card-head">
      <Skeleton width={28} height={28} radius={8} />
      <Skeleton width="42%" height={15} />
    </div>
    <div className="skeleton-card-body">
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} width={index === lines - 1 ? '68%' : '92%'} height={12} />
      ))}
    </div>
  </div>
}

export function SkeletonList({
  count = 4,
  layout = 'grid',
  label,
  className = '',
}: {
  count?: number
  layout?: 'grid' | 'rows'
  label: string
  className?: string
}) {
  return <div className={className ? `skeleton-list ${className}` : 'skeleton-list'} role="status" aria-busy="true" aria-label={label}>
    <span className="sr-only">{label}</span>
    {layout === 'grid'
      ? <div className="control-grid">
        {Array.from({ length: count }, (_, index) => <SkeletonCard key={index} />)}
      </div>
      : <div className="skeleton-rows" aria-hidden="true">
        {Array.from({ length: count }, (_, index) => (
          <div key={index} className="skeleton-row">
            <Skeleton width="30%" height={14} />
            <Skeleton width="22%" height={12} />
            <Skeleton width="18%" height={12} />
          </div>
        ))}
      </div>}
  </div>
}
