// test() for the Node checks: Vitest's when Vitest runs them, else Node's own test runner, so
// 'node tests/<folder>/<file>.test.ts' works without installing anything.
type Body = () => void | Promise<void>;
const runner = process.env.VITEST ? await import('vitest') : await import('node:test');
export const test = runner.test as unknown as (name: string, body: Body) => void;
