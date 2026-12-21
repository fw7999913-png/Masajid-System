// Client-side image compression before uploading or queuing form item photos.
// Caps longest side to 1280px and encodes as JPEG (~80% quality) for fast mobile field uploads.

const MAX_DIMENSION = 1280
const JPEG_QUALITY = 0.8

function renameToJpg(name: string): string {
  const base = name.replace(/\.[^.]+$/, '') || 'photo'
  return `${base}.jpg`
}

export async function compressFormImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml' || file.type === 'image/gif') {
    return file
  }
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return file
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Failed to decode image'))
      el.src = objectUrl
    })

    const origW = img.naturalWidth || img.width
    const origH = img.naturalHeight || img.height
    if (!origW || !origH) return file

    let targetW = origW
    let targetH = origH
    if (origW > MAX_DIMENSION || origH > MAX_DIMENSION) {
      const ratio = Math.min(MAX_DIMENSION / origW, MAX_DIMENSION / origH)
      targetW = Math.max(1, Math.round(origW * ratio))
      targetH = Math.max(1, Math.round(origH * ratio))
    }

    const canvas = document.createElement('canvas')
    canvas.width = targetW
    canvas.height = targetH
    const ctx = canvas.getContext('2d')
    if (!ctx) return file

    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, targetW, targetH)
    ctx.drawImage(img, 0, 0, targetW, targetH)

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY),
    )
    if (!blob) return file

    // Keep original if already smaller and within dimensions
    if (blob.size >= file.size && targetW === origW && targetH === origH) {
      return file
    }

    return new File([blob], renameToJpg(file.name), {
      type: 'image/jpeg',
      lastModified: file.lastModified || Date.now(),
    })
  } catch {
    return file
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
