import { useEffect, useState } from 'react'

export type ServiceHealth = 'checking' | 'connected' | 'unavailable'

export function useServiceHealth() {
  const [health, setHealth] = useState<ServiceHealth>('checking')

  useEffect(() => {
    if (health !== 'checking') return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])

    async function check() {
      try {
        const response = await fetch('/api/health', { cache: 'no-store', signal })
        const healthy = response.ok && (await response.json())?.status === 'ok'
        if (!controller.signal.aborted) setHealth(healthy ? 'connected' : 'unavailable')
      } catch {
        if (!controller.signal.aborted) setHealth('unavailable')
      }
    }

    void check()
    return () => controller.abort()
  }, [health])

  return { health, retry: () => setHealth('checking') }
}
