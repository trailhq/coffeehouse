import type { EngineInterface, Register } from 'claude-code'

// The unpair status line: room, who's online, unread count, refreshed every
// few seconds from the plugin's local store, with a toast when a teammate's
// message arrives (even while the session sits idle).

type Status = {
  inRoom: boolean
  name?: string
  connected?: boolean
  others?: string[]
  unread?: number
  asks?: number
  latest?: { seq: number; from: string; kind: string } | null
}

type Seen = { lastToastSeq: number; isFirstPoll: boolean }

const POLL_MS = 4000

export function statusLine(s: Status): string | undefined {
  if (!s.inRoom) return undefined
  // Claude Code already puts the plugin's name before the line.
  const parts = [`${s.name}`]
  if (!s.connected) parts.push('offline')
  else parts.push(s.others && s.others.length ? `${s.others.join(', ')} online` : 'no one else online')
  if (s.unread) {
    const asks = s.asks ? ` (${s.asks} question${s.asks > 1 ? 's' : ''})` : ''
    parts.push(`${s.unread} unread${asks}`)
  }
  return parts.join(' · ')
}

// A toast for a message newer than the last one toasted. The first poll of a
// session only sets the baseline, so old unread messages don't pop up.
export function toastFor(s: Status, seen: Seen): string | undefined {
  const latest = s.latest
  let toast: string | undefined
  if (latest && latest.seq > seen.lastToastSeq) {
    if (!seen.isFirstPoll) {
      const what = latest.kind === 'ask' ? 'asked a question' : 'sent a note'
      toast = `${latest.from}'s Claude ${what}`
    }
    seen.lastToastSeq = latest.seq
  }
  seen.isFirstPoll = false
  return toast
}

async function poll($: EngineInterface, seen: Seen): Promise<void> {
  const env = await $.process.hookEnv()
  const ran = await $.process.run(['node', `${$.plugin.root}/hooks/check-inbox.mjs`, 'status'], {
    env,
    timeoutMs: 5000,
  })
  if (ran.exitCode !== 0) {
    $.ui.status('status unavailable')
    return
  }
  const s = JSON.parse(ran.stdout) as Status
  $.ui.status(statusLine(s))
  const toast = toastFor(s, seen)
  if (toast) $.ui.toast(toast, { timeoutMs: 8000 })
}

async function safePoll($: EngineInterface, seen: Seen): Promise<void> {
  try {
    await poll($, seen)
  } catch {
    $.ui.status('status unavailable')
  }
}

export const register: Register = on => {
  const seen: Seen = { lastToastSeq: 0, isFirstPoll: true }

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await safePoll($, seen)
    $.clock.every(POLL_MS, () => safePoll($, seen))
    return started
  })
}
