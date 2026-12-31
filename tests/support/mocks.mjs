// Stand-ins for the Cloudflare and sign-in modules, backed by a real local D1 database.
// Kept apart from app.mjs because the routes import these while app.mjs is loading.
import { createRequire, registerHooks } from 'node:module';
import { drizzle } from 'drizzle-orm/d1';

export const OWNER = 'aadyafarms08@gmail.com';
export const ADMIN = 'munitejachowdary@gmail.com';
export const OPERATOR = 'durusandeeps@gmail.com';
export const root = new URL('../../', import.meta.url);

// The D1 engine that Wrangler ships with. Wrangler's own proxy makes one slow call
// per statement, so this small Worker runs a whole batch in one call instead.
const { Miniflare, convertV4MiniflareOptions } = createRequire(createRequire(import.meta.url).resolve('wrangler'))('miniflare');
const engine = new Miniflare(convertV4MiniflareOptions({ modules: true, compatibilityDate: '2026-05-15', d1Databases: ['DB'], script: `export default { async fetch(request, env) {
  const { mode, list } = await request.json();
  try {
    const statements = list.map(({ sql, values }) => values.length ? env.DB.prepare(sql).bind(...values) : env.DB.prepare(sql));
    return Response.json({ value: mode === 'batch' ? await env.DB.batch(statements) : await statements[0][mode]() });
  } catch (error) { return Response.json({ error: error.message }); }
} }` }));
async function run(mode, list) {
  const response = await engine.dispatchFetch('http://d1.test/', { method: 'POST', body: JSON.stringify({ mode, list }) });
  const { value, error } = await response.json();
  if (error) throw new Error(error);
  return value;
}
const statement = (sql, values = []) => ({ sql, values, bind: (...next) => statement(sql, next),
  all: () => run('all', [{ sql, values }]), run: () => run('run', [{ sql, values }]), raw: () => run('raw', [{ sql, values }]),
  first: async () => (await run('first', [{ sql, values }])) });
export const db = { prepare: sql => statement(sql), batch: list => run('batch', list.map(({ sql, values }) => ({ sql, values }))) };
export const env = { DB: db };
export const getDb = () => drizzle(db);
let email = OWNER;
export const signIn = value => { email = value; };
export const getAuthenticatedUser = async () => email ? { email } : null;
export const headers = () => new Headers();
export const close = () => engine.dispose();

registerHooks({
  resolve(specifier, context, next) {
    if (['cloudflare:workers', 'next/headers'].includes(specifier) || /^[./]+\/(db|authenticated-user)$/.test(specifier)) {
      return { url: import.meta.url, shortCircuit: true };
    }
    return next(/^\.[\w./-]*\/[\w-]+$/.test(specifier) ? specifier + '.ts' : specifier, context);
  },
});
