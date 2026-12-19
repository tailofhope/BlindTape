import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'

type OverlayProps = {
  children: ReactNode
  label: string
  onClose: () => void
  wide?: boolean
  className?: string
}
export function Modal({ children, label, onClose, wide, className = '' }: OverlayProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      dialog.close()
      document.body.style.overflow = overflow
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={'modal ' + (wide ? 'wide ' : '') + className}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <div className="inside">
        <div className="modal-head row between">
          <h2 id={id}>{label}</h2>
          <button className="icon" onClick={onClose} aria-label="关闭">
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function Menu({
  button,
  label,
  children,
  align = 'right',
  className = '',
}: {
  button: ReactNode
  label: string
  children: (close: () => void) => ReactNode
  align?: 'right' | 'left'
  className?: string
}) {
  const [open, set] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) set(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') set(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  return (
    <div
      className="menu"
      ref={ref}
      onBlur={(e) => {
        if (e.relatedTarget && !ref.current?.contains(e.relatedTarget as Node)) set(false)
      }}
    >
      <button className={className} aria-label={label} aria-expanded={open} onClick={() => set(!open)}>
        {button}
      </button>
      {open && <div className={'pop ' + align}>{children(() => set(false))}</div>}
    </div>
  )
}
