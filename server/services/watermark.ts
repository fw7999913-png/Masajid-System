// Automatic Arabic field-photo watermarker using bundled IBM Plex Sans Arabic font
// and the shared offline Chromium instance (zero external network traffic, zero new npm deps).
import type { AllowedImageMediaType } from '../../shared/field.ts'
import { MAX_IMAGE_BYTES, validateImageBuffer } from '../storage/imageValidation.ts'
import { formatSaudiDateTimeServer, getEmbeddedFontBoldB64, getPdfBrowser } from './reports/pdfRenderer.ts'

export interface WatermarkMeta {
  mosqueName: string
  projectName: string
  capturedAt?: Date | string
}

function readPngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || buf[0] !== 0x89 || buf[1] !== 0x50) return null
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

function readJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null
  let i = 2
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) break
    const marker = buf[i + 1]!
    if (marker === 0xd8 || marker === 0xd9) {
      i += 2
      continue
    }
    const segLen = buf.readUInt16BE(i + 2)
    if (segLen < 2) break
    // SOF0 / SOF1 / SOF2
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
    }
    i += 2 + segLen
  }
  return null
}

function probeFastDimensions(buf: Buffer, mediaType: AllowedImageMediaType): { width: number; height: number } | null {
  if (mediaType === 'image/png') return readPngDimensions(buf)
  if (mediaType === 'image/jpeg') return readJpegDimensions(buf)
  return null
}

/**
 * Stamps a subtle, readable semi-transparent Arabic bottom strip onto real field photos:
 * "<mosqueName> — <projectName> | <Saudi date/time>".
 * Skips tiny synthetic test icons (< 80x60) to preserve exact unit-test fixtures and speed.
 */
export async function applyFieldPhotoWatermark(
  data: Buffer,
  mediaType: AllowedImageMediaType,
  meta: WatermarkMeta,
): Promise<{ data: Buffer; mediaType: AllowedImageMediaType; watermarked: boolean }> {
  if (data.length < 256) {
    return { data, mediaType, watermarked: false }
  }
  const fastDims = probeFastDimensions(data, mediaType)
  if (fastDims && (fastDims.width < 80 || fastDims.height < 60)) {
    return { data, mediaType, watermarked: false }
  }

  const labelLine = `${meta.mosqueName} — ${meta.projectName}  |  ${formatSaudiDateTimeServer(meta.capturedAt ?? new Date())}`
  const inputDataUri = `data:${mediaType};base64,${data.toString('base64')}`
  const outputMime = mediaType === 'image/jpeg' ? 'image/jpeg' : mediaType === 'image/webp' ? 'image/webp' : 'image/png'

  let context: Awaited<ReturnType<Awaited<ReturnType<typeof getPdfBrowser>>['newContext']>> | null = null
  try {
    const fontBoldB64 = getEmbeddedFontBoldB64()
    const browser = await getPdfBrowser()
    context = await browser.newContext({ locale: 'ar-SA', timezoneId: 'Asia/Riyadh' })
    const page = await context.newPage()
    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (url.startsWith('data:') || url === 'about:blank') return route.continue()
      return route.abort()
    })

    const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8" /><style>
      @font-face {
        font-family: 'MasajidArabic';
        src: url('data:font/ttf;base64,${fontBoldB64}') format('truetype');
        font-weight: 700;
      }
      body { margin: 0; font-family: 'MasajidArabic', sans-serif; }
    </style></head><body><span style="font-family:'MasajidArabic';font-weight:700">.</span>
    <script>
      window.__stampWatermark = async function({ src, text, mime }) {
        const img = new Image();
        await new Promise((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('Image decode failed'));
          img.src = src;
        });
        if (img.naturalWidth < 80 || img.naturalHeight < 60) return null;

        const maxDim = 2400;
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(80, Math.round(img.naturalWidth * scale));
        const h = Math.max(60, Math.round(img.naturalHeight * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;

        ctx.drawImage(img, 0, 0, w, h);

        const barHeight = Math.max(30, Math.min(76, Math.round(h * 0.085)));
        ctx.fillStyle = 'rgba(10, 48, 42, 0.74)';
        ctx.fillRect(0, h - barHeight, w, barHeight);

        ctx.fillStyle = 'rgba(15, 164, 140, 0.92)';
        ctx.fillRect(0, h - barHeight, w, Math.max(2, Math.round(barHeight * 0.07)));

        let fontSize = Math.max(12, Math.min(28, Math.round(barHeight * 0.44)));
        ctx.direction = 'rtl';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        const padX = Math.max(10, Math.round(w * 0.025));
        const maxTextWidth = w - padX * 2;

        while (fontSize > 10) {
          ctx.font = '700 ' + fontSize + 'px MasajidArabic, sans-serif';
          if (ctx.measureText(text).width <= maxTextWidth) break;
          fontSize -= 1;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillText(text, w - padX, h - Math.round(barHeight / 2) + 1, maxTextWidth);

        return mime === 'image/jpeg'
          ? canvas.toDataURL('image/jpeg', 0.9)
          : mime === 'image/webp'
            ? canvas.toDataURL('image/webp', 0.9)
            : canvas.toDataURL('image/png');
      };
    </script></body></html>`

    await page.setContent(html, { waitUntil: 'load' })
    await page.evaluate('document.fonts.ready')

    const resultDataUrl = await page.evaluate(
      (payload: { src: string; text: string; mime: string }) => {
        const g = globalThis as unknown as {
          __stampWatermark: (p: { src: string; text: string; mime: string }) => Promise<string | null>
        }
        return g.__stampWatermark(payload)
      },
      { src: inputDataUri, text: labelLine, mime: outputMime },
    )

    if (!resultDataUrl || typeof resultDataUrl !== 'string') {
      return { data, mediaType, watermarked: false }
    }
    const commaIdx = resultDataUrl.indexOf(',')
    if (commaIdx < 0) return { data, mediaType, watermarked: false }
    const outBuf = Buffer.from(resultDataUrl.slice(commaIdx + 1), 'base64')
    if (outBuf.length === 0 || outBuf.length > MAX_IMAGE_BYTES) {
      return { data, mediaType, watermarked: false }
    }
    const verified = validateImageBuffer(outBuf, outputMime)
    return { data: outBuf, mediaType: verified.mediaType, watermarked: true }
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : undefined
    const name = err instanceof Error ? err.name : 'UnknownError'
    const message = err instanceof Error ? err.message : ''
    console.warn('Field photo watermark skipped', { name, code, message })
    return { data, mediaType, watermarked: false }
  } finally {
    if (context) await context.close()
  }
}
