// What to tell the person when there is no Node to run the plugin's scripts
// with (not installed, or set up only in the terminal's profile and Claude
// Code was opened from the Dock). Each hooks file runs `node` itself
// (runNode in statusline.ts and room.tsx), since the plugin directory refuses
// $ passed to another file's function; what they share, which needs no $, is
// here.

// No Node the plugin can use: `message` is what to say to the person, what
// went wrong on the first line and the steps to fix it after.
export class NoNode extends Error {}

// The hooks module runs `node` itself, by name: the plugin directory refuses
// a mod that starts a shell, so it doesn't go through scripts/node.sh. These
// give the same steps node.sh gives when there is no Node it can use.
export const NEED_NODE = 18

// What to tell the person: `version` is the Node that was found when it is
// too old, or null when there is none.
export function noNodeMessage(version: string | null): string {
  const install = 'with `brew install node` on a Mac, or from https://nodejs.org'
  return version
    ? `Coffeehouse couldn't start: it needs Node ${NEED_NODE} or later, and Claude Code found Node ${version}.
To fix it:
1. In a terminal, run \`node --version\`.
2. If it prints a version older than ${NEED_NODE}, install a newer Node ${install}.
3. If it prints ${NEED_NODE} or later, your terminal has a newer Node than Claude Code sees. Start Claude Code from that terminal with \`claude\`.
4. Restart Claude Code and run /coffeehouse:start again.`
    : `Coffeehouse couldn't start: it needs Node ${NEED_NODE} or later and couldn't find it.
To fix it:
1. In a terminal, run \`node --version\`.
2. If it says "command not found", install Node ${install}.
3. If it prints a version, Node is only set up in your terminal. Start Claude Code from that terminal with \`claude\`.
4. Restart Claude Code and run /coffeehouse:start again.`
}

// A run of `node` that couldn't start because there is none on the PATH.
export function missingNode(err: unknown): NoNode | undefined {
  return /ENOENT/.test(err instanceof Error ? err.message : String(err)) ? new NoNode(noNodeMessage(null)) : undefined
}

// `node --version`'s output, when it names a Node older than the plugin
// needs: that version, else null.
export function oldNode(said: string): string | null {
  const version = said.trim().replace(/^v/, '')
  const major = Number(version.split('.')[0])
  return Number.isInteger(major) && major > 0 && major < NEED_NODE ? version : null
}
