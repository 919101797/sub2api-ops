import { useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { GlassDialog, GlassDialogContent, GlassDialogTitle } from '@ops/liquid-glass-ui'
import { Button, GlassInput } from './ui'

export function Dialog({
  title,
  onClose,
  children,
  kind = 'modal',
  className = '',
  busy = false,
  initialFocus = 'content',
}: {
  children: ReactNode | ((dismiss: () => void) => ReactNode)
  title: string
  onClose: () => void
  kind?: 'modal' | 'drawer' | 'wide'
  className?: string
  initialFocus?: string
  busy?: boolean
}) {
  const [closing, setClosing] = useState(false)
  const close = () => {
    if (busy || closing) return
    setClosing(true)
  }
  return (
    <GlassDialog open={!closing} onOpenChangeComplete={open => { if (!open) onClose() }} onOpenChange={(next, details) => {
      if (busy) details.cancel()
      else if (!next) close()
    }}>
      <GlassDialogContent dim={0.36} initialFocus={initialFocus}
        className={`dialog-panel dialog-panel--${kind} ${closing ? 'is-closing' : ''} ${className}`}>
        <div className="glass-scroll">
          <header className="dialog-heading">
            <GlassDialogTitle>{title}</GlassDialogTitle>
            <Button variant="quiet" disabled={busy} aria-label={`关闭${title}`} onClick={close}>
              <X size={19} aria-hidden="true" />
            </Button>
          </header>
          {typeof children === 'function' ? children(close) : children}
        </div>
      </GlassDialogContent>
    </GlassDialog>
  )
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  confirmation,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string
  message: string
  confirmLabel: string
  confirmation?: string
  busy?: boolean
  error?: string
  onConfirm: () => void
  onClose: () => void
}) {
  const [value, setValue] = useState('')
  return (
    <Dialog title={title} initialFocus="[data-autofocus]" onClose={onClose} busy={Boolean(busy)}>
      {(dismiss) => (
        <>
          <div className="confirmation-body">
            <p>{message}</p>
            {confirmation && (
              <label className="field">
                <span>输入“{confirmation}”以确认</span>
                <GlassInput
                  aria-label="确认文本"
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  autoComplete="off"
                />
              </label>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
          </div>
          <footer className="dialog-actions">
            <Button variant="secondary" data-autofocus disabled={busy} onClick={dismiss}>
              取消
            </Button>
            <Button
              variant="danger"
              busy={Boolean(busy)}
              disabled={confirmation !== undefined && value !== confirmation}
              onClick={onConfirm}
            >
              {confirmLabel}
            </Button>
          </footer>
        </>
      )}
    </Dialog>
  )
}
