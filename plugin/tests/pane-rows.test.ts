import { expect, test } from 'claude-code/testing'

import { DOCK_COLUMNS, forgetWindow, holdColumns, noteViewport, terminalDocks } from '../hooks/pane-rows'

// The prompt's row is measured for the terminal's width. Once the pane docks
// beside the chat that row is the chat's column alone, so the window's width
// from before is kept while the pane is open: a wide terminal stays wide.
test('a docked pane does not make a wide terminal read as narrow', () => {
  forgetWindow()
  noteViewport({ rows: 49, columns: 165, isFullscreen: true })
  expect(terminalDocks()).toBe(true)
  holdColumns(true)
  noteViewport({ rows: 49, columns: 107, isFullscreen: true })
  expect(terminalDocks()).toBe(true)
  // Closed, the row is the window again, and a narrow one reads as narrow.
  holdColumns(false)
  noteViewport({ rows: 49, columns: DOCK_COLUMNS - 1, isFullscreen: true })
  expect(terminalDocks()).toBe(false)
  forgetWindow()
})
