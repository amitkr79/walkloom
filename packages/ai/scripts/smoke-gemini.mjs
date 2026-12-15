// Live smoke test against the real Gemini API (costs a fraction of a cent).
// Usage: set GEMINI_API_KEY in your environment, then
//   pnpm --filter @walkloom/ai build && pnpm --filter @walkloom/ai smoke:gemini
// Optional: GEMINI_MODEL=gemini-4-hydrogen to try another model.
import { GeminiProvider } from '../dist/index.js';

if (!process.env.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY is not set. Set it in your shell; never commit it.');
  process.exit(1);
}

const provider = new GeminiProvider(
  process.env.GEMINI_MODEL ? { model: process.env.GEMINI_MODEL } : {},
);

const dom = JSON.stringify({
  page: 'Acme dashboard',
  elements: [
    { tag: 'button', text: 'New project', attrs: { 'data-tour': 'new-project' } },
    { tag: 'input', attrs: { placeholder: 'Search projects', 'data-testid': 'search' } },
    { tag: 'a', text: 'Billing', attrs: { id: 'billing-link', href: '/billing' } },
  ],
});

let failures = 0;
async function check(name, fn, validate) {
  const started = Date.now();
  try {
    const result = await fn();
    const problem = validate(result);
    console.log(
      `${problem ? 'FAIL' : 'ok  '} ${name} (${Date.now() - started}ms)`,
      JSON.stringify(result),
    );
    if (problem) {
      console.log(`     -> ${problem}`);
      failures++;
    }
  } catch (error) {
    failures++;
    console.log(`FAIL ${name}: ${error?.name ?? 'Error'}: ${error?.message ?? error}`);
  }
}

await check(
  'generateContent',
  () =>
    provider.generateContent({
      elementDescription: 'button labeled "New project"',
      tone: 'friendly',
    }),
  (r) =>
    typeof r.title === 'string' && r.title && typeof r.content === 'string'
      ? null
      : 'missing title/content',
);

await check(
  'findElement',
  () => provider.findElement('the button that creates a new project', dom),
  (r) =>
    typeof r.selector === 'string' && r.selector.includes('new-project') && r.confidence >= 0.5
      ? null
      : `expected a selector for data-tour="new-project" with confidence >= 0.5`,
);

await check(
  'generateTour',
  () => provider.generateTour('Show a new user how to create a project and find billing', dom),
  (steps) => (Array.isArray(steps) && steps.length >= 2 ? null : 'expected at least 2 steps'),
);

const usage = provider.getUsage();
console.log(
  `\nmodel ${provider['config']?.model ?? 'default'} · ${usage.callCount} calls · ` +
    `${usage.inputTokens} in / ${usage.outputTokens} out tokens · ~$${usage.totalCost.toFixed(5)}`,
);
process.exit(failures ? 1 : 0);
