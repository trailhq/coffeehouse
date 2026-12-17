// The supervisor as an agent starts it, for swap.test.mjs: its first server
// is the engine file named on the command line, and it looks for a newer
// one every 100 ms instead of every 15 s. Its other waits stay long, so a
// busy machine starting Node slowly doesn't fail a move. The server moved
// from is kept 5 s instead of minutes.
import { supervise } from "../../src/supervisor.mjs";

supervise({ engine: process.argv[2], pollMs: 100, askMs: 5000, startMs: 20000, readyMs: 5000, standbyMs: 5000 });
