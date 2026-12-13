import { useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { GlassDialog } from '@liquid-glass/react'
import { Button, GlassInput } from './ui'

export function Dialog({
  title,
  onClose,
  children,
  kind = 'modal',
  className = '',
  busy = false,
}: {
  children: ReactNode | ((dismiss: () => void) => ReactNode)
  title: string
  onClose: () => void
  kind?: 'modal' | 'drawer' | 'wide'
  className?: string
  busy?: boolean
}) {
  return (
    <GlassDialog
      title={title}
      onClose={onClose}
      busy={busy}
      closeDelay={180}
      layerClassName={`dialog-layer dialog-layer--${kind}`}
      className={`dialog-panel ${className}`}
      renderHeader={(titleId, close) => (
        <header className="dialog-heading">
          <h2 id={titleId}>{title}</h2>
          <Button variant="quiet" disabled={busy} aria-label={`关闭${title}`} onClick={close}>
            <X size={19} aria-hidden="true" />
          </Button>
        </header>
      )}
    >
      {children}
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
    <Dialog title={title} onClose={onClose} busy={Boolean(busy)}>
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
