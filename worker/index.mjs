// The queue between the page and n8n. Visitors send choices, never values: every value that gets
// written is worked out here from the made-up lists, and again by n8n from the live records.
import rules from '../public/rules.js';
import lists from './lists.json' with { type: 'json' };

const SCENARIOS = { write: ['none', 'limit', 'edit', 'stop'], undo: ['none', 'edit'] };
const MAX_QUEUE = 5;
const AIRTABLE_MONTH = 850; // The free plan allows 1,000 calls a month. Past this, the page shows a recorded run.
const STALE_MS = 3 * 60_000; // A running job with no news for this long was cut off, so n8n may pick it up again.
const AWAKE_MS = 60_000;

class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const now = () => new Date().toISOString();
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const json = (data, status = 200, headers = {}) => Response.json(data, {
  status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
});

async function readBody(request) {
  const text = await request.text();
  if (text.length > 20_000) throw new Problem(413, 'That request is too large.');
  try {
    const body = JSON.parse(text || '{}');
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* handled below */ }
  throw new Problem(400, 'That request could not be read.');
}

async function sameSecret(a, b) {
  const hash = (s) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  return crypto.subtle.timingSafeEqual(x, y);
}

async function checkTurnstile(env, request, token) {
  if (typeof token !== 'string' || !token || token.length > 2048) throw new Problem(403, 'Complete the check that you are a person, then try again.');
  const body = new FormData();
  body.set('secret', env.TURNSTILE_SECRET);
  body.set('response', token);
  body.set('remoteip', request.headers.get('cf-connecting-ip') || '');
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  if (!(await res.json()).success) throw new Problem(403, 'The check that you are a person expired. Try again.');
}

// A run is about two Airtable calls a person, plus up to eight to reset the list.
async function airtableCallsThisMonth(env) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) * 2 + COUNT(DISTINCT job_id) * 8 AS calls FROM items WHERE job_id IN (SELECT id FROM jobs WHERE created_at >= ?)`,
  ).bind(now().slice(0, 7)).first();
  return row.calls;
}

const log = (env, job, level, text, until = null) =>
  env.DB.prepare('INSERT INTO logs (job_id, at, level, text, until) VALUES (?, ?, ?, ?, ?)').bind(job, now(), level, String(text).slice(0, 400), until);

async function status(env) {
  const [seen, queue, calls] = await Promise.all([
    env.DB.prepare(`SELECT value FROM meta WHERE key = 'last_seen'`).first('value'),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running') AND created_at > ?`).bind(ago(864e5)).first('n'),
    airtableCallsThisMonth(env),
  ]);
  return { last_seen: seen, awake: !!seen && seen > ago(AWAKE_MS), queue, live: calls < AIRTABLE_MONTH, site_key: env.TURNSTILE_SITE_KEY };
}

async function addJob(env, job, items, firstLog) {
  const s = await status(env);
  if (!s.live) throw new Problem(429, 'This month’s live runs are used up. You can still watch the recorded run.');
  const id = crypto.randomUUID(), full = new Problem(429, 'Five jobs are already waiting. Try again in a few minutes.');
  // The limit is part of the insert, so requests that arrive together can't all pass it.
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO jobs (id, list, kind, undo_of, scenario, created_at) SELECT ?, ?, ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM jobs WHERE status IN ('queued', 'running') AND created_at > ?) < ?`)
        .bind(id, job.list, job.kind, job.undo_of ?? null, job.scenario, now(), ago(864e5), MAX_QUEUE),
      ...items.map((it, i) => env.DB.prepare('INSERT INTO items (job_id, seq, label, data) SELECT id, ?, ?, ? FROM jobs WHERE id = ?').bind(i + 1, it.label, JSON.stringify(it), id)),
      env.DB.prepare(`INSERT INTO logs (job_id, at, level, text) SELECT id, ?, 'info', ? FROM jobs WHERE id = ?`).bind(now(), firstLog, id),
    ]);
  } catch (e) {
    if (/UNIQUE constraint failed: jobs.undo_of/.test(e.message)) throw new Problem(409, 'This run is already being undone.');
    throw e;
  }
  if (!await env.DB.prepare('SELECT 1 AS ok FROM jobs WHERE id = ?').bind(id).first()) throw full;
  return { id };
}

async function createJob(env, request) {
  const body = await readBody(request);
  const list = Object.hasOwn(lists, body.list) ? lists[body.list] : null;
  if (!list) throw new Problem(400, 'Pick one of the three lists.');
  if (!SCENARIOS.write.includes(body.scenario)) throw new Problem(400, 'Pick one of the listed failures, or none.');
  if (!Array.isArray(body.approved) || !body.approved.length) throw new Problem(400, 'Approve at least one match first.');
  if (body.approved.length > Object.keys(list.groups).length) throw new Problem(400, 'That is more matches than the list has.');

  const seen = new Set();
  const items = body.approved.map((a) => {
    const group = a && Object.hasOwn(list.groups, a.group) ? list.groups[a.group] : null;
    const members = Array.isArray(a?.members) ? [...new Set(a.members)] : [];
    if (!group || seen.has(a.group) || members.length < 2 || !members.every((m) => group.includes(m))) throw new Problem(400, 'One of the matches is not in this list. Reload the page.');
    seen.add(a.group);
    const rows = group.filter((m) => members.includes(m)).map((m) => list.rows[m]);
    // Only a value one of the records already holds can be picked.
    const picks = Object.fromEntries(rules.findConflicts(rows).filter((c) => c.options.includes(a.picks?.[c.field])).map((c) => [c.field, a.picks[c.field]]));
    const taken = Object.values(list.rows).filter((r) => r.in_hubspot && !members.includes(r.record_key)).map((r) => rules.toContact(r).email).filter(Boolean);
    // `rows` is how the records looked when the visitor approved them. n8n compares the live ones with it.
    return { members: rows.map((r) => r.record_key), picks, taken, rows, ...rules.planPerson(rows, picks, taken) };
  });
  await checkTurnstile(env, request, body.turnstile);
  return addJob(env, { list: body.list, kind: 'write', scenario: body.scenario }, items, `You approved ${items.length} ${items.length === 1 ? 'match' : 'matches'}. Waiting for n8n to collect the job.`);
}

async function getJob(env, id) {
  const job = await env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(id).first();
  if (!job) throw new Problem(404, 'That run was not found.');
  return job;
}
const getItems = async (env, id) => (await env.DB.prepare('SELECT * FROM items WHERE job_id = ? ORDER BY seq').bind(id).all()).results.map((r) => ({ ...r, data: JSON.parse(r.data) }));

// A failed person may be half written, so undo checks that one too.
const wrote = (i) => ['done', 'already', 'failed'].includes(i.status);

async function newerReset(env, job) {
  return env.DB.prepare(`SELECT 1 FROM jobs WHERE list = ? AND kind = 'write' AND created_at > ? AND status != 'queued' AND status != 'expired' LIMIT 1`).bind(job.list, job.created_at).first();
}

async function showJob(env, id, after) {
  const job = await getJob(env, id);
  const [items, logs, waiting, undo] = await Promise.all([
    getItems(env, id),
    env.DB.prepare('SELECT id, at, level, text, until FROM logs WHERE job_id = ? AND id > ? ORDER BY id LIMIT 500').bind(id, after).all(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running') AND created_at < ?`).bind(job.created_at).first('n'),
    env.DB.prepare(`SELECT id FROM jobs WHERE undo_of = ? AND status != 'expired' LIMIT 1`).bind(id).first('id'),
  ]);
  return {
    id, list: job.list, kind: job.kind, scenario: job.scenario, status: job.status, created_at: job.created_at, finished_at: job.finished_at,
    undo_of: job.undo_of, undone_by: undo, ahead: job.status === 'queued' ? waiting : 0, logs: logs.results,
    items: items.map((i) => ({ seq: i.seq, label: i.label, status: i.status, note: i.note, keep: i.data.keep, members: i.data.members })),
  };
}

async function undoFile(env, id) {
  const job = await getJob(env, id);
  const items = (await getItems(env, id)).filter(wrote);
  return json({
    about: 'Old and new values for every record this run changed. All data is made up.', run: id, list: job.list, started: job.created_at, finished: job.finished_at,
    people: items.map((i) => ({ name: i.label, kept: i.data.keep, airtable: i.data.airtable, hubspot: i.data.hubspot.map((c) => (c.old ? c : { ...c, old: 'no contact' })) })),
  }, 200, { 'content-disposition': `attachment; filename="undo-list-${job.list}-${job.created_at.slice(0, 10)}.json"` });
}

async function undoJob(env, request, id) {
  const { scenario = 'none' } = await readBody(request);
  if (!SCENARIOS.undo.includes(scenario)) throw new Problem(400, 'Pick one of the listed failures, or none.');
  const job = await getJob(env, id);
  if (job.kind !== 'write' || job.status !== 'done') throw new Problem(409, 'Only a finished run can be undone.');
  if (await newerReset(env, job)) throw new Problem(409, 'Someone has run this list since, and that reset the records. There is nothing left to undo.');
  // Newest change first, old and new swapped.
  const back = (changes) => [...changes].reverse().map((c) => ({ key: c.key, old: c.new, new: c.old }));
  const items = (await getItems(env, id)).filter(wrote).reverse()
    .map(({ data: d }) => ({
      ...d, airtable: back(d.airtable), hubspot: back(d.hubspot), note: '',
      rows: d.rows.map((r) => ({ ...r, ...d.airtable.find((c) => c.key === r.record_key)?.new })),
    }));
  if (!items.length) throw new Problem(409, 'This run changed nothing, so there is nothing to undo.');
  return addJob(env, { list: job.list, kind: 'undo', undo_of: id, scenario }, items, `Undo asked for ${items.length} ${items.length === 1 ? 'person' : 'people'}. Waiting for n8n to collect the job.`);
}

async function restartJob(env, id) {
  if (await newerReset(env, await getJob(env, id))) throw new Problem(409, 'Someone has run this list since, and that reset the records. Start a new run instead.');
  const done = await env.DB.prepare(`UPDATE jobs SET status = 'queued' WHERE id = ? AND status = 'stopped' RETURNING id`).bind(id).first();
  if (!done) throw new Problem(409, 'This run is not stopped.');
  await log(env, id, 'info', 'Restart asked for. Waiting for n8n to collect the job.').run();
  return { id };
}

// --- n8n's side ---

async function claim(env) {
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO meta VALUES ('last_seen', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`).bind(now()),
    env.DB.prepare(`UPDATE jobs SET status = 'expired' WHERE status IN ('queued', 'stopped') AND created_at < ?`).bind(ago(864e5)),
  ]);
  const running = await env.DB.prepare(`SELECT id, heartbeat_at FROM jobs WHERE status = 'running'`).first();
  if (running && running.heartbeat_at > ago(STALE_MS)) return { job: null };
  const next = running?.id ?? (await env.DB.prepare(`SELECT id FROM jobs WHERE status = 'queued' ORDER BY created_at LIMIT 1`).first('id'));
  if (!next) return { job: null };
  const t = now();
  const job = await env.DB.prepare(`UPDATE jobs SET status = 'running', heartbeat_at = ?1 WHERE id = ?2 AND (status = 'queued' OR (status = 'running' AND heartbeat_at <= ?3)) RETURNING *`)
    .bind(t, next, ago(STALE_MS)).first();
  if (!job) return { job: null };
  await log(env, job.id, 'info', running ? 'n8n was cut off earlier and has picked this job up again.' : 'n8n collected the job.').run();
  let edit = null;
  if (job.scenario === 'edit' && !job.scenario_done) {
    const items = await getItems(env, job.id), it = items[Math.ceil(items.length / 2) - 1];
    edit = { record_key: it.data.keep, phone: '01000009999', text: `Pretend colleague: changed the phone on ${it.label}’s record in Airtable, after ${job.kind === 'undo' ? 'the run' : 'you reviewed it'}.` };
  }
  return { job: { id: job.id, list: job.list, kind: job.kind, needs_reset: job.kind === 'write' && !job.reset_done, edit } };
}

async function nextItem(env, id) {
  const job = await getJob(env, id);
  if (job.status !== 'running') throw new Problem(409, 'This job is not running.');
  await env.DB.prepare('UPDATE jobs SET heartbeat_at = ? WHERE id = ?').bind(now(), id).run();
  const items = await getItems(env, id);
  const item = items.find((i) => i.status === 'pending');
  if (!item) return { job: id, item: null };
  const half = item.seq === Math.ceil(items.length / 2);
  return {
    job: id, kind: job.kind, total: items.length, item: { seq: item.seq, label: item.label, ...item.data },
    pretend_limit: job.scenario === 'limit' && !job.scenario_done && half,
    stop_after: job.scenario === 'stop' && !job.scenario_done && half,
  };
}

const ITEM_STATUS = ['done', 'already', 'changed', 'failed'];
async function event(env, body) {
  const { type } = body;
  // The crash workflow knows that something failed but not which job it was, and only one runs at a time.
  const id = body.job ?? (type === 'crash' ? await env.DB.prepare(`SELECT id FROM jobs WHERE status = 'running'`).first('id') : null);
  if (!id) return { ok: true };
  const job = await getJob(env, id);
  const beat = env.DB.prepare('UPDATE jobs SET heartbeat_at = ? WHERE id = ?').bind(now(), id);
  const line = (level, text, until) => log(env, id, level, text, until);

  if (type === 'log') await env.DB.batch([beat, line(body.level ?? 'info', body.text)]);
  else if (type === 'reset') await env.DB.batch([beat, env.DB.prepare('UPDATE jobs SET reset_done = 1 WHERE id = ?').bind(id), line('info', body.text)]);
  else if (type === 'edited') await env.DB.batch([beat, env.DB.prepare('UPDATE jobs SET scenario_done = 1 WHERE id = ?').bind(id), line('pretend', body.text)]);
  else if (type === 'wait') {
    const seconds = Math.min(Math.max(Number(body.seconds) || 30, 1), 120);
    await env.DB.batch([beat, env.DB.prepare(`UPDATE jobs SET scenario_done = 1 WHERE id = ? AND scenario = 'limit'`).bind(id),
      line(body.pretend ? 'pretend' : 'warn', `${body.pretend ? 'Pretend rate limit: ' : ''}${body.system} said “too many requests”. Waiting ${seconds} seconds, then trying the same person again.`, new Date(Date.now() + seconds * 1000).toISOString())]);
    return { ok: true, seconds };
  } else if (type === 'item') {
    if (!ITEM_STATUS.includes(body.status)) throw new Problem(400, 'Unknown status.');
    await env.DB.batch([beat,
      env.DB.prepare('UPDATE items SET status = ?, note = ?, at = ? WHERE job_id = ? AND seq = ?').bind(body.status, String(body.note ?? '').slice(0, 400), now(), id, body.seq),
      line({ done: 'good', already: 'good', changed: 'warn', failed: 'warn' }[body.status], body.text)]);
  } else if (type === 'stop') {
    await env.DB.batch([env.DB.prepare(`UPDATE jobs SET status = 'stopped', scenario_done = 1 WHERE id = ?`).bind(id), line('pretend', body.text)]);
  } else if (type === 'crash') {
    if (job.status === 'running') await env.DB.batch([env.DB.prepare(`UPDATE jobs SET status = 'stopped' WHERE id = ?`).bind(id), line('warn', body.text)]);
  } else if (type === 'finish') {
    const items = await getItems(env, id), n = (s) => items.filter((i) => s.includes(i.status)).length;
    const left = [n(['changed']) && `${n(['changed'])} skipped because someone edited the record`, n(['failed']) && `${n(['failed'])} failed`].filter(Boolean);
    await env.DB.batch([env.DB.prepare(`UPDATE jobs SET status = 'done', finished_at = ?, heartbeat_at = ? WHERE id = ?`).bind(now(), now(), id),
      line(left.length ? 'warn' : 'good', `Finished: ${n(['done', 'already'])} of ${items.length} ${job.kind === 'undo' ? 'undone' : 'written'}${left.length ? ', ' + left.join(', ') : ''}.`)]);
  } else throw new Problem(400, 'Unknown event.');
  return { ok: true };
}

async function n8n(env, request, path) {
  if (!env.N8N_KEY || !(await sameSecret(request.headers.get('x-n8n-key') ?? '', env.N8N_KEY))) throw new Problem(401, 'Not allowed.');
  if (request.method !== 'POST') throw new Problem(405, 'Use POST.');
  if (path === 'claim') return json(await claim(env));
  if (path === 'pretend-limit') return json({ error: 'Pretend rate limit' }, 429, { 'retry-after': '30' });
  const body = await readBody(request);
  if (path === 'next') return json(await nextItem(env, body.job));
  if (path === 'event') return json(await event(env, body));
  throw new Problem(404, 'Not found.');
}

async function route(env, request) {
  const url = new URL(request.url), { method } = request;
  const path = url.pathname.slice('/api/'.length);
  if (path.startsWith('n8n/')) return n8n(env, request, path.slice(4));
  if (method === 'POST') {
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) throw new Problem(403, 'Use the page itself to do this.');
  }
  if (method === 'GET' && path === 'status') return json(await status(env));
  if (method === 'POST' && path === 'jobs') return json(await createJob(env, request), 201);
  const m = path.match(/^jobs\/([0-9a-f-]{36})(?:\/(undo|restart|undo\.json))?$/);
  if (m) {
    const [, id, action] = m;
    if (method === 'GET' && !action) return json(await showJob(env, id, Number(url.searchParams.get('after')) || 0));
    if (method === 'GET' && action === 'undo.json') return undoFile(env, id);
    if (method === 'POST' && action === 'undo') return json(await undoJob(env, request, id), 201);
    if (method === 'POST' && action === 'restart') return json(await restartJob(env, id));
  }
  throw new Problem(404, 'Not found.');
}

export default {
  async fetch(request, env) {
    try {
      return await route(env, request);
    } catch (e) {
      if (e instanceof Problem) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Something broke on our side. Try again in a minute.' }, 500);
    }
  },
};
