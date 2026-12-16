// Works out this person's changes again from the live records, and refuses if the answer isn't the approved one.
const { item } = $('Next person').first().json;
const at = $('Read Airtable').first().json, hs = $('Read HubSpot').first().json;
const out = (action, extra = {}) => [{ json: { action, ...extra } }];
const since = $('Next person').first().json.kind === 'undo' ? 'after the run' : 'after it was reviewed';
const report = (status, text, note = '') => ({ status, seq: item.seq, note, text: `${item.label}: ${text}` });

for (const [system, res] of [['Airtable', at], ['HubSpot', hs]]) {
  if (res.statusCode === 429) return out('wait', { system, seconds: Number(res.headers['retry-after']) || (system === 'Airtable' ? 30 : 10) });
  if (res.statusCode >= 400) throw new Error(`${system} answered ${res.statusCode} to a read`);
}

const fields = ['name', 'name_ar', 'email', 'phone', 'course', 'start_date', 'status', 'duplicate_of'];
const equal = (live, want) => fields.every((f) => (live[f] ?? '') === (want[f] ?? ''));
const liveRows = Object.fromEntries(at.body.records.map((r) => [r.fields.record_key, r.fields]));
const atWrites = [];
for (const row of item.rows) {
  const live = liveRows[row.record_key], change = item.airtable.find((c) => c.key === row.record_key);
  if (live && equal(live, { ...row, ...change?.new })) continue; // nothing to do, or done before a restart
  if (!live || !equal(live, row)) return out('report', { report: report('changed', `skipped. Someone edited the record in Airtable ${since}.`, 'Edited since') });
  atWrites.push({ fields: { record_key: change.key, ...change.new } });
}

const contacts = Object.fromEntries((hs.body.results ?? []).map((c) => [c.properties.demo_key, { id: c.id, ...c.properties }]));
const hsWrites = [];
for (const c of item.hubspot) {
  const state = compareLive(contacts[c.key], c.old, c.new);
  if (state === 'already') continue;
  if (state === 'changed') return out('report', { report: report('changed', `skipped. Someone edited the contact in HubSpot ${since}.`, 'Edited since') });
  hsWrites.push(c.new === null
    ? { what: 'removed', url: 'https://api.hubapi.com/crm/v3/objects/contacts/batch/archive', body: { inputs: [{ id: contacts[c.key].id }] } }
    : { what: c.old === null ? 'created' : 'updated', url: 'https://api.hubapi.com/crm/v3/objects/contacts/batch/upsert', body: { inputs: [{ idProperty: 'demo_key', id: c.key, properties: { demo_key: c.key, ...c.new } }] } });
}

if (!atWrites.length && !hsWrites.length) return out('report', { report: report('already', 'both systems already hold these values, so nothing was written twice.', 'Already written') });

const untouched = atWrites.length === item.airtable.length && hsWrites.length === item.hubspot.length;
if ($('Next person').first().json.kind === 'write' && untouched) {
  const mine = planPerson(item.rows.map((r) => ({ ...liveRows[r.record_key], ...(r.in_hubspot && { in_hubspot: true }) })), item.picks, item.taken);
  const shape = (p) => JSON.stringify([p.keep, p.airtable.map((c) => [c.key, Object.entries(c.new).sort()]), p.hubspot.map((c) => [c.key, c.new && Object.entries(c.new).sort()])]);
  if (shape(mine) !== shape(item)) return out('report', { report: report('failed', 'not written. n8n worked out a different answer from the live records.', 'Rules disagree') });
}

const hsText = !hsWrites.length ? 'HubSpot already had the new values' : `HubSpot contact ${[...new Set(hsWrites.map((w) => w.what))].join(' and ')}`;
const atText = !atWrites.length ? 'Airtable already had the new values' : `${atWrites.length} Airtable ${atWrites.length === 1 ? 'record' : 'records'} updated`;
return out('write', { at_writes: atWrites, hs_writes: hsWrites, report: report('done', `${atText}, ${hsText}.${item.note ? ' ' + item.note : ''}`, item.note) });
