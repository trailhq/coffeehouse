// The agent accounts on this machine (the Claude, ChatGPT or Grok account
// behind each coding agent), so a room can keep out someone it removed when
// they come back from a new folder or machine signed in to the same account.
//
// Only the account's id is read, from each agent's own file, and it leaves
// the machine only as a hash made for one room (agentHashes): the relay sees
// no id, email or token, and can't match a person across rooms. These files
// aren't documented for other programs, so anything missing or unexpected
// counts as no account. The hashes are self-reported: they keep out someone
// rejoining casually, not someone who changes their plugin.

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const usable = (id) => (typeof id === "string" && id.length > 0 && id.length <= 200 ? id : null);

// Claude Code: the signed-in account's id in its config file.
function claudeAccount(env, home) {
  const dir = env.CLAUDE_CONFIG_DIR || home;
  return usable(readJson(path.join(dir, ".claude.json"))?.oauthAccount?.accountUuid);
}

// Codex: the ChatGPT user in the id token's claims. Not tokens.account_id,
// which is the workspace, shared by everyone in it.
function codexAccount(env, home) {
  const token = readJson(path.join(env.CODEX_HOME || path.join(home, ".codex"), "auth.json"))?.tokens?.id_token;
  if (typeof token !== "string") return null;
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    return usable(claims?.["https://api.openai.com/auth"]?.chatgpt_user_id);
  } catch {
    return null;
  }
}

// Grok Build: the user of its signed-in session.
function grokAccount(env, home) {
  return usable(readJson(path.join(env.GROK_HOME || path.join(home, ".grok"), "auth.json"))?.["cursor::session"]?.user_id);
}

const READERS = [
  ["claude", claudeAccount],
  ["codex", codexAccount],
  ["grok", grokAccount],
];

export function agentAccounts(env = process.env) {
  const home = env.HOME || os.homedir();
  const found = [];
  for (const [agent, read] of READERS) {
    let id = null;
    try {
      id = read(env, home);
    } catch {
      // Never worth failing a connection for.
    }
    if (id) found.push({ agent, id });
  }
  return found;
}

// Each account as the relay gets it: SHA-256 of the room, the agent and the
// id, so the same account gives a different hash in every room.
export function agentHashes(roomId, accounts) {
  return accounts.map(({ agent, id }) => createHash("sha256").update(`coffeehouse-agent-v1\n${roomId}\n${agent}\n${id}`).digest("base64url"));
}
