// Runs the Worker's own code against an in-memory SQLite database standing in for D1.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createHash, timingSafeEqual } = require('node:crypto');
const lists = require('../worker/lists.json');

crypto.subtle.timingSafeEqual ??= (a, b) => timingSafeEqual(Buffer.from(a), Buffer.from(b));
let person = true;
globalThis.fetch = async () => Response.json({ success: person });

function d1() {
  const db = new DatabaseSync(':memory:');
  const dir = path.join(__dirname, '../migrations');
  for (const f of fs.readdirSync(dir).sort()) db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  const prepare = (sql, args = []) => {
    const all = () => db.prepare(sql).all(...(/\?\d/.test(sql) ? [Object.fromEntries(args.map((a, i) => [String(i + 1), a]))] : args));
    return { bind: (...a) => prepare(sql, a), run: async () => all(), all: async () => ({ results: all() }), first: async (c) => { const r = all()[0] ?? null; return c ? r?.[c] ?? null : r; } };
  };
  return { prepare, batch: async (s) => { for (const x of s) await x.run(); }, raw: db };
}
const KEY = createHash('sha256').update('test only').digest('hex');
async function setup() {
  const { default: worker } = await import('../worker/index.mjs');
  const env = { DB: d1(), N8N_KEY: KEY, TURNSTILE_SECRET: 'x', TURNSTILE_SITE_KEY: 'x' };
  const call = async (method, p, body, headers = {}) => {
    const res = await worker.fetch(new Request(`https://demo.test/api/${p}`, { method, headers, body: body && JSON.stringify(body) }), env);
    return { status: res.status, body: await res.json(), headers: res.headers };
  };
  return { env, call, n8n: async (p, body) => (await call('POST', `n8n/${p}`, body ?? {}, { 'x-n8n-key': KEY })).body };
}
const approve = (n, scenario = 'none') => ({ list: 'a', scenario, turnstile: 'ok', approved: Object.entries(lists.a.groups).slice(0, n).map(([group, members]) => ({ group, members })) });

test('n8n’s side needs the key', async () => {
  const { call } = await setup();
  assert.equal((await call('POST', 'n8n/claim')).status, 401);
  assert.equal((await call('POST', 'n8n/claim', {}, { 'x-n8n-key': 'wrong' })).status, 401);
  assert.equal((await call('POST', 'n8n/claim', {}, { 'x-n8n-key': '' })).status, 401);
});

test('visitors can only send choices that fit the list', async () => {
  const { call } = await setup();
  const bad = async (change, code = 400) => assert.equal((await call('POST', 'jobs', { ...approve(1), ...change })).status, code);
  await bad({ list: '__proto__' });
  await bad({ scenario: 'drop' });
  await bad({ approved: [] });
  await bad({ approved: [{ group: 'demo-a-001', members: ['demo-a-001', 'demo-b-001'] }] });
  await bad({ approved: [null] });
  await bad({ turnstile: '' }, 403);
  person = false; await bad({}, 403); person = true;
  assert.equal((await call('POST', 'jobs', approve(1), { origin: 'https://elsewhere.test' })).status, 403);
});

test('a value the records don’t hold is ignored', async () => {
  const { env, call } = await setup();
  const body = approve(1);
  body.approved[0].picks = { email: 'someone@real.com', phone: '+201234567890', nonsense: 1 };
  assert.equal((await call('POST', 'jobs', body)).status, 201);
  assert.ok(!env.DB.raw.prepare('SELECT data FROM items').get().data.includes('someone@real.com'));
});

test('stop, restart, finish: the person in flight is offered again and nobody else is', async () => {
  const { call, n8n } = await setup();
  const { id } = (await call('POST', 'jobs', approve(4, 'stop'))).body;
  const { job } = await n8n('claim');
  assert.equal(job.id, id);
  assert.equal(job.needs_reset, true);
  assert.equal((await n8n('claim')).job, null, 'one job at a time');
  await n8n('event', { job: id, type: 'reset', text: 'reset' });
  const seen = [];
  for (;;) {
    const n = await n8n('next', { job: id });
    seen.push(n.item.seq);
    if (n.stop_after) { await n8n('event', { job: id, type: 'stop', text: 'stopped' }); break; }
    await n8n('event', { job: id, type: 'item', seq: n.item.seq, status: 'done', text: 'ok' });
  }
  assert.deepEqual(seen, [1, 2]);
  assert.equal((await call('GET', `jobs/${id}`)).body.status, 'stopped');
  assert.equal((await call('POST', `jobs/${id}/undo`, {})).status, 409, 'no undo halfway');
  assert.equal((await call('POST', `jobs/${id}/restart`)).status, 200);
  assert.equal((await n8n('claim')).job.needs_reset, false, 'a restart never resets the list');
  for (;;) {
    const n = await n8n('next', { job: id });
    if (!n.item) break;
    assert.equal(n.stop_after, false);
    seen.push(n.item.seq);
    await n8n('event', { job: id, type: 'item', seq: n.item.seq, status: 'done', text: 'ok' });
  }
  assert.deepEqual(seen, [1, 2, 2, 3, 4]);
  await n8n('event', { job: id, type: 'finish' });
  assert.equal((await call('GET', `jobs/${id}`)).body.status, 'done');
});

test('undo swaps old and new, runs once, and is refused after a newer run', async () => {
  const { env, call, n8n } = await setup();
  const runAll = async (body) => {
    const { id } = (await call('POST', 'jobs', body)).body;
    await n8n('claim');
    for (let n; (n = await n8n('next', { job: id })).item;) await n8n('event', { job: id, type: 'item', seq: n.item.seq, status: 'done', text: 'ok' });
    await n8n('event', { job: id, type: 'finish' });
    return id;
  };
  const first = await runAll(approve(2));
  env.DB.raw.prepare(`UPDATE jobs SET created_at = '2026-12-16T00:00:00.000Z' WHERE id = ?`).run(first);
  const file = (await call('GET', `jobs/${first}/undo.json`)).body;
  assert.equal(file.people.length, 2);
  await runAll(approve(1));
  assert.equal((await call('POST', `jobs/${first}/undo`, {})).status, 409);

  const { call: c2, n8n: n2 } = await setup();
  const { id } = (await c2('POST', 'jobs', approve(1))).body;
  await n2('claim');
  const before = (await n2('next', { job: id })).item;
  await n2('event', { job: id, type: 'item', seq: 1, status: 'done', text: 'ok' });
  await n2('event', { job: id, type: 'finish' });
  const undo = (await c2('POST', `jobs/${id}/undo`, {})).body.id;
  assert.equal((await c2('POST', `jobs/${id}/undo`, {})).status, 409);
  assert.equal((await n2('claim')).job.needs_reset, false);
  const back = (await n2('next', { job: undo })).item;
  assert.deepEqual(back.airtable.at(-1), { key: before.airtable[0].key, old: before.airtable[0].new, new: before.airtable[0].old });
  assert.equal(back.hubspot[0].new, null, 'a contact the run created is removed');
});

test('a run that went quiet is picked up again; a crash leaves it restartable', async () => {
  const { env, call, n8n } = await setup();
  const { id } = (await call('POST', 'jobs', approve(1))).body;
  await n8n('claim');
  env.DB.raw.exec(`UPDATE jobs SET heartbeat_at = '2020-01-01T00:00:00.000Z'`);
  assert.equal((await n8n('claim')).job.id, id);
  await n8n('event', { type: 'crash', text: 'stopped with an error' });
  assert.equal((await call('GET', `jobs/${id}`)).body.status, 'stopped');
});

test('the queue and the month have a limit', async () => {
  const { call, env } = await setup();
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', 'jobs', approve(1))).status, 201);
  assert.equal((await call('POST', 'jobs', approve(1))).status, 429);
  env.DB.raw.exec(`UPDATE jobs SET status = 'done'`);
  const add = env.DB.raw.prepare(`INSERT INTO items (job_id, seq, label, data) SELECT id, ?, 'x', '{}' FROM jobs LIMIT 1`);
  for (let i = 100; i < 550; i++) add.run(i);
  assert.equal((await call('POST', 'jobs', approve(1))).status, 429);
  assert.equal((await call('GET', 'status')).body.live, false);
});

test('requests that arrive together can’t pass the queue limit or undo a run twice', async () => {
  const { env, call } = await setup();
  const codes = (await Promise.all(Array.from({ length: 9 }, () => call('POST', 'jobs', approve(1))))).map((r) => r.status);
  assert.deepEqual(codes.sort(), [...Array(5).fill(201), ...Array(4).fill(429)]);
  const count = (table) => env.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  assert.deepEqual([count('jobs'), count('items'), count('logs')], [5, 5, 5]);

  const { id } = env.DB.raw.prepare('SELECT id FROM jobs LIMIT 1').get();
  env.DB.raw.exec(`DELETE FROM jobs WHERE id != '${id}'; UPDATE jobs SET status = 'done'; UPDATE items SET status = 'done'`);
  const undo = await Promise.all([1, 2, 3].map(() => call('POST', `jobs/${id}/undo`, {})));
  assert.deepEqual(undo.map((r) => r.status).sort(), [201, 409, 409]);
});

test('a stopped run can’t restart once a newer run has reset its list', async () => {
  const { env, call } = await setup();
  const { id } = (await call('POST', 'jobs', approve(1))).body;
  env.DB.raw.exec(`UPDATE jobs SET status = 'stopped', created_at = '${new Date(Date.now() - 60_000).toISOString()}'`);
  const newer = (await call('POST', 'jobs', approve(1))).body.id;
  env.DB.raw.exec(`UPDATE jobs SET status = 'done' WHERE id = '${newer}'`);
  assert.equal((await call('POST', `jobs/${id}/restart`)).status, 409);
});
