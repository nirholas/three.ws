#!/usr/bin/env node
// Node 22.18 and later run TypeScript directly, so the CLI needs no build step.
const { main } = await import('../src/cli/main.ts');

try {
	process.exitCode = await main(process.argv.slice(2));
} catch (err) {
	console.error(`agent-evals: ${err instanceof Error ? err.message : String(err)}`);
	process.exitCode = 1;
}
