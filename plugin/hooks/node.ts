import type { EngineInterface } from 'claude-code'

type RunInit = Parameters<EngineInterface['process']['run']>[1]

// The launcher found no Node it can use: `message` is what it says to the
// person, what went wrong on the first line and the steps to fix it after.
export class NoNode extends Error {}

const NO_NODE = /^Coffeehouse couldn't start: it needs Node /

// Runs one of the plugin's scripts through scripts/node.sh, which says what to do
// when there is no Node to run it with (not installed, or set up only in the
// terminal's profile and Claude Code was opened from the Dock). Where there
// is no `sh` to run it (Windows outside Git Bash), it runs `node` as it
// always did.
export async function runNode($: EngineInterface, args: string[], init: RunInit) {
  let ran
  try {
    ran = await $.process.run(['sh', `${$.plugin.root}/scripts/node.sh`, ...args], init)
  } catch (err) {
    if (!/ENOENT/.test(err instanceof Error ? err.message : String(err))) throw err
    return await $.process.run(['node', ...args], init)
  }
  const said = ran.stderr.trim()
  if (ran.exitCode === 127 && NO_NODE.test(said)) throw new NoNode(said)
  return ran
}
