// Questions for the person at the terminal. With no terminal (an agent ran
// the command), there is nobody to ask: callers use flags instead.
import readline from "node:readline";

export function terminalPrompts({ input = process.stdin, output = process.stdout } = {}) {
  const interactive = Boolean(input.isTTY && output.isTTY);
  let rl = null;
  const line = (question) =>
    new Promise((resolve) => {
      rl ??= readline.createInterface({ input, output });
      rl.question(question, (answer) => resolve(answer.trim()));
    });
  return {
    interactive,
    async ask(question, fallback = "") {
      if (!interactive) return fallback;
      const answer = await line(`${question}${fallback ? ` (Enter for ${fallback})` : ""}: `);
      return answer || fallback;
    },
    async confirm(question, yesByDefault = false) {
      if (!interactive) return false;
      const answer = (await line(`${question} ${yesByDefault ? "[Y/n]" : "[y/N]"} `)).toLowerCase();
      return answer ? /^y(es)?$/.test(answer) : yesByDefault;
    },
    close() {
      rl?.close();
      rl = null;
    },
  };
}
