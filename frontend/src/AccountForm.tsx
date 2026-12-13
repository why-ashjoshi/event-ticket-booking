import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useLocation, useNavigate } from 'react-router'
import { z } from 'zod'
import { AuthError, registerAccount, type Session } from './api/session'

const credentials = z.object({
  email: z.string().trim().toLowerCase().regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address.'),
  password: z.string().refine(value => !!value.trim(), 'Enter a password.'),
  confirmation: z.string().optional(),
})
const registration = credentials.refine(data => data.password === data.confirmation, {
  message: 'Passwords do not match.', path: ['confirmation'],
})
type Fields = z.input<typeof credentials>
const labels = { email: 'Email address', password: 'Password', confirmation: 'Confirm password' }

export function AccountForm({ signup, auth }: { signup: boolean, auth: Session }) {
  const { state } = useLocation()
  const navigate = useNavigate()
  const [visible, setVisible] = useState({ password: false, confirmation: false })
  const [delay, setDelay] = useState(0)
  const { register, handleSubmit, setError, formState: { errors, isSubmitting, isSubmitted } } = useForm<Fields>({
    resolver: zodResolver(signup ? registration : credentials),
    defaultValues: { email: state?.email ?? '' },
  })

  useEffect(() => {
    if (!delay) return
    const timer = setTimeout(() => setDelay(delay - 1), 1000)
    return () => clearTimeout(timer)
  }, [delay])

  async function submit({ email, password }: Fields) {
    if (delay || isSubmitting) return
    try {
      if (signup) {
        const registered = await registerAccount({ email, password })
        await navigate('/login', { replace: true, state: { email: registered, from: state?.from } })
      } else {
        await auth.login({ email, password })
      }
    } catch (failure) {
      if (failure instanceof AuthError) {
        if (signup && failure.status === 409) {
          setError('email', { message: 'This email is already registered.' }, { shouldFocus: true })
          return
        }
        if (failure.status === 401) {
          setError('root', { message: 'Invalid email or password.' })
          return
        }
        if (failure.status === 403) {
          setError('root', { message: 'Your request was blocked. Reopen eventmaxx in a new tab and try again.' })
          return
        }
        if (failure.retryAfter) {
          setDelay(failure.retryAfter)
          return
        }
      }
      setError('root', { message: 'Couldn’t reach the booking service. Please try again.' })
    }
  }

  function field(name: keyof Fields, placeholder: string) {
    const email = name === 'email'
    const show = !email && visible[name]
    const Icon = email ? Mail : LockKeyhole
    const error = errors[name]?.message
    return (
      <div className="field">
        <label htmlFor={name}>{labels[name]}</label>
        <div className="input-box">
          <Icon aria-hidden size={19} />
          <input id={name} {...register(name)} placeholder={placeholder} required
            type={email ? 'email' : show ? 'text' : 'password'}
            autoComplete={email ? 'username' : signup ? 'new-password' : 'current-password'}
            readOnly={isSubmitting} aria-invalid={!!error} aria-describedby={error ? name + '-error' : undefined} />
          {!email && (
            <button type="button" className="reveal"
              aria-label={(show ? 'Hide ' : 'Show ') + (name === 'password' ? 'password' : 'password confirmation')}
              onClick={() => setVisible({ ...visible, [name]: !show })}>
              {show ? <EyeOff size={20} /> : <Eye size={20} />}
            </button>
          )}
        </div>
        {error && <p className="field-error" role="alert" id={name + '-error'}>{error}</p>}
      </div>
    )
  }

  const action = signup ? 'Create account' : 'Sign in'
  return <>
    <title>{action + ' · eventmaxx'}</title>
    <h1>{signup ? 'Create account' : 'Welcome back'}</h1>
    <p className="intro">{signup ? 'Sign up to start booking tickets.' :
      state?.email && !isSubmitted ? 'Account created! Sign in to continue.' : 'Sign in to your eventmaxx account.'}</p>
    <form noValidate onSubmit={handleSubmit(submit)}>
      {field('email', 'you@example.com')}
      {field('password', signup ? 'New password' : 'Your password')}
      {signup && field('confirmation', 'Type it again')}
      {errors.root && <p className="notice" role="alert">{errors.root.message}</p>}
      {delay > 0 && <p className="notice">Please try again in {delay} seconds.</p>}
      <button className="primary" type="submit" disabled={isSubmitting || delay > 0}>
        {isSubmitting ? (signup ? 'Creating account…' : 'Signing in…') : action}
        <ArrowRight aria-hidden size={21} strokeWidth={3} />
      </button>
    </form>
    <div className="stub">
      {signup ? 'Already have an account?' : 'New to eventmaxx?'}{' '}
      <Link to={signup ? '/login' : '/register'} state={{ from: state?.from }}>
        {signup ? 'Sign in' : 'Create account'}
      </Link>
    </div>
  </>
}
