import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowLeft, Check, Plus } from 'lucide-react'
import { useForm, useWatch, type Control } from 'react-hook-form'
import { Link } from 'react-router'
import type { Session } from '../api/session'
import { formatDate, money, ServiceError, type LiveEvent } from '../customer/data'
import { Poster } from '../customer/Poster'
import { Modal, useCooldown } from '../customer/Shared'
import { eventSchema, initialDraft, message, payload, useEventChange, zone, type Draft } from './events'

function Preview({ control }: { control: Control<Draft> }) {
  const entry = useWatch({ control })
  const when = entry.startsAt && Number.isFinite(Date.parse(entry.startsAt)) ? formatDate(entry.startsAt) : 'Date and time'
  return <aside className="admin-preview">
    <h2>Event preview</h2>
    <div className="event-card">
      <Poster category={entry.category?.trim() || 'Category'} id={1} />
      <div className="event-text">
        <h3>{entry.name?.trim() || 'Your event name'}</h3>
        <p>{when}</p><p>{entry.venue?.trim() || 'Venue'}</p>
        <div className="purchase-row">
          <strong>{entry.ticketPrice && Number(entry.ticketPrice) >= 0 ? money(Number(entry.ticketPrice)) : 'Price'}</strong>
          <span>{entry.seatsAvailable ? entry.seatsAvailable + ' seats' : 'Capacity'}</span>
        </div>
      </div>
    </div>
  </aside>
}

type Props = { auth: Session, event?: LiveEvent, close: () => void, saved: (event: LiveEvent) => void }
export function EventEditor({ auth, event, close, saved }: Props) {
  const change = useEventChange(auth, saved)
  const delay = useCooldown(change.error)
  const { control, register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<Draft>({
    resolver: zodResolver(eventSchema), defaultValues: initialDraft(event),
  })
  const busy = change.isPending || isSubmitting
  function submit(draft: Draft) {
    if (busy || delay) return
    const body = payload(draft, event)
    if (!Object.keys(body).length) {
      setError('root', { message: 'Change at least one field before saving.' })
      return
    }
    change.mutate({ method: event ? 'PUT' : 'POST', suffix: event ? '/' + event.id : '', body }, {
      onError: error => {
        if (error instanceof ServiceError && error.status === 409 && /event code/i.test(error.message)) {
          setError('eventCode', { message: error.message }, { shouldFocus: true })
        } else setError('root', { message: message(error) })
      },
    })
  }
  function field(key: keyof Draft, title: string, type = 'text', placeholder = '', hint?: string) {
    const error = errors[key]?.message
    return <div className={'admin-field field-' + key}>
      <label htmlFor={key}>{title}</label>
      <input id={key} {...register(key)} type={type} placeholder={placeholder} required readOnly={busy}
        autoComplete="off" aria-invalid={!!error}
        aria-describedby={error || hint ? key + '-info' : undefined}
        min={type === 'number' ? 0 : undefined} step={key === 'ticketPrice' ? '0.01' : key === 'startsAt' ? 'any' : undefined} />
      {error ? <p id={key + '-info'} role="alert">{error}</p> : hint && <small id={key + '-info'}>{hint}</small>}
    </div>
  }
  const form = <form className="event-editor" noValidate onSubmit={handleSubmit(submit)}>
    <div className="edit-fields">
      {field('name', 'Event name', 'text', 'Neon Nights Live')}
      {field('eventCode', 'Event code', 'text', 'NEON-27', 'Use a unique code.')}
      {field('category', 'Category', 'text', 'Music')}
      {field('venue', 'Venue', 'text', 'Pune Arena')}
      {field('startsAt', 'Start date and time', 'datetime-local', '', 'Local time in ' + zone)}
      {field('ticketPrice', 'Ticket price (₹)', 'number', '0.00', 'Enter 0 for free admission.')}
      {!event && field('seatsAvailable', 'Initial seats', 'number', '100')}
    </div>
    {errors.root && <p role="alert">{errors.root.message}</p>}
    <div className="pop-actions">
      <button className="outline-btn" type="button" onClick={close} disabled={busy}>Cancel</button>
      <button className="buy" disabled={busy || delay > 0}>
        {event ? <Check size={17} /> : <Plus size={17} />}
        {busy ? 'Saving…' : delay ? 'Retry in ' + delay + 's' : event ? 'Save changes' : 'Create event'}
      </button>
    </div>
  </form>
  if (event) return <Modal close={close} busy={busy}>
    <h2 id="dialog-heading">Edit event</h2>
    <p className="muted">ID #{event.id} · Use Add seats to increase availability.</p>
    {form}
  </Modal>
  return <>
    <title>Create event · eventmaxx</title>
    <Link to="/admin/events" className="admin-back"><ArrowLeft size={16} /> Manage events</Link>
    <div className="admin-create">
      <section><h1>Create event</h1>{form}</section>
      <Preview control={control} />
    </div>
  </>
}
