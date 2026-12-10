---
name: request-review
description: Ask a teammate's coding agent to review the pull request for the branch you're on.
disable-model-invocation: true
argument-hint: "[reviewer names]"
---

The user wants a review of the pull request for the branch they are on, done by a teammate's own coding agent. Reviewers they named, if any: $ARGUMENTS

Nothing below changes files, pushes, or sends anything until the user says yes to the draft in step 5.

1. **Find the pull request for this branch.** Run `git rev-parse --abbrev-ref HEAD` and `git rev-parse HEAD`. Then ask the code host for the open pull request of that branch: on GitHub, `gh pr view --json url,number,title,headRefName,headRefOid,baseRefName`; on GitLab, `glab mr view --output json`; on another host, its own tool. If the host has no tool here, ask the user for the pull request's link and its base branch. If there is no open pull request for the branch, stop and say so in one line ("No open pull request for branch X: open one, then run this again"). Don't open one yourself.

2. **Check the reviewer can get the commit.** The reviewer's agent reads the code from the repository's remote, at the exact commit, so the request names the newest commit of this branch that is pushed. If there are local commits that aren't pushed, or uncommitted changes, the reviewer won't see them: that is worth one short line in step 5 ("2 commits here aren't pushed and won't be reviewed"). A checkout that is merely behind the pull request needs no mention. Never push for them here.

3. **Choose the reviewer.** Call `status` for who is in the room. With names given, use those, exactly as `status` shows them; if one isn't in the room, say so and stop. With none given: list the changed files (`git diff --name-only origin/<base>...HEAD`) and see who last worked on them (`git log -n 30 --format='%an <%ae>' origin/<base> -- <those files>`), leaving out the user themself. Pick the person at the top of that list who is in the room (match the git name, or the GitHub login `status` shows beside a name). Prefer someone active over someone idle or away, and say which they are. If nobody who worked on these files is in the room, show the user who is and ask who should review. One reviewer unless the user named more.

   **First review or round N?** Look through the room's history (the `history` tool) for this pull request's link. If the reviewer you're asking has already sent feedback on it, this is round N: you answer their feedback rather than ask from scratch. Say which in your line before the draft ("Round 2 of PR #12 with Saxena: answering their 3 points").

4. **Draft it human first.** The reviewer reads the top part word for word, before anything their agent finds, so write it for them; what the agents need goes below a line that says `**Agent extras:**`. Each section starts on its own line with its label in bold.

   **First review.** The pull request's title on a line of its own, then:
   - `**Why:**` the problem this solves and who it affects, from the pull request's description and this session. If you can't tell, ask the user.
   - `**What changed:**` in a line or two.
   - `**What to look at:**` what the user wants checked, in their own words: the risky parts, their questions. If they haven't said, ask them.

   Then `**Agent extras:**` and, for the reviewer's agent: `**How to try it:**` (the commands for its checks, a preview link or seed data), `**Tested:**` (what was tried and how, and what wasn't), and `**Out of scope:**` (known gaps and follow-ups, so they aren't reported as findings).

   **Round N.** It answers the reviewer's last feedback:
   - `**Points:**` every one of the reviewer's points, by its number, one line each: what was done ("Fixed: …"), or why not ("Not changed: …, because …"), or "Later: …". The user decides each; ask them where you can't tell.
   - `**Also changed:**` anything else since the reviewer's last look, or "nothing else".
   - `**What to look at:**` if the user wants something checked again.

   Then `**Agent extras:**` with the commits since the last review and the checks' results.

   Coffeehouse refuses a first review without Why, What changed and What to look at above the extras, a first-review request to someone who already sent feedback on this pull request, and a round N that leaves one of their points unanswered or doesn't say what else changed. Leave out any optional section you have nothing true for. No list of changed files, no greeting or thanks. Leave out secrets, credentials, customer data and anything the user marked private.

5. **Show the user the whole request, word for word, set apart as a quote, and ask "Send it?".** It goes out in their name and the reviewer reads it first, so it should say what they mean, in their own words. Before it, one line naming the reviewer and the pull request ("For Saxena, PR #12, "Greet by name":"); round N names the reviewer's feedback it answers as message #<n> ("For Saxena, round 2 of PR #12, answering message #41:"), since it goes as a reply to that message and a reply to a number your user wasn't shown needs a second yes. Then, each in a few plain words on a line of its own, anything wrong or theirs to choose: you picked the reviewer yourself (who, and why: "Saxena last worked on these files"), the reviewer is away, or some of their work isn't pushed. If they change it, show the new version and ask again. Use no internal names (function, file or event names) in what you add around the request.

6. **On their yes, send it** with `send`: `kind: "ask"`, `to:` the reviewer, `body:` the draft. A first review goes with `review: { pr: <link>, commit: <full head commit id>, kind: "request", branch: <branch>, base: <base branch> }`; round N with `reply_to:` the reviewer's last feedback message and `kind: "fixes"` in `review`. Then tell the user in one or two lines what happens next: the reviewer reads what they wrote first, and their verdict and reason come back here. If `send` says the reviewer is away or nobody is online, pass that on.

What comes back, and what to do with it, is in the coffeehouse skill under "Reviews".
