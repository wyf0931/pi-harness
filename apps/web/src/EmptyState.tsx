import type { ReactNode } from 'react'

export type EmptyStateAction = {
  label: string
  onClick: () => void
  variant?: 'primary' | 'secondary'
  icon?: ReactNode
}

export function EmptyState({
  icon,
  title,
  description,
  primaryAction,
  secondaryAction,
  className = '',
}: {
  icon: ReactNode
  title: string
  description: string
  primaryAction?: EmptyStateAction
  secondaryAction?: EmptyStateAction
  className?: string
}) {
  return <div className={className ? `empty-state ${className}` : 'empty-state'}>
    <span className="empty-state-icon" aria-hidden="true">{icon}</span>
    <h3 className="empty-state-title">{title}</h3>
    <p className="empty-state-desc">{description}</p>
    {(primaryAction || secondaryAction) && <div className="empty-state-actions">
      {primaryAction && <button
        type="button"
        className={primaryAction.variant === 'secondary' ? 'btn btn-ghost empty-state-secondary' : 'btn btn-primary'}
        onClick={primaryAction.onClick}
      >
        {primaryAction.icon}
        {primaryAction.label}
      </button>}
      {secondaryAction && <button
        type="button"
        className={secondaryAction.variant === 'primary' ? 'btn btn-primary' : 'btn btn-ghost empty-state-secondary'}
        onClick={secondaryAction.onClick}
      >
        {secondaryAction.icon}
        {secondaryAction.label}
      </button>}
    </div>}
  </div>
}
