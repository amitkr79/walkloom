import { createInterface } from 'node:readline/promises';

/**
 * Interactive prompts behind an interface, so commands stay testable: tests
 * pass a scripted prompter, a TTY gets a readline one, and CI (no TTY) gets
 * none and falls back to flags and defaults.
 */
export interface Prompter {
  text(question: string, fallback?: string): Promise<string>;
  select<T extends string>(question: string, choices: readonly T[], fallback?: T): Promise<T>;
  confirm(question: string, fallback?: boolean): Promise<boolean>;
  close(): void;
}

/** Numbered choices work in every terminal, unlike raw-mode arrow menus. */
export function createPrompter(
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): Prompter {
  const rl = createInterface({ input, output });
  return {
    async text(question, fallback) {
      const answer = (await rl.question(`${question}${fallback ? ` (${fallback})` : ''}: `)).trim();
      return answer || fallback || '';
    },
    async select(question, choices, fallback) {
      const lines = choices.map((c, i) => `  ${i + 1}) ${c}${c === fallback ? ' (default)' : ''}`);
      output.write(`${question}\n${lines.join('\n')}\n`);
      for (;;) {
        const answer = (await rl.question('> ')).trim();
        if (!answer && fallback) return fallback;
        const n = Number(answer);
        if (Number.isInteger(n) && n >= 1 && n <= choices.length) return choices[n - 1]!;
        const named = choices.find((c) => c.toLowerCase() === answer.toLowerCase());
        if (named) return named;
        output.write(`Choose 1-${choices.length}.\n`);
      }
    },
    async confirm(question, fallback = true) {
      const answer = (await rl.question(`${question} ${fallback ? '[Y/n]' : '[y/N]'} `))
        .trim()
        .toLowerCase();
      return answer ? answer.startsWith('y') : fallback;
    },
    close: () => rl.close(),
  };
}

/** A prompter only when both ends are a terminal; null in CI and pipes. */
export function terminalPrompter(): Prompter | null {
  return process.stdin.isTTY && process.stdout.isTTY ? createPrompter() : null;
}
