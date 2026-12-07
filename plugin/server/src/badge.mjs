// A person's badge in the room pane: their initials on their colour, the
// same on every teammate's screen. Like Linear, Slack or GitHub without a
// picture: the colour is a hash into a fixed palette, so it is stable, not
// unique, and the initials and name tell two people of one colour apart.
// Worked out here, once, by check-inbox for every row the pane draws, so a
// person is one colour everywhere on a screen.

// Each carries white initials at 4.5:1 or better (WCAG AA), in light and
// dark themes and in a terminal; a test holds every colour to it.
export const PALETTE = [
  "#D73644", "#C05422", "#9F691B", "#27844C", "#12817B", "#1D74D5",
  "#4C5FD5", "#7E4CC2", "#C2408E", "#9A6B45", "#5A6B7D", "#0D7E9A",
];

// The relay's rule for one name (relay/src/protocol.js, held to it by a
// test): "Sam", "sam" and "5am" are one name in a room, so one colour.
export function nameSkeleton(name) {
  return String(name)
    .toLowerCase()
    .replace(/[ .'_-]/g, "")
    .replace(/rn/g, "m")
    .replace(/vv/g, "w")
    .replace(/[1i|]/g, "l")
    .replace(/0/g, "o")
    .replace(/5/g, "s");
}

// FNV-1a, 32 bits: small, and spreads short strings well.
function fnv1a(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

// A person's colour: from their sign-in when the relay vouches for one
// (`login`, an account at the identity provider the relay uses, today
// GitHub), so two names signed in to one account share it and a name taken
// over later doesn't take theirs; else from their name's skeleton.
export function colourOf(name, login = null) {
  const key = login ? `account:${String(login).toLowerCase()}` : `name:${nameSkeleton(name)}`;
  return PALETTE[fnv1a(key) % PALETTE.length];
}

// "Karthik Ravi" → "KR", "Prats - Grok" → "PG", "Prats" → "PR", "5am" → "5A".
// Names are ASCII (the relay allows nothing else), so every letter draws.
export function initialsOf(name) {
  const words = String(name).split(/[\s.'_-]+/).filter(Boolean);
  const letters = words.length >= 2 ? `${words[0][0]}${words[1][0]}` : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase().replace(/[^A-Z0-9]/g, "") || "?";
}

// What the pane needs to draw one person's badge.
export function badgeOf(name, login = null) {
  return { colour: colourOf(name, login), initials: initialsOf(name) };
}
