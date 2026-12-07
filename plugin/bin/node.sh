#!/bin/sh
# Runs one of Coffeehouse's scripts with Node: sh node.sh <script> [args...]
#
# The agent starts the room's server and hooks with the PATH it was opened
# with. Opened from the Dock, that PATH often has no `node` even though the
# person's terminal does (nvm, volta, fnm and the like set it up in the
# shell's profile), and a bare `node` then fails with "ENOENT", which tells
# them nothing. So this finds Node itself: on the PATH first, then where it
# is usually installed. When there is none it can use, it says so in one
# sentence the person can act on.
#
# POSIX sh only: it runs before there is a Node to run anything else.

NEED=18

node=
old=

# Takes a path as the Node to use if it runs and is new enough. Asking the
# program for its version also weeds out a version manager's shim that has
# nothing behind it.
try() {
  [ -n "$1" ] && [ -f "$1" ] && [ -x "$1" ] || return 1
  v=$("$1" --version 2>/dev/null </dev/null) || return 1
  v=${v#v}
  major=${v%%.*}
  case $major in '' | *[!0-9]*) return 1 ;; esac
  if [ "$major" -ge "$NEED" ]; then
    node=$1
    return 0
  fi
  [ -n "$old" ] || old="$v ($1)"
  return 1
}

# The newest version nvm has installed whose number starts with $1 (any, when
# $1 is empty).
nvm_newest() {
  for name in $(ls "$nvm/versions/node" 2>/dev/null | sort -t. -k1.2,1n -k2,2n -k3,3n); do
    case ${1:+$name} in '' | "v$1" | "v$1".*) newest=$name ;; esac
  done
  [ -n "$newest" ] && echo "$nvm/versions/node/$newest/bin/node"
}

# nvm keeps no fixed path to its default: `alias/default` names a version, or
# another alias (lts/* -> lts/jod -> v22.11.0).
nvm_default() {
  nvm=${NVM_DIR:-$HOME/.nvm}
  [ -d "$nvm/versions/node" ] || return 1
  want=
  [ -r "$nvm/alias/default" ] && read -r want <"$nvm/alias/default"
  hops=0
  while [ -n "$want" ] && [ -f "$nvm/alias/$want" ] && [ "$hops" -lt 5 ]; do
    read -r want <"$nvm/alias/$want"
    hops=$((hops + 1))
  done
  want=${want#v}
  case $want in
    [0-9]*) newest= && try "$(nvm_newest "$want")" && return 0 ;;
  esac
  newest= && try "$(nvm_newest "")"
}

find_node() {
  try "$(command -v node 2>/dev/null)" && return 0
  on_path=no
  # Homebrew (Apple silicon, then Intel) and the nodejs.org installer. A test
  # names its own folders here, so it doesn't find the machine's Node.
  dirs=${COFFEEHOUSE_NODE_DIRS-/opt/homebrew/bin:/usr/local/bin}
  old_ifs=$IFS
  IFS=:
  for dir in $dirs; do
    IFS=$old_ifs
    try "$dir/node" && return 0
  done
  IFS=$old_ifs
  [ -n "$HOME" ] || return 1
  nvm_default && return 0
  try "${VOLTA_HOME:-$HOME/.volta}/bin/node" && return 0
  for dir in "$FNM_DIR" "$HOME/.local/share/fnm" "$HOME/Library/Application Support/fnm" "$HOME/.fnm"; do
    [ -n "$dir" ] && try "$dir/aliases/default/bin/node" && return 0
  done
  try "${ASDF_DATA_DIR:-$HOME/.asdf}/shims/node" && return 0
  try "${MISE_DATA_DIR:-$HOME/.local/share/mise}/shims/node" && return 0
  try "$HOME/.nodenv/shims/node" && return 0
  return 1
}

on_path=yes
if find_node; then
  # What the script starts in turn (a wake command, the status line's
  # launcher) names `node` too.
  [ "$on_path" = yes ] || PATH="$(dirname "$node"):$PATH"
  export PATH
  exec "$node" "$@"
fi

# No Node to run with. Name the agent the person has to restart.
agent=$COFFEEHOUSE_AGENT
for arg in "$@"; do
  case $arg in --agent=*) agent=${arg#--agent=} ;; esac
done
case $agent in
  codex) app="Codex" ;;
  grok) app="Grok Build" ;;
  *) app="Claude Code" ;;
esac
brew=
[ "$(uname -s 2>/dev/null)" = Darwin ] && brew=' (or `brew install node`)'
if [ -n "$old" ]; then
  found="found only Node $old"
else
  found="couldn't find it"
fi
message="Coffeehouse needs Node $NEED or later, and $found. Install it from https://nodejs.org$brew, then restart $app."

# The session hook is where the agent shows a person something: a warning for
# them, and a note so the agent can say why when they ask for the room. It
# exits 0 because the agent only reads these from a hook that succeeded.
case "$1 $2" in
  */check-inbox.mjs\ session)
    text=$(printf '%s' "$message" | sed 's/\\/\\\\/g; s/"/\\"/g')
    printf '{"systemMessage":"%s","hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"Coffeehouse is not running in this session. %s If the person asks for anything Coffeehouse does (a /coffeehouse command, the room, a message to a teammate), tell them exactly that, and do not try another way to do it."}}\n' "$text" "$text"
    exit 0
    ;;
esac

# Everywhere else (the room's server, the other hooks, the bar) the sentence
# goes to stderr and the run fails, as a missing `node` always did.
printf '%s\n' "$message" >&2
exit 127
