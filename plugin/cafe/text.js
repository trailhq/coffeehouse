// Words over the café, drawn at screen resolution so they stay sharp at any
// zoom: name tags, what people say, the typing dots, and the names of the
// café's corners painted faintly on the floor. Teammates' words are only
// ever drawn as text here.
;(function () {
  const FONT = 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif'
  const DOT = { active: '#3fb950', idle: '#e3a008', offline: '#9aa0aa' }

  function round(c, x, y, w, h, rad) {
    c.beginPath()
    c.moveTo(x + rad, y)
    c.arcTo(x + w, y, x + w, y + h, rad)
    c.arcTo(x + w, y + h, x, y + h, rad)
    c.arcTo(x, y + h, x, y, rad)
    c.arcTo(x, y, x + w, y, rad)
    c.closePath()
  }

  // A tag's size, so tags can be moved apart before they're drawn.
  function pillSize(c, name) {
    c.font = `600 12px ${FONT}`
    const label = name.length > 20 ? `${name.slice(0, 19)}…` : name
    return { label, w: Math.round(c.measureText(label).width + 27), h: 20 }
  }
  // A dark tag with a status dot, its top left at (left, top), its tail
  // pointing down at x; a thin line runs on to y when it was lifted.
  function pill(c, left, top, size, state, hot, x, y) {
    const { label, w, h } = size
    c.fillStyle = hot ? 'rgba(52,58,92,0.95)' : 'rgba(26,27,34,0.86)'
    if (y > top + h + 6) c.fillRect(Math.round(x) - 0.5, top + h + 3, 1, y - top - h - 3)
    round(c, left, top, w, h, 10)
    c.fill()
    c.beginPath()
    c.moveTo(x - 4, top + h)
    c.lineTo(x + 4, top + h)
    c.lineTo(x, top + h + 4)
    c.closePath()
    c.fill()
    c.fillStyle = DOT[state] ?? DOT.offline
    c.beginPath()
    c.arc(left + 11, top + h / 2, 3.5, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#ffffff'
    c.textBaseline = 'middle'
    c.fillText(label, left + 19, top + h / 2 + 0.5)
    return top
  }

  // Wrap words into at most `max` lines no wider than `width`, and say
  // whether any of the text had to be cut to fit.
  function wrap(c, text, width, max) {
    const words = text.split(' ')
    const lines = []
    let line = ''
    let cut = false
    for (let i = 0; i < words.length; i++) {
      const next = line ? `${line} ${words[i]}` : words[i]
      if (c.measureText(next).width <= width || !line) {
        line = next
        continue
      }
      lines.push(line)
      line = words[i]
      if (lines.length === max) {
        line = ''
        cut = true
        lines[max - 1] = ellipsis(c, `${lines[max - 1]} ${words.slice(i).join(' ')}`, width)
        break
      }
    }
    if (line) lines.push(line)
    return { lines: lines.map((l) => ellipsis(c, l, width)), cut: cut || lines.some((l) => c.measureText(l).width > width) }
  }
  function ellipsis(c, s, width) {
    if (c.measureText(s).width <= width) return s
    while (s.length > 1 && c.measureText(`${s}…`).width > width) s = s.slice(0, -1)
    return `${s.trimEnd()}…`
  }

  // What someone says: a white bubble above their tag, with who it's for.
  // One too long to fit says "Show more" (a click on the bubble opens it
  // whole in the page's message list). Answers where it was drawn.
  const MORE = 'Show more'
  function bubble(c, x, y, text, label, alpha) {
    c.save()
    c.globalAlpha = alpha
    c.font = `13px ${FONT}`
    const { lines, cut } = wrap(c, text, 210, 3)
    const tw = Math.max(...lines.map((l) => c.measureText(l).width))
    c.font = `600 11px ${FONT}`
    const lw = label ? c.measureText(label).width : 0
    const mw = cut ? c.measureText(MORE).width + 14 : 0
    const w = Math.round(Math.max(tw, lw + mw) + 22)
    const h = 12 + (label ? 16 : 0) + lines.length * 17
    const left = Math.round(Math.min(Math.max(x - w / 2, 8), c.canvas.width / (window.devicePixelRatio || 1) - w - 8))
    const top = Math.round(y - h - 8)
    c.fillStyle = 'rgba(30,24,40,0.16)'
    round(c, left + 1, top + 3, w, h, 10)
    c.fill()
    c.fillStyle = '#ffffff'
    c.strokeStyle = '#2a2633'
    c.lineWidth = 1.5
    round(c, left, top, w, h, 10)
    c.fill()
    c.stroke()
    c.beginPath()
    c.moveTo(x - 6, top + h - 1)
    c.lineTo(x + 6, top + h - 1)
    c.lineTo(x, top + h + 7)
    c.closePath()
    c.fill()
    c.beginPath()
    c.moveTo(x - 6, top + h)
    c.lineTo(x, top + h + 7)
    c.lineTo(x + 6, top + h)
    c.stroke()
    let ty = top + 10
    c.textBaseline = 'top'
    if (label) {
      c.font = `600 11px ${FONT}`
      c.fillStyle = '#7a7486'
      c.fillText(label, left + 11, ty)
      if (cut) {
        c.fillStyle = '#4c5fd5'
        c.textAlign = 'right'
        c.fillText(MORE, left + w - 11, ty)
        c.textAlign = 'left'
      }
      ty += 16
    }
    c.font = `13px ${FONT}`
    c.fillStyle = '#1f1d24'
    for (const l of lines) {
      c.fillText(l, left + 11, ty)
      ty += 17
    }
    c.restore()
    return { left, top, w, h: h + 7, cut }
  }

  // Three dots that rise in turn, for whoever's agent is working.
  function typing(c, x, y, t) {
    const w = 30
    const h = 16
    c.fillStyle = '#ffffff'
    c.strokeStyle = '#2a2633'
    c.lineWidth = 1.5
    round(c, x, y, w, h, 8)
    c.fill()
    c.stroke()
    for (let i = 0; i < 3; i++) {
      const lift = Math.max(0, Math.sin(t * 6 - i * 0.9)) * 2
      c.fillStyle = '#2a2633'
      c.beginPath()
      c.arc(x + 9 + i * 6, y + h / 2 - lift, 2, 0, Math.PI * 2)
      c.fill()
    }
  }

  // A corner's name on the floor.
  function label(c, x, y, text, zoom) {
    const size = Math.round(5.5 * zoom)
    c.font = `600 ${size}px ${FONT}`
    const w = c.measureText(text).width + size * 1.6
    const h = size * 1.7
    c.fillStyle = 'rgba(255,255,255,0.42)'
    round(c, Math.round(x - w / 2), Math.round(y - h / 2), Math.round(w), Math.round(h), h / 2)
    c.fill()
    c.fillStyle = 'rgba(70,58,46,0.42)'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(text, x, y + 0.5)
    c.textAlign = 'left'
  }

  window.CafeText = { pill, pillSize, bubble, typing, label, DOT }
})()
