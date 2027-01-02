// Browser Web Push Notification subscription helper (uses /sw.js and /api/push/*).
import { api } from './api'

export type PushSupportState = 'unsupported' | 'denied' | 'prompt' | 'subscribed' | 'unsubscribed'

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const buffer = new ArrayBuffer(rawData.length)
  const outputArray = new Uint8Array(buffer)
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

export function isWebPushSupported(): boolean {
  if (typeof window === 'undefined') return false
  return (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    (window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1')
  )
}

export async function getWebPushState(): Promise<PushSupportState> {
  if (!isWebPushSupported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  try {
    const reg = await navigator.serviceWorker.getRegistration('/')
    if (!reg) return Notification.permission === 'granted' ? 'unsubscribed' : 'prompt'
    const sub = await reg.pushManager.getSubscription()
    if (sub) return 'subscribed'
    return Notification.permission === 'granted' ? 'unsubscribed' : 'prompt'
  } catch {
    return 'unsupported'
  }
}

export async function subscribeToWebPush(connected: boolean): Promise<{ ok: boolean; state: PushSupportState; message: string }> {
  if (!isWebPushSupported()) {
    return {
      ok: false,
      state: 'unsupported',
      message: 'متصفحك الحالي لا يدعم إشعارات الدفع الفورية، أو يلزم تثبيت التطبيق عبر HTTPS.',
    }
  }

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') {
    return {
      ok: false,
      state: permission === 'denied' ? 'denied' : 'prompt',
      message: 'تم رفض إذن الإشعارات من إعدادات المتصفح.',
    }
  }

  if (!connected) {
    return {
      ok: true,
      state: 'subscribed',
      message: 'تم تفعيل الإشعارات في وضع المعاينة.',
    }
  }

  const reg = (await navigator.serviceWorker.getRegistration('/')) ?? (await navigator.serviceWorker.register('/sw.js', { scope: '/' }))
  await navigator.serviceWorker.ready

  const { publicKey } = await api<{ publicKey: string }>('push/vapid-public-key', 'GET')
  const existing = await reg.pushManager.getSubscription()
  const subscription =
    existing ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    }))

  const json = subscription.toJSON()
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error('تعذّر قراءة مفاتيح اشتراك الإشعارات من المتصفح.')
  }

  await api('push/subscribe', 'POST', {
    endpoint: json.endpoint,
    keys: {
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
    },
  })

  return {
    ok: true,
    state: 'subscribed',
    message: 'تم تفعيل الإشعارات الفورية بنجاح على هذا الجهاز.',
  }
}

export async function unsubscribeFromWebPush(connected: boolean): Promise<void> {
  if (!isWebPushSupported()) return
  const reg = await navigator.serviceWorker.getRegistration('/')
  const sub = await reg?.pushManager.getSubscription()
  const endpoint = sub?.endpoint
  if (sub) {
    await sub.unsubscribe().catch(() => {})
  }
  if (connected) {
    await api('push/unsubscribe', 'POST', endpoint ? { endpoint } : {}).catch(() => {})
  }
}
