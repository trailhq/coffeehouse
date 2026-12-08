import type { EngineInterface } from 'claude-code'

type RunInit = Parameters<EngineInterface['process']['run']>[1]
type Ran = Awaited<ReturnType<EngineInterface['process']['run']>>

// The launcher found no Node it can use: `message` is what it says to the
// person, what went wrong on the first line and the steps to fix it after.
export class NoNode extends Error {}

const NO_NODE = /^Coffeehouse couldn't start: it needs Node /

// The plugin's own folder is gone, and there is no copy of its scripts to
// run instead. The desktop app removes the old version's folder when it
// installs a new one, while a session that was already open still runs the
// old version. A session started before its mods kept a copy (see
// plugin-copy.mjs) has to be started again.
export class PluginGone extends Error {
  constructor() {
    super('Coffeehouse was updated while this session was open. Start a new session to load the new version.')
  }
}

// The run failed because a file under `root` isn't there: `sh` couldn't open
// the launcher, or Node couldn't find the script. Both name the path.
function missingUnder(ran: Ran, root: string): boolean {
  return ran.exitCode !== 0 && ran.stderr.includes(root) && /No such file|cannot open|not found|Cannot find module/i.test(ran.stderr)
}

// Runs one of the scripts under `root` through its scripts/node.sh, which
// says what to do when there is no Node to run it with (not installed, or
// set up only in the terminal's profile and Claude Code was opened from the
// Dock). Where there is no `sh` to run it (Windows outside Git Bash), it runs
// `node` as it always did.
async function launch($: EngineInterface, root: string, args: string[], init: RunInit): Promise<Ran> {
  let ran
  try {
    ran = await $.process.run(['sh', `${root}/scripts/node.sh`, ...args], init)
  } catch (err) {
    if (!/ENOENT/.test(err instanceof Error ? err.message : String(err))) throw err
    ran = await $.process.run(['node', ...args], init)
  }
  const said = ran.stderr.trim()
  if (ran.exitCode === 127 && NO_NODE.test(said)) throw new NoNode(said)
  if (missingUnder(ran, root)) throw new PluginGone()
  return ran
}

// This module's copy of the scripts it runs, asked for once, after its first
// run from the plugin's folder: null when it couldn't be made.
let kept: Promise<string | null> | undefined

async function keepCopy($: EngineInterface, root: string): Promise<string | null> {
  try {
    const ran = await launch($, root, [`${root}/hooks/check-inbox.mjs`, 'keep-copy'], { timeoutMs: 10_000 })
    const dir = ran.exitCode === 0 ? (JSON.parse(ran.stdout) as { dir?: unknown }).dir : null
    return typeof dir === 'string' && dir ? dir : null
  } catch {
    return null
  }
}

// Runs one of the plugin's scripts. Once the plugin's folder is gone (the app
// installed a new version under this session), it runs the same script from
// the copy, so the room pane and the status line go on working.
export async function runNode($: EngineInterface, args: string[], init: RunInit): Promise<Ran> {
  const root = $.plugin.root
  try {
    const ran = await launch($, root, args, init)
    kept ??= keepCopy($, root)
    return ran
  } catch (err) {
    const copy = err instanceof PluginGone && kept ? await kept : null
    if (!copy) throw err
    return await launch($, copy, args.map(a => (a.startsWith(`${root}/`) ? copy + a.slice(root.length) : a)), init)
  }
}
