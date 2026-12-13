import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { ServiceError, type Pagination } from './data'

export function Pages({ info }: { info: Pagination }) {
  const [params, set] = useSearchParams()
  if (info.totalPages <= 1 && info.page === 1) return null
  function go(page: number) {
    const next = new URLSearchParams(params)
    next.set('page', String(page))
    set(next)
    window.scrollTo?.({ top: 0 })
  }
  return <nav className="pager" aria-label="Pagination">
    <button className="outline-btn" disabled={info.page === 1}
      onClick={() => go(Math.max(1, Math.min(info.page - 1, info.totalPages)))}>
      <ChevronLeft size={16} /> Previous
    </button>
    <span>{info.page} / {Math.max(1, info.totalPages)}</span>
    <button className="outline-btn" disabled={info.page >= info.totalPages}
      onClick={() => go(info.page + 1)}>Next <ChevronRight size={16} /></button>
  </nav>
}

export function Modal({ children, close, busy = false }: {
  children: ReactNode, close: () => void, busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    if (dialog.showModal) dialog.showModal()
    else dialog.open = true
    return () => dialog.close?.()
  }, [])
  return <dialog className="pop" ref={ref} aria-labelledby="dialog-heading"
    onCancel={event => { event.preventDefault(); if (!busy) close() }}>
    <button className="close-pop" onClick={close} aria-label="Close" disabled={busy}><X size={22} /></button>
    {children}
  </dialog>
}

export function useCooldown(error: unknown) {
  const duration = error instanceof ServiceError ? error.wait : 0
  const [last, setLast] = useState(error)
  const [seconds, setSeconds] = useState(duration)
  if (last !== error) {
    setLast(error)
    setSeconds(duration)
  }
  useEffect(() => {
    if (seconds) {
      const tick = setTimeout(() => setSeconds(seconds - 1), 1000)
      return () => clearTimeout(tick)
    }
  }, [seconds])
  return seconds
}

export function LoadError({ error, retry }: { error: Error, retry: () => void }) {
  const delay = useCooldown(error)
  return <div className="empty" role="alert">
    <p>{error instanceof ServiceError ? error.message : 'Couldn’t load this page.'}</p>
    <button className="outline-btn" disabled={delay > 0} onClick={retry}>
      {delay ? 'Retry in ' + delay + 's' : 'Try again'}
    </button>
  </div>
}
