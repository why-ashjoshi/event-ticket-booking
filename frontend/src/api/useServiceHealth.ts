import { useEffect, useState } from 'react'

type ServiceHealth = 'checking' | 'connected' | 'unavailable'

export function useServiceHealth() {
  const [health, setHealth] = useState<ServiceHealth>('checking')
  const [verifiedAt, setVerifiedAt] = useState<Date>()
  const [manual, setManual] = useState(false)

  useEffect(() => {
    if (health !== 'checking') return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])

    async function check() {
      try {
        const response = await fetch('/api/health', { cache: 'no-store', signal })
        const healthy = response.ok && (await response.json())?.status === 'ok'
        if (controller.signal.aborted) return
        if (healthy && manual) setVerifiedAt(new Date())
        setHealth(healthy ? 'connected' : 'unavailable')
      } catch {
        if (!controller.signal.aborted) setHealth('unavailable')
      }
    }

    void check()
    return () => controller.abort()
  }, [health, manual])

  function retry() {
    setManual(true)
    setHealth('checking')
  }

  return { health, retry, verifiedAt }
}
