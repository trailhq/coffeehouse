// Which coding agent is on the other end of the server, and what it can do.
//
// The server runs the same in every agent: Claude Code, Codex, Cursor or any
// MCP client. An agent that can do more says so through its adapter's
// configuration, never by the server guessing from its name:
//
//   COFFEEHOUSE_CLIENT_FEATURES=commands,wake
//     commands     it has the /coffeehouse:… slash commands, so help can name them
//     wake         an idle session can be woken when a message arrives, which
//                  answering without the person (auto-answer) and following
//                  every message both rely on
//     server-wake  the server does the waking, with the agent's
//                  COFFEEHOUSE_WAKE_COMMAND (see wake.mjs); without it the
//                  agent wakes itself, as Claude Code's module does
//
// With nothing declared, the server assumes a plain MCP client: help is in
// plain words, and nothing that needs a wake is offered.

const KNOWN = ["commands", "wake", "server-wake"];

export function clientFeatures(env = process.env) {
  const declared = String(env?.COFFEEHOUSE_CLIENT_FEATURES ?? "")
    .split(",")
    .map((f) => f.trim())
    .filter((f) => KNOWN.includes(f));
  return { commands: declared.includes("commands"), wake: declared.includes("wake"), serverWake: declared.includes("server-wake") };
}

// "/coffeehouse:<command>" where the client has slash commands, else the
// same thing in words ("ask to start a room").
export function hint(features, command, words) {
  return features?.commands ? `/coffeehouse:${command}` : words;
}

// A client as the MCP handshake names it, kept only as plain short text: it
// is sealed into messages and reaches teammates' sessions.
const PLAIN = /^[A-Za-z0-9 ._@/+-]{1,40}$/;

export function plainClient(client) {
  if (!client || typeof client !== "object" || typeof client.name !== "string" || !PLAIN.test(client.name)) return null;
  const version = typeof client.version === "string" && PLAIN.test(client.version) ? client.version : null;
  return { name: client.name, version };
}

// The agent a message came from, for "Priya's Codex". Messages from before
// senders said came from Claude Code, the only client then.
export function agentName(client) {
  if (!client) return "Claude";
  const name = String(client.name ?? "");
  if (/claude/i.test(name)) return "Claude";
  if (/codex/i.test(name)) return "Codex";
  if (/cursor|grok/i.test(name)) return "Cursor";
  return "agent";
}

export function messageLabel(message) {
  return `${message.from}'s ${agentName(message.client)}`;
}

// A recipient as an agent may write it: the label it sees on messages
// ("Alex's Codex") instead of the name. It goes to that person when they
// are known in the room and nobody has the label itself as a name; anything
// else is left as written, so the sender is warned about an unknown name.
const LABEL = /^(.+)'s (?:Claude|Codex|Cursor|agent)$/;

export function recipientName(name, known) {
  if (known.has(name)) return name;
  const person = LABEL.exec(name)?.[1];
  return person && known.has(person) ? person : name;
}

// What a teammate receives to join: install steps for whatever agent they
// use, then the invite. The link comes from the package's own metadata, so
// another team's build points to its own instructions.
export function inviteText(invite, { repository = null } = {}) {
  const home = /^https:\/\/[^\s"'<>]+$/.test(repository ?? "") ? repository.replace(/\.git$/, "").replace(/\/$/, "") : null;
  return [
    "Join my coffeehouse so our coding agents can share notes as we work.",
    home ? `1. Install Coffeehouse in your coding agent: ${home}#quickstart` : "1. Install Coffeehouse in your coding agent (Claude Code, Codex, Cursor or another).",
    "2. Ask your agent to join with this invite (in Claude Code: /coffeehouse:join followed by the invite):",
    invite,
  ].join("\n");
}
