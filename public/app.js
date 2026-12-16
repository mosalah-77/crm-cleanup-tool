// The page: cleaning and matching run here, in the browser. Only choices are sent to the server.
const $ = (id) => document.getElementById(id);
const FIELD_NAMES = { name: 'Name', name_ar: 'Arabic name', email: 'Email', phone: 'Phone', course: 'Course', start_date: 'Start date', status: 'Status' };
const TROUBLE = {
  none: ['Nothing', 'n8n writes every match you approved.'],
  limit: ['Too many requests', 'The CRM asks n8n to slow down, so it waits 30 seconds before the next record.'],
  edit: ['Someone edits a record', 'A phone number changes after you checked it. n8n skips that student and tells you.'],
  stop: ['n8n crashes', 'It stops halfway through. After a restart it finds what it already wrote and carries on from there.'],
};
const ICON = { yes: 'm3 7.5 2.7 2.7L11 4.5', no: 'm3.5 3.5 7 7M10.5 3.5l-7 7', edited: 'M7 2.5v5.6M7 10.8v1' };

const state = { list: 'a', view: '', records: [], groups: [], choices: {}, scenario: 'none', status: null, job: null, logs: [], error: '', busy: false, recorded: null, turnstile: '', undoEdit: false };
let misses = {}, poll = 0;

// el('p.quiet', {id: 'x'}, 'text', child): text always goes in as text, never as HTML.
function el(spec, props, ...kids) {
  const [tag, ...cls] = spec.split('.');
  const node = document.createElement(tag || 'div');
  if (cls.length) node.className = cls.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && typeof v !== 'string') node[k] = v;
    else if (v != null) node.setAttribute(k, v);
  }
  node.append(...kids.flat().filter((x) => x != null && x !== false));
  return node;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  path.setAttribute('d', ICON[name]); svg.append(path);
  return svg;
}
const fill = (node, ...kids) => node.replaceChildren(...kids.flat().filter((x) => x != null && x !== false));
const short = (key) => key.replace('demo-', '').toUpperCase();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const clock = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const isArabic = (s) => /[\u0600-\u06FF]/.test(s);
// Emails may only wrap at the @.
const value = (s) => el('span.raw', isArabic(s) ? { lang: 'ar', dir: 'auto' } : null, ...(/^\S+@\S+$/.test(s) ? [s.split('@')[0], el('wbr'), '@' + s.split('@').slice(1).join('@')] : [s]));
const rec = (key) => state.records.find((r) => r.record_key === key);

async function api(path, body) {
  let res, data;
  try {
    res = await fetch(`/api/${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    data = await res.json();
  } catch { throw new Error('The page could not reach its server. Check your connection and try again.'); }
  if (!res.ok) throw new Error(data.error);
  return data;
}

// --- the index down the side ---

const choice = (g) => (state.choices[g.id] ??= { decision: null, members: [...g.suggested], picks: {} });
const included = (g) => choice(g).members.map(rec);
const nameOf = (g) => { const k = pickKeeper(g.members.map(rec)); return clean(k.name) || clean(k.name_ar); };
const approved = () => state.groups.filter((g) => choice(g).decision === 'same');
const decided = () => state.groups.filter((g) => choice(g).decision);
const itemOf = (g) => state.job?.items.find((i) => i.members.every((m) => g.members.includes(m)));

function markOf(g) {
  const item = itemOf(g), d = choice(g).decision;
  if (['changed', 'failed'].includes(item?.status)) return ['edited', 'skipped'];
  if (['done', 'already'].includes(item?.status)) return ['yes', state.job.kind === 'undo' ? 'undone' : 'written'];
  if (item) return ['wait', 'waiting'];
  return d === 'same' ? ['yes', 'same person'] : d ? ['no', 'different people'] : [null, 'not decided'];
}

function drawIndex() {
  const focus = document.activeElement?.dataset?.view, left = $('index').querySelector('.strip')?.scrollLeft ?? 0;
  const entry = (view, cls, ...kids) => el(`button${cls}`, { type: 'button', 'data-view': view, 'aria-current': state.view === view ? 'true' : null, onclick: () => show(view, true) }, ...kids);
  const n = approved().length;
  fill($('index'),
    el('div.strip-top', null, el('p.count', null, `${decided().length} of ${state.groups.length} checked`),
      entry('cleaning', '.link', 'Cleaned values'),
      entry('write', '.write', state.job ? 'Show the run' : n ? `Write ${plural(n, 'match', 'matches')}` : 'Write to the CRM')),
    el('ol.strip', null, ...state.groups.map((g) => {
      const [mark, words] = markOf(g);
      return el('li', null, entry(g.id, '', mark && mark !== 'wait' && el('span.mark', null, icon(mark)), value(nameOf(g)), el('span.vh', null, `, ${words}`)));
    })));
  const strip = $('index').querySelector('.strip'), now = strip.querySelector('[aria-current]');
  strip.scrollLeft = left;
  if (now) strip.scrollLeft = now.offsetLeft - 60;
  if (focus) $('index').querySelector(`[data-view="${focus}"]`)?.focus({ preventScroll: true });
}

function show(view, move) {
  state.view = view;
  drawIndex(); drawPane();
  const top = $('pane').getBoundingClientRect().top;
  if (move && (top < 0 || top > innerHeight * .6)) $('pane').scrollIntoView({ block: 'start' });
}
function drawPane() {
  const g = state.groups.find((x) => x.id === state.view);
  const pane = $('pane'), focus = pane.contains(document.activeElement) ? [...pane.querySelectorAll('input,button')].indexOf(document.activeElement) : -1;
  pane.className = g ? 'match' : state.job?.status === 'stopped' ? 'stopped' : '';
  if (g) drawMatch(g); else if (state.view === 'cleaning') drawCleaning(); else drawWrite();
  if (focus >= 0) pane.querySelectorAll('input,button')[focus]?.focus({ preventScroll: true });
  drawWires();
}

// --- the canvas: three columns of nodes, and the wires between them ---

const head = (title, text, extra) => el('header.head', null, el('div', null, el('h1', { role: 'status' }, title), el('p', { id: 'now' }, text)), extra);
const logo = (name) => el('img', { src: `/icons/${name.toLowerCase()}.svg`, alt: '' });
const row = (label, cls, ...kids) => el(`div.row${cls}`, null, el('dt', null, label), el('dd', null, ...kids));
const system = (name, rows) => el('section.node', null, el('h3', null, logo(name), name), el('dl', null, ...rows));
// from and to say how each side's wires look: on, live, cut, or '' for waiting. null draws none.
const canvas = (left, middle, right, from, to, cls = '') => el(`div.canvas${cls}`, { 'data-from': JSON.stringify(from), 'data-to': JSON.stringify(to) }, el('div.col', null, ...left), el('div.col', null, ...middle), el('div.col', null, ...right));

function drawWires(fresh) {
  const box = $('pane').querySelector('.canvas');
  if (!box) return;
  box.querySelector('.wires')?.remove();
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), b = box.getBoundingClientRect();
  svg.setAttribute('class', 'wires'); svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); svg.append(n); };
  const at = (n) => { const r = n.getBoundingClientRect(); return { l: r.left - b.left, r: r.right - b.left, t: r.top - b.top, b: r.bottom - b.top, x: (r.left + r.right) / 2 - b.left, y: (r.top + r.bottom) / 2 - b.top }; };
  const [left, middle, right] = [...box.children].map((c) => [...c.querySelectorAll(':scope > .node')]);
  const hub = at(middle[0]), stacked = at(left[0]).r > hub.l;
  const wire = (x1, y1, x2, y2, look) => {
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    add('path', { d: stacked ? `M${x1} ${y1}C${x1} ${my} ${x2} ${my} ${x2} ${y2}` : `M${x1} ${y1}C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`, class: look + (fresh && look === 'on' ? ' draw' : ''), ...(fresh && look === 'on' && { pathLength: 1 }) });
    for (const [cx, cy] of [[x1, y1], [x2, y2]]) add('circle', { cx, cy, r: 4.5 });
  };
  const from = JSON.parse(box.dataset.from), to = JSON.parse(box.dataset.to);
  if (stacked) {
    // On a phone everything is in one column, so one wire runs between each step.
    if (from) wire(hub.x, at(left.at(-1)).b, hub.x, hub.t, [from].flat().find((x) => x) ?? '');
    if (to != null) wire(hub.x, at(middle.at(-1)).b, hub.x, at(right[0]).t, to);
  } else {
    const port = (i, n) => hub.y + (i - (n - 1) / 2) * 44;
    if (from) left.forEach((n, i) => wire(at(n).r, at(n).y, hub.l, port(i, left.length), [from].flat()[i] ?? from[0]));
    if (to != null) right.forEach((n, i) => wire(hub.r, port(i, right.length), at(n).l, at(n).y, to));
  }
  box.append(svg);
}

// --- one match ---

const CONTACT_NAMES = { firstname: 'first name', lastname: 'last name', email: 'email', phone: 'phone' };
const listed = (words) => new Intl.ListFormat('en-GB').format(words);
function changesOf(chosen, picks) {
  const plan = planPerson(chosen, picks), says = (c, names) => (c.old === null ? 'New contact' : 'duplicate_of' in c.new ? 'Marked as a duplicate' : `New ${listed(Object.keys(c.new).map((f) => names[f].toLowerCase().replace('arabic', 'Arabic')))}`);
  const rows = (changes, keys, names) => keys.map((k) => { const c = changes.find((x) => x.key === k); return row(short(k), '', c ? says(c, names) : el('span.none', null, 'No change')); });
  return [system('Airtable', rows(plan.airtable, chosen.map((r) => r.record_key), FIELD_NAMES)), system('HubSpot', rows(plan.hubspot, [...new Set([plan.keep, ...plan.hubspot.map((c) => c.key)])], CONTACT_NAMES))];
}

function drawMatch(g) {
  const c = choice(g), rows = g.members.map(rec), chosen = included(g), locked = !!state.job || !!c.decision;
  const enough = chosen.length > 1, many = rows.length > 2, apart = c.decision === 'different';
  const keeper = enough ? pickKeeper(chosen) : null;
  const merged = enough ? mergeRecords(chosen, keeper, c.picks) : {};
  const conflicts = enough ? findConflicts(chosen) : [];
  const fields = Object.keys(FIELD_NAMES).filter((f) => rows.some((r) => clean(r[f])));
  const tidy = (r, f) => (clean(r[f]) ? cleanRecord(r).values[f] : '');
  // The contact details that made these records match are the ones in colour.
  const shared = (r, f) => ['email', 'phone'].includes(f) && tidy(r, f) && rows.some((o) => o !== r && tidy(o, f).toLowerCase() === tidy(r, f).toLowerCase());
  const tick = (r) => el('label', null, el('input', { type: 'checkbox', disabled: locked, checked: c.members.includes(r.record_key), onchange: (e) => {
    c.members = g.members.filter((k) => (k === r.record_key ? e.target.checked : c.members.includes(k)));
    drawPane();
  } }), `Record ${short(r.record_key)}`);

  const left = rows.map((r) => el(`section.node${c.members.includes(r.record_key) ? '' : '.off'}`, null,
    el('h3', null, many ? tick(r) : `Record ${short(r.record_key)}`, r.source && el('small', null, r.source === 'HubSpot' ? 'In HubSpot' : 'From the partner')),
    el('dl', null, ...fields.map((f) => {
      const raw = (r[f] ?? '').trim(), conflict = conflicts.find((x) => x.field === f);
      const usable = conflict && !locked && c.members.includes(r.record_key) && conflict.options.includes(tidy(r, f));
      const text = raw ? value(raw) : el('span.none', null, 'None');
      return row(FIELD_NAMES[f], shared(r, f) ? '.hit' : '', usable ? el('label.choice', null, text, el('input', { type: 'radio', name: `${g.id}-${f}`, checked: merged[f] === tidy(r, f), onchange: () => { c.picks[f] = tidy(r, f); drawPane(); } })) : text);
    }))));

  const item = itemOf(g);
  const outcome = item?.status === 'changed' ? 'Skipped, because someone edited a record after you checked it.'
    : item?.status === 'failed' ? 'The CRM refused this change. The log has the details.'
    : ['done', 'already'].includes(item?.status) ? (state.job.kind === 'undo' ? 'Undone. Airtable and HubSpot have the old values again.' : 'Written to Airtable and HubSpot.')
    : c.decision === 'same' ? 'Marked as the same student.' : apart ? 'Marked as different students.' : null;
  const result = apart ? el('section.node.res', null, el('h2', null, `${rows.length} different students`), el('p', null, 'Their records stay as they are.'))
    : enough ? el('section.node.res', null, el('h2', null, 'One record', el('small', null, `Saved as ${short(keeper.record_key)}`)), el('dl', null, ...fields.map((f) => row(FIELD_NAMES[f], '', merged[f] ? value(merged[f]) : el('span.none', null, 'None')))))
    : el('section.node.res', null, el('h2', null, 'One record'), el('p', null, 'Tick at least two records to put them together.'));
  const acts = el('div.acts', null, ...(locked
    ? [el('p.outcome', null, outcome ?? 'Not part of this run.'), !state.job && el('button.btn', { type: 'button', onclick: () => { c.decision = null; drawIndex(); drawPane(); } }, 'Change this')]
    : [el('button.btn.go', { type: 'button', disabled: !enough, onclick: () => decide(g, 'same') }, many && enough ? `Same student (${chosen.length})` : 'Same student'),
      el('button.btn', { type: 'button', onclick: () => decide(g, 'different') }, many ? 'All different' : 'Different students')]));
  const right = enough && !apart ? changesOf(chosen, c.picks) : ['Airtable', 'HubSpot'].map((n) => system(n, [row('Records', '', el('span.none', null, 'No change'))]));

  fill($('pane'),
    head(many ? 'Which of these are the same student?' : 'Is this the same student?', conflicts.length && !locked ? `${g.reason} Pick which ${listed(conflicts.map((x) => FIELD_NAMES[x.field].toLowerCase()))} to keep.` : g.reason,
      el('p.intro', null, 'A training centre typed some of its students in more than once. Check each match, then n8n updates Airtable and HubSpot.')),
    canvas(left, [result, acts], right, apart ? null : rows.map((r) => (c.members.includes(r.record_key) ? 'on' : '')), apart ? null : c.decision === 'same' ? 'on' : '', many ? '.tall' : ''),
    missNote(g));
}

// Shown under the last match: what no rule caught.
function missNote(g) {
  const miss = misses[state.list] ?? [];
  if (g !== state.groups.at(-1) || !miss.length) return null;
  return el('p.miss', null, el('b', null, 'Not found by the rules: '), ...miss.map((m) => `${m.rows.map(short).join(' and ')} are the same person. ${m.why}.`));
}

let advance = 0;
function decide(g, decision) {
  choice(g).decision = decision;
  drawIndex(); drawPane(); drawWires(true);
  const next = state.groups.slice(state.groups.indexOf(g) + 1).concat(state.groups).find((x) => !choice(x).decision);
  // A moment to see the wires connect, then on to the next match.
  clearTimeout(advance);
  advance = setTimeout(() => { if (state.view !== g.id) return; show(next ? next.id : 'write'); ($('pane').querySelector('.go') ?? $('pane')).focus({ preventScroll: true }); },
    matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 800);
}

// --- cleaning ---

// Stray spaces are the point here, so they are drawn.
function showSpaces(s) {
  const [, a, mid, b] = s.match(/^(\s*)(.*?)(\s*)$/s), gap = (x) => (x ? [el('i', { title: plural(x.length, 'stray space', 'stray spaces') }, x)] : []);
  return el('span.raw', isArabic(s) ? { lang: 'ar', dir: 'auto' } : null, ...gap(a), mid, ...gap(b));
}
function drawCleaning() {
  const rows = state.records.map((r) => ({ r, ...cleanRecord(r) }));
  const flags = rows.flatMap(({ r, flags }) => flags.map((f) => el('tr.flag', null, el('td', null, short(r.record_key)), el('td', null, FIELD_NAMES[f.field]), el('td', null, showSpaces(f.value)), el('td.why', null, `Kept as typed, ${f.why}`))));
  const fixes = rows.flatMap(({ r, changes }) => changes.map((c) => el('tr', null, el('td', null, short(r.record_key)), el('td', null, FIELD_NAMES[c.field]), el('td', null, showSpaces(c.before)), el('td', null, value(c.after)))));
  fill($('pane'),
    head('Cleaned values', `${plural(fixes.length, 'value', 'values')} tidied so the records can be compared. ${flags.length ? `${plural(flags.length, 'value was', 'values were')} unclear and ${flags.length === 1 ? 'stays' : 'stay'} as typed. ` : ''}Only records you approve are changed in the CRM.`),
    el('section.node', null, el('table.fix', null, el('thead', null, el('tr', null, ...['Record', 'Field', 'As typed', 'Cleaned'].map((t) => el('th', { scope: 'col' }, t)))), el('tbody', null, ...flags, ...fixes))));
}

// --- writing to the CRM ---

function drawAwake() {
  const s = state.status, a = $('awake');
  a.className = `awake${s?.awake ? ' on' : ''}`;
  const last = s?.last_seen && new Date(s.last_seen);
  const day = last && last.toDateString() !== new Date().toDateString() ? last.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ' : '';
  a.textContent = !s ? '' : s.awake ? 'n8n is running' : last ? `n8n last seen ${day}${last.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : 'n8n is off';
}

function drawWrite() {
  const error = state.error && el('p.error', { role: 'alert' }, state.error);
  if (state.job) return drawRun(error);
  const picked = approved(), n = picked.length, s = state.status, off = s && !s.live;
  const text = !n ? 'Approve at least one match first.' : !s ? 'Checking whether n8n is running.'
    : off ? 'This month’s free Airtable calls are used up, so live runs are off until next month. You can still watch the recorded run below.'
    : s.awake ? 'n8n picks up your job within 15 seconds and reads each record again before changing it.' : 'n8n runs on my Mac, which is asleep right now. It will pick up your job if it wakes within 24 hours. You can also watch a recorded run.';
  fill($('pane'),
    head(n ? `${plural(n, 'match is', 'matches are')} ready to write` : 'Nothing to write yet', text), error,
    n > 0 && canvas(
      [el('section.node', null, el('h3', null, 'Same student'), people(picked.map((g) => ({ label: nameOf(g), status: 'todo' }))))],
      [el('section.node.res', null,
        el('fieldset.trouble', null, el('legend', null, 'What should go wrong?'), ...Object.entries(TROUBLE).map(([id, [name, what]]) => el('label', null,
          el('input', { type: 'radio', name: 'scenario', checked: state.scenario === id, onchange: () => { state.scenario = id; } }), el('span', null, el('b', null, name), el('small', null, what))))),
        $('person') ?? el('div.person', { id: 'person' }),
        el('div.acts', null, el('button.btn.go', { type: 'button', disabled: state.busy || off || !s, onclick: send }, state.busy ? 'Sending' : `Write ${plural(n, 'match', 'matches')}`)))],
      ['Airtable', 'HubSpot'].map((name) => system(name, [row('Students', '', `0 of ${n}`)])), ['on'], ''),
    state.recorded && el('div.offer', null, el('p', null, `I recorded a run on ${new Date(state.recorded.run.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}. It has the full log and the undo.`), el('button.btn', { type: 'button', onclick: watchRecorded }, 'Watch the recorded run')));
  mountPersonCheck();
}

// A list of students with how far each one has got.
const people = (list) => el('ol.people', null, ...list.map(({ label, status }) => {
  const done = ['done', 'already'].includes(status), skipped = ['changed', 'failed'].includes(status);
  return el(`li${done ? '' : skipped ? '.skip-it' : status === 'now' ? '.now' : '.todo'}`, null, el('span.mark', null, done ? icon('yes') : skipped ? icon('edited') : null), value(label), skipped && el('small', null, status === 'changed' ? 'Skipped' : 'Refused'));
}));

const doneCount = () => state.job.items.filter((i) => ['done', 'already'].includes(i.status)).length;
function jobTitle() {
  const j = state.job, verb = j.kind === 'undo' ? 'undone' : 'written';
  if (j.status === 'expired') return 'This job ran out of time';
  if (j.status === 'queued') return j.logs_seen > 1 ? 'Waiting to restart' : 'Waiting for n8n';
  return `${doneCount()} of ${j.items.length} ${verb}`;
}
function drawRun(error) {
  const j = state.job, undo = j.kind === 'undo', left = j.items.filter((i) => ['changed', 'failed'].includes(i.status)).length, done = doneCount(), all = j.items.length;
  const asleep = state.status && !state.status.awake;
  const text = {
    queued: asleep ? 'My Mac is asleep. n8n will pick up this job if it wakes within 24 hours. Save this page’s address to come back to it.' : j.ahead ? `${plural(j.ahead, 'job is', 'jobs are')} ahead of yours.` : 'n8n checks for new jobs every 15 seconds.',
    running: waitLeft() > 0 ? waitText() : undo ? 'Putting the old values back, starting with the last change.' : 'Reading each record again before changing it.',
    stopped: 'n8n stopped before it finished. Press Restart to carry on.',
    done: left ? `${plural(left, 'student was', 'students were')} skipped or refused. The log says why.` : undo ? 'Airtable and HubSpot have the old values again.' : 'Airtable and HubSpot now have the values you approved.',
    expired: 'n8n was off for more than 24 hours, so nothing was written. Start again when it is running.',
  }[j.status];
  const canUndo = j.status === 'done' && !undo && !j.undone_by && !j.recorded && j.items.some((i) => i.status !== 'changed');
  const current = j.status === 'running' && j.items.find((i) => i.status === 'pending');
  const look = { running: 'live', stopped: 'cut', done: 'on' }[j.status] ?? '';
  const bar = el('i'); bar.style.transform = `scaleX(${(done + left) / all})`;
  fill($('pane'), head(jobTitle(), text), error,
    canvas(
      [el('section.node', null, el('h3', null, undo ? 'To undo' : 'Approved'), people(j.items.map((i) => ({ label: i.label, status: i === current ? 'now' : i.status }))))],
      [el('section.node.res', null, el('h2', null, logo('n8n'), 'n8n', el('small', null, { queued: 'Waiting', running: 'Working', stopped: 'Stopped', done: 'Finished', expired: 'Never started' }[j.status])),
        el('div.track', { 'aria-hidden': 'true' }, bar),
        el('dl', null, row(undo ? 'Undone' : 'Written', '', String(done)), row('Skipped or refused', '', String(left)), row('Still to do', '', String(all - done - left))),
        canUndo && el('label.check-row', null, el('input', { type: 'checkbox', checked: state.undoEdit, onchange: (e) => { state.undoEdit = e.target.checked; } }), 'Have someone edit a record before the undo'),
        ['done', 'expired', 'stopped'].includes(j.status) && el('div.acts', null,
          j.status === 'stopped' && el('button.btn.go', { type: 'button', disabled: state.busy, onclick: () => act(async () => { await api(`jobs/${j.id}/restart`, {}); }) }, 'Restart'),
          canUndo && el('button.btn.go', { type: 'button', disabled: state.busy, onclick: () => act(async () => follow((await api(`jobs/${j.id}/undo`, { scenario: state.undoEdit ? 'edit' : 'none' })).id)) }, 'Undo this run'),
          j.recorded && state.recorded.undo && el('button.btn.go', { type: 'button', onclick: () => showRecorded(undo ? 'run' : 'undo') }, undo ? 'Back to the run' : 'See it undone'),
          j.status === 'done' && !undo && el('a.btn', { href: j.recorded ? '/data/recorded-undo.json' : `/api/jobs/${j.id}/undo.json`, download: '' }, 'Download undo file'),
          j.status !== 'stopped' && el('button.btn', { type: 'button', onclick: startOver }, 'Start over')))],
      ['Airtable', 'HubSpot'].map((name) => system(name, [row(undo ? 'Students put back' : 'Students updated', '', `${done} of ${all}`)])),
      [j.status === 'queued' || j.status === 'expired' ? '' : 'on'], look),
    el('section.node.panel', null, el('h3', null, j.recorded ? 'Log of the recorded run' : 'Log'), logList()));
}
const waitLeft = () => { const u = state.logs.at(-1)?.until; return u && state.job?.status === 'running' ? Math.ceil((new Date(u) - Date.now()) / 1000) : 0; };
const waitText = () => `The CRM asked n8n to slow down. Trying again in ${waitLeft()} seconds.`;
const logList = () => el('ol.log', { 'aria-live': 'polite' }, ...state.logs.map((l) => el(`li.${l.level}`, { id: `log-${l.id}` }, el('time', { datetime: l.at }, clock(l.at)), el('span', null, l.text))));

// --- sending and following a job ---

let widget = null;
function mountPersonCheck() {
  const box = $('person');
  if (!box || box.dataset.on || !state.status?.site_key) return;
  box.dataset.on = '1';
  const render = () => { widget = turnstile.render(box, { sitekey: state.status.site_key, theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', size: 'flexible', callback: (t) => { state.turnstile = t; }, 'expired-callback': () => { state.turnstile = ''; } }); };
  if (window.turnstile) render();
  else document.head.append(el('script', { src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', async: true, onload: render, onerror: () => { state.error = 'The “are you a person” check did not load. An ad blocker may be stopping it.'; drawPane(); } }));
}

async function act(fn) {
  state.busy = true; state.error = ''; drawPane();
  try { await fn(); } catch (e) { state.error = e.message; }
  state.busy = false; drawIndex(); drawPane();
  if (state.job && !state.job.recorded) tick();
}
const send = () => act(async () => {
  if (!state.turnstile) throw new Error('Finish the “are you a person” check, then press the button again.');
  const token = state.turnstile; state.turnstile = '';
  try {
    const { id } = await api('jobs', { list: state.list, scenario: state.scenario, turnstile: token, approved: approved().map((g) => ({ group: g.id, members: choice(g).members, picks: choice(g).picks })) });
    await follow(id);
  } catch (e) { if (widget !== null) turnstile.reset(widget); throw e; }
});

async function follow(id) {
  const job = await api(`jobs/${id}`);
  state.logs = job.logs; state.job = job; job.logs_seen = job.logs.length;
  history.replaceState(null, '', `#run=${id}`);
  for (const r of $('lists').querySelectorAll('input')) r.disabled = true;
  // A run opened from its address has no choices on this page yet, so they are rebuilt from it.
  if (job.list !== state.list) await loadList(job.list);
  for (const i of job.items) { const g = state.groups.find((x) => i.members.every((m) => x.members.includes(m))); if (g) Object.assign(choice(g), { decision: 'same', members: i.members }); }
  show('write');
}

async function tick() {
  clearTimeout(poll);
  const j = state.job;
  if (!j || j.recorded) return;
  try {
    const next = await api(`jobs/${j.id}?after=${state.logs.at(-1)?.id ?? 0}`);
    if (state.job !== j) return;
    const moved = next.status !== j.status || next.logs.length;
    state.logs.push(...next.logs); next.logs_seen = state.logs.length; state.job = next;
    if (moved || next.ahead !== j.ahead) { drawIndex(); drawPane(); }
  } catch (e) { state.error = e.message; drawPane(); }
  if (['queued', 'running'].includes(state.job.status)) poll = setTimeout(tick, document.hidden ? 5000 : 1200);
}

function startOver() {
  clearTimeout(poll);
  Object.assign(state, { job: null, logs: [], choices: {}, error: '', turnstile: '' }); widget = null;
  history.replaceState(null, '', location.pathname);
  for (const r of $('lists').querySelectorAll('input')) { r.disabled = false; r.checked = r.value === state.list; }
  $('person')?.remove();
  show(state.groups[0].id);
}

async function showRecorded(which) {
  const job = { ...state.recorded[which], recorded: true };
  state.logs = job.logs; job.logs_seen = job.logs.length;
  if (job.list !== state.list) await loadList(job.list);
  state.choices = {}; state.job = job;
  for (const i of job.items) { const g = state.groups.find((x) => i.members.every((m) => x.members.includes(m))); if (g) Object.assign(choice(g), { decision: 'same', members: i.members }); }
  for (const r of $('lists').querySelectorAll('input')) { r.disabled = true; r.checked = r.value === job.list; }
  show('write');
}
const watchRecorded = () => { state.error = ''; showRecorded('run'); };

// --- start ---

async function loadList(id) {
  const res = await fetch(`/data/${id}.json`);
  state.list = id; state.records = await res.json(); state.groups = findGroups(state.records); state.choices = {};
  for (const r of $('lists').querySelectorAll('input')) r.checked = r.value === id;
  show(state.groups[0].id);
}
async function refreshStatus() {
  try { state.status = await api('status'); } catch { state.status = null; }
  drawAwake();
  if (!state.job && state.view === 'write') drawPane();
}
new ResizeObserver(() => drawWires()).observe($('pane'));
document.fonts.ready.then(() => drawWires());
$('lists').addEventListener('change', (e) => loadList(e.target.value));
$('theme').addEventListener('click', () => {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('theme', t); } catch { /* storage blocked */ }
});
(async () => {
  const get = (p) => fetch(p).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [m, recorded] = await Promise.all([get('/data/misses.json'), get('/data/recorded.json')]);
  misses = m ?? {}; state.recorded = recorded;
  await loadList('a');
  await refreshStatus();
  const run = location.hash.match(/^#run=([0-9a-f-]{36})$/);
  if (run) { try { await follow(run[1]); tick(); } catch (e) { state.error = e.message; show('write'); } }
  setInterval(refreshStatus, 20_000);
  // Keeps the countdown moving while n8n waits out a rate limit.
  setInterval(() => { if (waitLeft() > 0 && $('now')) $('now').textContent = waitText(); }, 500);
})();
