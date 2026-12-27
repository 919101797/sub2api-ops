import type { ButtonHTMLAttributes, ComponentProps, PropsWithChildren, ReactNode } from 'react'
import { GlassButton, GlassInput as Input } from '@ops/liquid-glass-ui'
import { LoaderCircle, Search } from 'lucide-react'
import { Link } from 'react-router-dom'

export function Button({
  children,
  variant = 'primary',
  busy = false,
  className = '',
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger'
  busy?: boolean
}) {
  return (
    <GlassButton asChild material={variant === 'primary' || variant === 'danger' ? 'tinted' : 'clear'}>
      <button {...props} type={type} className={`button button--${variant} ${className}`}
        aria-busy={busy || undefined} disabled={busy || props.disabled}>
        {busy && <LoaderCircle size={15} className="spin" aria-hidden="true" />}
        {children}
      </button>
    </GlassButton>
  )
}

export function ButtonLink({ children, ...props }: ComponentProps<typeof Link>) {
  return (
    <GlassButton asChild material="tinted">
      <Link {...props} className="button button--primary button-link">{children}</Link>
    </GlassButton>
  )
}

export function GlassInput({ search, className = '', value, defaultValue, ...props }: Omit<ComponentProps<'input'>, 'size'> & { search?: boolean }) {
  return (
    <Input
      {...props}
      style={props.style ?? {}}
      {...(value == null ? {} : { value: String(value) })}
      {...(defaultValue == null ? {} : { defaultValue: String(defaultValue) })}
      className={`glass-input w-full ${className}`}
      clearable={false}
      start={search ? <Search size={16} aria-hidden="true" /> : null}
    />
  )
}

export function StatusPill({
  tone,
  children,
}: PropsWithChildren<{ tone: 'healthy' | 'warning' | 'danger' | 'neutral' }>) {
  return (
    <span className={`status status--${tone}`}>
      <span className="status__dot" aria-hidden="true" />
      {children}
    </span>
  )
}

export function PageHeading({ title, controls, actions }: {
  title: string
  controls?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="page-heading">
      <h1>{title}</h1>
      {controls}
      <div className="page-heading__actions">{actions}</div>
    </header>
  )
}

export function LoadingScreen() {
  return (
    <div className="loading-screen" role="status">
      <LoaderCircle size={22} strokeWidth={2.25} className="spin" aria-hidden="true" />
      <span>正在读取运维状态</span>
    </div>
  )
}

export function ErrorPanel({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="error-panel" role="alert">
      <div>
        <strong>无法读取数据</strong>
        <p>{message}</p>
      </div>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          重试
        </Button>
      )}
    </div>
  )
}
