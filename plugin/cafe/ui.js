// The controls around the café: the room's name at the top left, cards for
// whoever you're near along the top, the bar along the bottom, and the list
// of everyone in the room. All text goes in with textContent.
;(function () {
  const $ = (id) => document.getElementById(id)
  const el = (tag, cls, text) => {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    if (text !== undefined) e.textContent = text
    return e
  }
  const ICON = {
    people: '<path d="M7 9.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm6.5 0a2.5 2.5 0 1 0 0-5M2 17c0-2.8 2.2-5 5-5s5 2.2 5 5m2-4.6c2 .3 4 1.9 4 4.6"/>',
    replay: '<path d="M3.5 10a6.5 6.5 0 1 0 2-4.7M3.5 3v3.5H7"/>',
    minus: '<path d="M5 10h10"/>',
    plus: '<path d="M10 5v10M5 10h10"/>',
    find: '<circle cx="10" cy="10" r="3"/><path d="M10 2v3m0 10v3M2 10h3m10 0h3"/>',
    close: '<path d="M5 5l10 10M15 5 5 15"/>',
  }
  const icon = (name) => `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</svg>`
  const WORD = { active: 'Working', idle: 'Around', offline: 'Away' }

  function face(url, colour, size) {
    const f = el('span', 'face')
    f.style.width = f.style.height = `${size}px`
    f.style.background = colour
    const img = el('img')
    img.src = url
    img.alt = ''
    f.append(img)
    return f
  }

  window.CafeUI = function (on) {
    const chip = $('chip')
    const bar = $('bar')
    const panel = $('panel')
    const cards = $('cards')
    const hint = $('hint')

    // The bar: you, then the buttons.
    const meBox = el('div', 'me')
    const meText = el('div', 'me-text')
    const meName = el('div', 'me-name')
    const meRoom = el('div', 'me-room')
    meText.append(meName, meRoom)
    meBox.append(meText)
    const btn = (name, title, fn, withCount) => {
      const b = el('button', 'icon')
      b.innerHTML = icon(name)
      b.title = title
      b.setAttribute('aria-label', title)
      b.onclick = fn
      if (withCount) {
        const n = el('span', 'count')
        b.append(n)
        b.count = n
      }
      return b
    }
    const peopleBtn = btn('people', 'People', () => toggle(), true)
    const tools = el('div', 'tools')
    tools.append(
      btn('find', 'Back to you', on.find),
      btn('minus', 'Zoom out', () => on.zoom(-1)),
      btn('plus', 'Zoom in', () => on.zoom(1)),
      btn('replay', 'Replay recent messages', on.replay),
      el('span', 'sep'),
      peopleBtn,
    )
    bar.append(meBox, tools)

    // The list of everyone.
    const head = el('div', 'panel-head')
    const title = el('div', 'panel-title', 'People')
    const close = btn('close', 'Close', () => toggle(false))
    head.append(title, close)
    const list = el('div', 'list')
    panel.append(head, list)
    let open = innerWidth > 980
    function toggle(want = !open) {
      open = want
      panel.classList.toggle('open', open)
      peopleBtn.classList.toggle('on', open)
    }
    toggle(open)
    // The list rides beside the café on a wide window and closes itself
    // when the window gets too narrow to show both.
    let wide = innerWidth > 980
    addEventListener('resize', () => {
      if (wide === innerWidth > 980) return
      wide = !wide
      toggle(wide)
    })

    let meKey = ''
    let listKey = ''
    let cardKey = ''
    return {
      room(roomName, here) {
        chip.replaceChildren(el('span', 'cup'), el('span', 'chip-name', roomName), el('span', 'chip-count', `${here} here`))
        peopleBtn.count.textContent = String(here)
      },
      me(p, url) {
        const key = `${p.name}|${p.state}|${url.length}`
        if (key === meKey) return
        meKey = key
        meBox.querySelector('.face')?.remove()
        meBox.prepend(face(url, p.colour, 34))
        meName.textContent = p.name
        meRoom.replaceChildren(el('span', `dot ${p.state}`), el('span', '', WORD[p.state] ?? 'Here'))
      },
      people(groups) {
        const key = JSON.stringify(groups.map((g) => [g.state, g.rows.map((p) => [p.name, p.agent, p.ago, p.url.length])]))
        if (key === listKey) return
        listKey = key
        list.replaceChildren()
        for (const g of groups) {
          if (!g.rows.length) continue
          list.append(el('div', 'section', `${WORD[g.state]} · ${g.rows.length}`))
          for (const p of g.rows) {
            const row = el('button', `row ${g.state}`)
            const text = el('div', 'row-text')
            text.append(el('div', 'row-name', p.name), el('div', 'row-sub', [p.agent, p.ago].filter(Boolean).join(' · ')))
            const f = face(p.url, p.colour, 30)
            if (g.state !== 'offline') f.append(el('span', `dot ${g.state}`))
            row.append(f, text)
            row.onclick = () => on.pick(p.name)
            list.append(row)
          }
        }
      },
      // Cards for the people beside you, as gather-style tiles across the top.
      nearby(ps) {
        const key = ps.map((p) => `${p.name}|${p.state}|${p.said}|${p.ago}`).join('\n')
        if (key === cardKey) return
        cardKey = key
        cards.replaceChildren()
        for (const p of ps) {
          const card = el('div', 'card')
          const top = el('div', 'card-top')
          const who = el('div', 'card-who')
          who.append(el('div', 'card-name', p.name))
          const sub = el('div', 'card-sub')
          sub.append(el('span', `dot ${p.state}`), el('span', '', [WORD[p.state], p.agent].filter(Boolean).join(' · ')))
          who.append(sub)
          top.append(face(p.url, p.colour, 40), who)
          card.append(top)
          if (p.said) card.append(el('p', 'card-said', p.said), el('div', 'card-ago', p.ago))
          else card.append(el('p', 'card-said quiet', 'Nothing said in the room yet.'))
          cards.append(card)
        }
      },
      hint(text) {
        hint.textContent = text
        hint.classList.toggle('gone', !text)
      },
      get panelOpen() {
        return open
      },
    }
  }
})()
