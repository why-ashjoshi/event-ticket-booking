import { useEffect, useRef, useState } from 'react'
import { Camera, ImageUp } from 'lucide-react'

async function readImage(source: ImageBitmap | HTMLVideoElement, canvas: HTMLCanvasElement) {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.width
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.height
  if (!width || !height) return
  const scale = Math.min(1, 1000 / Math.max(width, height))
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw Error('Missing canvas')
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  const { default: jsQR } = await import('jsqr')
  return jsQR(image.data, image.width, image.height)?.data
}

type Props = { found: (code: string) => void, clear: () => void, disabled: boolean }

export function Scanner({ found, clear, disabled }: Props) {
  const video = useRef<HTMLVideoElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [camera, setCamera] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const attempt = useRef(0)

  useEffect(() => {
    if (!camera) return
    const player = video.current!
    let stream: MediaStream | undefined
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const canvas = document.createElement('canvas')
    function fail() {
      if (stopped) return
      setError('Camera unavailable. Check permissions, upload a QR image or enter the ticket code.')
      setCamera(false)
    }
    async function frame() {
      if (stopped) return
      try {
        const result = await readImage(player, canvas)
        if (stopped) return
        if (result) {
          setCamera(false)
          found(result)
        } else timer = setTimeout(frame, 250)
      } catch { fail() }
    }
    async function start() {
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } })
      if (stopped) {
        media.getTracks().forEach(track => track.stop())
        return
      }
      stream = media
      player.srcObject = stream
      await player.play()
      await frame()
    }
    void start().catch(fail)
    return () => {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach(track => track.stop())
      player.srcObject = null
    }
  }, [camera, found])

  useEffect(() => () => { attempt.current++ }, [])
  async function upload(file: File) {
    const current = ++attempt.current
    setReading(true)
    clear()
    setError('')
    try {
      const image = await createImageBitmap(file)
      try {
        const code = await readImage(image, document.createElement('canvas'))
        if (!code) throw Error('Missing QR code')
        if (current === attempt.current) found(code)
      } finally { image.close() }
    } catch {
      if (current === attempt.current) setError('No readable QR code. Try a clearer image or enter the ticket code.')
    } finally {
      if (current === attempt.current) setReading(false)
    }
  }
  return <>
    <div className="scan-actions">
      <button className="outline-btn" type="button" disabled={disabled || reading} onClick={() => {
        clear()
        setError('')
        setCamera(!camera)
      }}><Camera size={18} />{camera ? 'Stop camera' : 'Start camera'}</button>
      <button type="button" className="outline-btn" disabled={disabled || camera || reading}
        onClick={() => picker.current?.click()}><ImageUp size={18} /> {reading ? 'Reading…' : 'Upload QR'}</button>
      <input ref={picker} type="file" aria-label="QR image" accept="image/png,image/jpeg,image/webp" hidden
        onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void upload(file)
        }} />
    </div>
    {camera && <video className="live-video" ref={video} playsInline muted aria-label="Ticket camera" />}
    {error && <p role="alert">{error}</p>}
  </>
}
