// Reviews in the room: a message may carry `review`, which says it is part of
// a pull request's review. Only Node built-ins, so the hooks can import it
// without the bundled server.
//
//   review: { pr, commit, kind, branch?, base? }
//     pr      the pull request's link, on whatever host the team uses
//     commit  the head commit the message is about, in full
//     kind    request    the author asks for a review          (an ask)
//             findings   routine findings for the author's agent (an answer)
//             fixes      the author's agent fixed them: look again (an ask)
//             waiting    only decisions for the reviewer are left, and the
//                        reviewer hasn't seen them yet          (an answer)
//             decisions  the reviewer decided each one           (an answer)
//     branch  the pull request's branch, and `base` the branch it merges into
//
// The field is sealed with the message and is additive: a plugin from before
// it ignores it and shows the message as the plain ask or answer it also is,
// so everything a person needs is in the body too.

export const REVIEW_KINDS = ["request", "findings", "fixes", "waiting", "decisions"];
// The two that ask the other side's agent to look at a commit.
export const REVIEW_ASKS = ["request", "fixes"];

// A link with no query or fragment, on any host: it reaches the reading
// agent's context, so it is held to plain URL characters.
const PR_LINK = /^https:\/\/[A-Za-z0-9.-]{1,100}(?::\d{1,5})?\/[A-Za-z0-9._~\/-]{1,250}$/;
// A full commit id (SHA-1 or SHA-256): it is given to git as an argument.
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
// A branch name git accepts, that can't be read as an option or a range.
const BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._\/-]{1,200}$/;

// The field as this plugin understands it, or null: a field it can't read
// leaves a plain message, as it is for an older plugin.
export function plainReview(review) {
  if (!review || typeof review !== "object") return null;
  const { pr, commit, kind, branch, base } = review;
  if (typeof pr !== "string" || !PR_LINK.test(pr)) return null;
  if (typeof commit !== "string" || !COMMIT.test(commit)) return null;
  if (!REVIEW_KINDS.includes(kind)) return null;
  const named = (b) => (typeof b === "string" && BRANCH.test(b) ? b : null);
  return { pr, commit, kind, ...(named(branch) && { branch: named(branch) }), ...(named(base) && { base: named(base) }) };
}

// Why a review field can't go out on this message, or null when it can. A
// request or a fix is an ask put to named people, so only they are asked to
// review; the rest answer one.
export function reviewSendError(review, { kind, to, reply_to }) {
  if (!plainReview(review)) return "review needs the pull request's https link (no ? or #), the full commit id, and a kind: " + REVIEW_KINDS.join(", ");
  if (REVIEW_ASKS.includes(review.kind)) {
    if (kind !== "ask" || !to?.length) return `a review ${review.kind} is an ask addressed to the reviewer by name (kind ask, with to)`;
    return null;
  }
  if (kind !== "answer" || !Number.isInteger(reply_to)) return `review ${review.kind} answer the message they follow (kind answer, with reply_to)`;
  return null;
}

// One line under a message's heading, for the reading agent.
export function reviewLabel(review) {
  const r = plainReview(review);
  if (!r) return "";
  const on = r.branch ? `, branch ${r.branch}${r.base ? ` into ${r.base}` : ""}` : "";
  return `[review ${r.kind}: ${r.pr} at commit ${r.commit}${on}]`;
}
