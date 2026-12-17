import type { EngineInterface } from 'claude-code'

// The café with only you in it, as the pane shows it before anyone else is
// there: a still picture (a moving one flickers in a pane), with small
// drawings beside it that move by themselves, so nothing is redrawn.

// The picture, read once from the plugin's own folder; empty when it can't
// be read, and the screen then draws without it.
let alone: string | undefined
export async function readAlonePicture($: EngineInterface): Promise<string> {
  if (alone === undefined) {
    const got = await $.fs.read(`${$.plugin.root}/cafe/alone.png`, { as: 'bytes' }).catch(() => '')
    alone = typeof got === 'string' ? '' : got.base64
  }
  return alone
}

// Its rows for a width in columns: the picture, cropped close around your
// table, is 20 wide to 9 tall, and a column is about half as wide as a row
// is tall.
export const pictureRows = (columns: number) => Math.round((columns * 9) / 40)

// You're here: a green dot with a ring that grows and fades.
export const HERE_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">` +
  `<circle cx="8" cy="8" r="4" fill="none" stroke="#2EA043" stroke-width="1.5"><animate attributeName="r" values="4;7.5" dur="1.8s" repeatCount="indefinite"/><animate attributeName="opacity" values="0.8;0" dur="1.8s" repeatCount="indefinite"/></circle>` +
  `<circle cx="8" cy="8" r="4" fill="#2EA043"/></svg>`

// An empty seat, its outline breathing, waiting for someone. `delay`
// staggers two of them.
export const waitingSeatSvg = (n: number, delay: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${n}" height="${n}"><g opacity="0.55"><animate attributeName="opacity" values="0.35;1;0.35" dur="2.4s" begin="${delay}s" repeatCount="indefinite"/>` +
  `<circle cx="${n / 2}" cy="${n / 2}" r="${n / 2 - 0.75}" fill="none" stroke="#8a877f" stroke-width="1.5" stroke-dasharray="3 2.5"/>` +
  `<path d="M${n / 2} ${n / 2 - n / 7}v${(2 * n) / 7}M${n / 2 - n / 7} ${n / 2}h${(2 * n) / 7}" stroke="#8a877f" stroke-width="1.5" stroke-linecap="round"/></g></svg>`

// Invite a teammate, the one press on the start screen: a warm coffee button
// with a person-and-plus mark in white.
export const INVITE_COFFEE = '#7A4A2A'
export const INVITE_COFFEE_HOVER = '#5E3820'
export const INVITE_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18" width="18" height="18" fill="none" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round">` +
  `<circle cx="7" cy="6" r="3"/><path d="M1.5 15.5c0-3 2.5-5 5.5-5s5.5 2 5.5 5"/><path d="M14.5 5v5M12 7.5h5"/></svg>`
