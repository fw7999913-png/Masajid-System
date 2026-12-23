import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BurstCameraModal } from './BurstCameraModal'

function createMockStream(options: { torch?: boolean } = {}) {
  const stop = vi.fn()
  const applyConstraints = vi.fn().mockResolvedValue(undefined)
  const track = {
    stop,
    getCapabilities: () => (options.torch ? { torch: true } : {}),
    applyConstraints,
  } as unknown as MediaStreamTrack

  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream

  return { stream, track, stop, applyConstraints }
}

describe('BurstCameraModal', () => {
  const originalMediaDevices = navigator.mediaDevices
  const originalIsSecureContext = window.isSecureContext
  const originalCreateObjectURL = URL.createObjectURL
  const originalRevokeObjectURL = URL.revokeObjectURL
  const originalGetContext = HTMLCanvasElement.prototype.getContext
  const originalToBlob = HTMLCanvasElement.prototype.toBlob
  const originalPlay = HTMLMediaElement.prototype.play

  let drawImageSpy: ReturnType<typeof vi.fn>
  let revokeSpy: ReturnType<typeof vi.fn<(url: string) => void>>
  let blobUrlSeq = 0

  beforeEach(() => {
    blobUrlSeq = 0
    drawImageSpy = vi.fn()
    revokeSpy = vi.fn<(url: string) => void>()

    Object.defineProperty(window, 'isSecureContext', {
      configurable: true,
      value: true,
    })

    URL.createObjectURL = vi.fn(() => `blob:shot-${++blobUrlSeq}`)
    URL.revokeObjectURL = revokeSpy

    HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined)
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () =>
        ({
          drawImage: drawImageSpy,
        }) as unknown as CanvasRenderingContext2D,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext

    HTMLCanvasElement.prototype.toBlob = vi.fn(function (callback: BlobCallback) {
      callback(new Blob(['fake-jpeg-bytes'], { type: 'image/jpeg' }))
    })
  })

  afterEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: originalMediaDevices,
    })
    Object.defineProperty(window, 'isSecureContext', {
      configurable: true,
      value: originalIsSecureContext,
    })
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
    HTMLCanvasElement.prototype.getContext = originalGetContext
    HTMLCanvasElement.prototype.toBlob = originalToBlob
    HTMLMediaElement.prototype.play = originalPlay
    vi.restoreAllMocks()
  })

  it('opens rear camera with iOS/Android video attributes, shows active section badge, and stops tracks on close & visibilitychange', async () => {
    const user = userEvent.setup()
    const { stream, stop } = createMockStream({ torch: false })
    const getUserMedia = vi.fn().mockResolvedValue(stream)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })

    const onClose = vi.fn()
    const { container } = render(
      <BurstCameraModal
        open
        sectionBadge="أعمال الرش"
        onConfirm={vi.fn()}
        onClose={onClose}
      />,
    )

    await waitFor(() => {
      expect(getUserMedia).toHaveBeenCalledWith(
        expect.objectContaining({
          audio: false,
          video: expect.objectContaining({
            facingMode: { ideal: 'environment' },
          }),
        }),
      )
    })

    expect(screen.getByText('أعمال الرش')).toBeVisible()
    expect(screen.queryByRole('button', { name: /فلاش/ })).toBeNull()

    const video = container.querySelector('video')!
    expect(video).toHaveAttribute('autoplay')
    expect(video).toHaveAttribute('playsinline')
    expect(video.muted).toBe(true)

    // Tab hidden must immediately stop camera tracks
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    fireEvent(document, new Event('visibilitychange'))
    expect(stop).toHaveBeenCalledTimes(1)
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })

    // Closing modal calls onClose cleanly
    await user.click(screen.getByRole('button', { name: /إغلاق/ }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('captures multiple shots at real video dimensions, deletes one thumbnail with URL.revokeObjectURL, toggles torch, and confirms remaining photos', async () => {
    const user = userEvent.setup()
    const { stream, stop, applyConstraints } = createMockStream({ torch: true })
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    })

    const onConfirm = vi.fn()
    const onClose = vi.fn()
    const { container } = render(
      <BurstCameraModal
        open
        sectionBadge="⚠️ عيوب المقاول (داخلي)"
        badgeVariant="danger"
        onConfirm={onConfirm}
        onClose={onClose}
      />,
    )

    const shutter = await screen.findByRole('button', { name: 'التقاط صورة' })
    await waitFor(() => expect(shutter).not.toBeDisabled())

    // Torch button is visible because capabilities.torch === true
    const torchBtn = screen.getByRole('button', { name: 'تشغيل الفلاش' })
    await user.click(torchBtn)
    expect(applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] })

    // Set realistic video dimensions and shoot 3 photos in a row
    const video = container.querySelector('video')!
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1600 })
    Object.defineProperty(video, 'videoHeight', { configurable: true, value: 1200 })

    await user.click(shutter)
    await user.click(shutter)
    await user.click(shutter)

    expect(drawImageSpy).toHaveBeenCalledWith(video, 0, 0, 1600, 1200)
    expect(screen.getByRole('button', { name: /اعتماد الصور \(3\)/ })).toBeEnabled()

    // Delete shot #2 from thumbnail strip
    await user.click(screen.getByRole('button', { name: 'حذف لقطة 2' }))
    expect(revokeSpy).toHaveBeenCalledWith('blob:shot-2')
    expect(screen.getByRole('button', { name: /اعتماد الصور \(2\)/ })).toBeEnabled()

    // Confirm remaining 2 shots
    await user.click(screen.getByRole('button', { name: /اعتماد الصور \(2\)/ }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1))

    const confirmedFiles = onConfirm.mock.calls[0]![0] as File[]
    expect(confirmedFiles).toHaveLength(2)
    expect(confirmedFiles[0]!.type).toBe('image/jpeg')
    expect(confirmedFiles[1]!.type).toBe('image/jpeg')
    expect(stop).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows safe Arabic fallback when mediaDevices is unavailable and triggers standard capture fallback', async () => {
    const user = userEvent.setup()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: undefined,
    })

    const onClose = vi.fn()
    const onFallbackCapture = vi.fn()
    render(
      <BurstCameraModal
        open
        onConfirm={vi.fn()}
        onClose={onClose}
        onFallbackCapture={onFallbackCapture}
      />,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(/لا يدعم الكاميرا المدمجة/)
    await user.click(screen.getByRole('button', { name: /فتح الكاميرا القياسية/ }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onFallbackCapture).toHaveBeenCalledTimes(1)
  })

  it('shows safe Arabic fallback when camera permission is denied (NotAllowedError)', async () => {
    const user = userEvent.setup()
    const denied = new Error('Permission denied')
    denied.name = 'NotAllowedError'
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockRejectedValue(denied) },
    })

    const onFallbackCapture = vi.fn()
    render(
      <BurstCameraModal
        open
        onConfirm={vi.fn()}
        onClose={vi.fn()}
        onFallbackCapture={onFallbackCapture}
      />,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(/تم رفض إذن الكاميرا/)
    await user.click(screen.getByRole('button', { name: /فتح الكاميرا القياسية/ }))
    expect(onFallbackCapture).toHaveBeenCalledTimes(1)
  })
})
