// What the terminal may lack, with why. Read by surface-parity.test.tsx
// (appOnly and gap, per pane) and by plugin/server/test/surface-coverage.test.mjs
// (desktopOnlyTests). The object below is plain JSON, so Node reads it too:
// keep keys quoted, no comments or trailing commas inside it.
//
// appOnly: allowed for good. Only presentation (pictures, hover, cards) or a
//   link only the desktop app can open. Never an action a person needs.
// gap: a terminal way that is missing today. A later change adds it and
//   removes the entry; nothing new is ever added here.
// `action` is a pattern for the action's id (the Button's key less `~N`, an
//   Input as `input:<key>`), matched whole; `screens`, if given, limits it to
//   those screens of surface-parity.test.tsx.
// desktopOnlyTests: pane tests that mount only on 'desktop', by file and
//   name. Today's are listed; a new one needs a reason it can't run in the
//   terminal too.
export default {
  "house-next": {
    "appOnly": [
      { "action": "mv-.+-chat", "reason": "Open the chat working on it: a claude:// link to another chat, which only the desktop app can open." },
      { "action": "look-toggle", "reason": "Your character: the picker is pictures of you, and the terminal draws initials, never characters." }
    ],
    "gap": [
      { "action": "invite-top|visit-top", "reason": "+ Invite and Visit your coffeehouse sit in the top row on desktop; the terminal has them only under Settings, a press further." },
      { "action": "mv-.+-t-re", "reason": "Reply on a For you or Waiting on row is on its hover bar; the terminal has to open the item first." },
      { "action": "mv-.+-t-seen", "reason": "On it on a For you row is on its hover bar only; the terminal has no On it for it." },
      { "action": "mv-.+-t-done", "reason": "Done on a For you row, and Done (stop waiting) on a Waiting on row, are on the hover bar only." },
      { "action": "mv-.+-t-nudge", "reason": "Nudge on a Waiting on row is on the hover bar only." },
      { "action": "pc-.+-ping", "reason": "Ask from a face in Here's what's up; the terminal opens the person, then Ask, a press further." },
      { "action": "pc-Shrish", "reason": "Your own face in Here's what's up opens your page; the terminal's line of names leaves you out." },
      { "action": "msg-bar-seen", "reason": "On it on an opened message or item is on the hover bar only; the terminal has it only on a message for you without Whose move." },
      { "action": "msg-bar-draft", "reason": "Draft on an opened message is on the hover bar only; the terminal has it only on an opened For you ask." },
      { "action": "msg-bar-done", "screens": ["message not for you, opened"], "reason": "Done on an opened message that isn't for you is on the hover bar only." },
      { "action": "msg-bar-nudge|msg-bar-stop", "reason": "Nudge and Done (stop waiting) on an opened Waiting on item are on the hover bar only: the terminal shows Back and the box." },
      { "action": "re-\\d+-bar-(done|seen)", "reason": "On it and Done on a reply in an opened thread are on the hover bar only." },
      { "action": "tl-\\d+-(re|draft|seen|done)", "reason": "Reply, Draft, On it and Done on a timeline message are on the hover bar; the terminal has Reply, Draft and Done under messages for you only, and On it nowhere." },
      { "action": "pr-\\d+-(re|draft|seen|done)", "reason": "Reply, Draft, On it and Done on a message in a person's page are on the hover bar only." },
      { "action": "p-.+-ask", "screens": ["who's here"], "reason": "Ask on each row of Who's here; the terminal has Ask on the person's page, a press further." }
    ]
  },
  "room": {
    "appOnly": [],
    "gap": [
      { "action": "reply-\\d+|t-(seen|done)-\\d+", "reason": "Reply, On it and Mark done on a feed message are on the hover toolbar only; the terminal's feed rows have no actions." }
    ]
  },
  "desktopOnlyTests": [
    {
      "file": "house.test.tsx",
      "test": "/house opens this pane, the earlier one is /house-classic, and the app opens it by itself in a room",
      "reason": "The app opens the pane by itself; the terminal's side, opened with /house, is its own test."
    },
    {
      "file": "house.test.tsx",
      "test": "the room is a timeline: rooms as pills, oldest message first, what needs you on it once",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "what went out without asking is listed at home under Sent for you, and nothing is drawn when there is none",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "with nothing sent, there is no Sent for you",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "with Whose move, the coffeehouse is home: what is happening, your moves, what waits, what closed, then the rooms",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "For you says what's been done about an ask, and your Claude's chat for it opens with a press",
      "reason": "The chat opens by a claude:// link only the desktop app can open; what was done is not yet checked on terminal."
    },
    {
      "file": "house.test.tsx",
      "test": "every screen opens from the room in one press and goes back to it",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "Who's here nests agents under their owner, and New agent starts the sentence in the chat",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a For you item you reply to stays, marked replied, until you leave home",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a reply box left open closes when the pane opens again",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "Done on a Waiting on item hides it on this computer, sends nothing, and holds next time",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a Waiting on item stopped before stays hidden as the pane opens",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "the message box sends what was typed: to the room, as a reply, and as an ask",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a reply Claude already drafted shows whole and goes on Send",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a new room is made from its sheet; a bad name is refused before the server",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "Add people adds a teammate by name, and main only invites",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "Settings picks how faces look, initials or the café characters, and keeps it",
      "reason": "Checks the faces' pictures, which only the app draws."
    },
    {
      "file": "house.test.tsx",
      "test": "a face style kept from before is used as the pane opens",
      "reason": "Checks the faces' pictures, which only the app draws."
    },
    {
      "file": "house.test.tsx",
      "test": "with Characters on, Settings lets you pick your own character, kept and undone with Reset",
      "reason": "The character picker is pictures, drawn only in the app."
    },
    {
      "file": "house.test.tsx",
      "test": "the name in the top row switches coffeehouse, with a dot when something is for you in the others; ▾ stays rooms",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "no dot beside the name when nothing is for you in the other coffeehouses",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "picking another coffeehouse switches the whole pane to it; Claude and this folder stay in their own",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a coffeehouse that can no longer be shown says why, and the pane stays on this folder",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "with no other coffeehouse, or an older script, the top row is as it was: no switcher and no banner",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "How to use opens from the top row: a welcome, the ways teams use Coffeehouse, Try it starts the draft in the chat, and it ends on privacy and control",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "the guide's moments go to the counts: the guide opened from ?, and a Try it",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "the guide is this folder's coffeehouse's: while another is on screen, ? isn't there to draft for the wrong one",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a shared session's coffeehouse can be closed from the pane, and the pane goes back to this folder's",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "a coffeehouse that is no shared session offers no Close shared session",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "house.test.tsx",
      "test": "your own message you wait on someone for gets Nudge and Done on its hover bar",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "a long message takes two rows in the feed, says how much is left, and opens whole",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "a pressed control is drawn again under a new key, so redraws never pull the window back to it",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "a message of two rows shows whole, with no Read more; one row more is clipped",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "Reply names the message by its number and never copies the teammate's words",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "the feed says so when the room has said nothing yet",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "the room stays where it was found when the session moves to another folder",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "On it and Done on a message in the feed react to that message, never to my own",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "the room's messages are the feed, each naming who it went to, with You for me",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "a plain /house-classic opens at the room, clipped and at the first five",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "in a room, the bar's button opens the room pane",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "outside a room, /house lists your rooms and the ones your repos publish, and Join joins with one press",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "outside a room, the pane reads the rooms from the folder the session moved to, after the turn or /cd",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "a room of one in a repo that publishes none is offered to the repo, once",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "a room listed for its repo with whom to ask can be taken off the list from the pane",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "a room of several listed for its repo says so in a line, with the way to take it off",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "no share card in a private room: its invites are one-time and never go in the repo",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "a coffeehouse of one: Rooms with main and New room, then Messages, then IN THIS ROOM with your seat and the invite under it: the labelled code and Copy invite",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "a private coffeehouse's invite is for one person: the pane says so, and each press makes another",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "in the desktop app Review this PR fills the box with a new-chat ask and sends nothing",
      "reason": "A new chat is something only the desktop app opens; the terminal's review ask is its own test."
    },
    {
      "file": "room.test.tsx",
      "test": "Café starts the café for this room on a free port, ending with this Claude Code, and opens it in the browser through the file it names, never the key",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "Café says why when the café can't start",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "Café gives the address to open by hand when the system can't open a browser",
      "reason": "not yet covered on terminal"
    },
    {
      "file": "room.test.tsx",
      "test": "Café is not offered ${where}, where the café would start on a machine the browser can't reach",
      "reason": "not yet covered on terminal"
    }
  ]
}
