// Reconnecting WebSocket for the live request feeds. The secret travels as a
// subprotocol ("token.<secret>") because browsers can't set headers on WebSockets.

import { onBeforeUnmount, ref } from 'vue'
import type { LiveMessage } from '../../shared/types'

export type LiveState = 'connecting' | 'live' | 'offline'

export function useLive(path: () => string, token: () => string | null, onMessage: (m: LiveMessage) => void, onReconnect?: () => void) {
  const state = ref<LiveState>('connecting')
  let ws: WebSocket | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let ping: ReturnType<typeof setInterval> | undefined
  let attempts = 0
  let stopped = false
  let everConnected = false

  function connect() {
    const t = token()
    if (stopped || !t) return
    state.value = 'connecting'
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path()}`
    ws = new WebSocket(url, ['endpoints', `token.${t}`])
    ws.onopen = () => {
      state.value = 'live'
      attempts = 0
      if (everConnected) onReconnect?.()
      everConnected = true
      ping = setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send('ping'), 30_000)
    }
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string' || e.data === 'pong') return
      try {
        onMessage(JSON.parse(e.data) as LiveMessage)
      } catch {
        /* ignore */
      }
    }
    ws.onclose = (e) => {
      clearInterval(ping)
      ws = null
      state.value = 'offline'
      if (stopped || e.code === 4404) return
      attempts++
      timer = setTimeout(connect, Math.min(15_000, 500 * 2 ** Math.min(attempts, 5)))
    }
  }

  function stop() {
    stopped = true
    clearTimeout(timer)
    clearInterval(ping)
    ws?.close()
  }

  function start() {
    stopped = false
    if (!ws) connect()
  }

  const onVisible = () => {
    if (document.visibilityState === 'visible' && !ws && !stopped) {
      clearTimeout(timer)
      connect()
    }
  }
  document.addEventListener('visibilitychange', onVisible)
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', onVisible)
    stop()
  })

  return { state, start, stop }
}
