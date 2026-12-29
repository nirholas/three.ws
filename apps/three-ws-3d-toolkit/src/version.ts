import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// Works from src/ (tests) and dist/ (published): both sit one level below package.json.
export const VERSION: string = (require('../package.json') as { version: string }).version;
