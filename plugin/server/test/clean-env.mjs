// Tests may be run by an agent in a -p run or a scheduled task, whose
// environment says nobody is there (server/src/attended.mjs). The hooks the
// tests start inherit it, so it is dropped first.
delete process.env.CLAUDE_CODE_SESSION_ATTENDED;
delete process.env.CLAUDE_CODE_HOST_SCHEDULED_RUN;
// A review session (src/review-session.mjs) may run them too, and Coffeehouse
// does nothing in one: the hooks and servers the tests start would inherit it.
delete process.env.COFFEEHOUSE_REVIEW_SESSION;
