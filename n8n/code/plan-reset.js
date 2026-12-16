// Compares the live demo records with the seed list and lists the writes that put them back.
const { list } = $('Start').first().json.job;
const seed = $('Get the seed list').all().map((i) => i.json);
const bySeed = Object.fromEntries(seed.map((r) => [r.record_key, r]));
const FIELD = ['name', 'name_ar', 'email', 'phone', 'course', 'start_date', 'status', 'source', 'duplicate_of'];
const BASE = '__AIRTABLE_URL__';
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

const live = {}, strays = [];
for (const r of $('Read Airtable rows').all().flatMap((i) => i.json.records ?? [])) {
  const k = r.fields.record_key;
  if (!String(k).startsWith('demo-')) continue;
  if (!bySeed[k] || live[k]) strays.push(r.id); else live[k] = r.fields;
}
const rows = seed.filter((r) => !live[r.record_key] || FIELD.some((f) => (live[r.record_key][f] ?? '') !== (r[f] ?? '')))
  .map((r) => ({ fields: { record_key: r.record_key, list, ...Object.fromEntries(FIELD.map((f) => [f, r[f] ?? ''])) } }));

const contacts = Object.fromEntries($('Read HubSpot contacts').all().flatMap((i) => i.json.results ?? []).map((c) => [c.properties.demo_key, { id: c.id, ...c.properties }]));
const extra = Object.values(contacts).filter((c) => !bySeed[c.demo_key]?.in_hubspot).map((c) => ({ id: c.id }));
const want = seed.filter((r) => r.in_hubspot).map((r) => ({ key: r.record_key, ...toContact(r), duplicate_of: '' }))
  .filter(({ key, ...w }) => !contacts[key] || Object.keys(w).some((f) => clean(contacts[key][f]).toLowerCase() !== clean(w[f]).toLowerCase()));
const upsert = (a) => ({ inputs: a.map(({ key, ...w }) => ({ idProperty: 'demo_key', id: key, properties: { demo_key: key, ...w } })) });

const total = rows.length + strays.length + extra.length + want.length;
if (total > 300) throw new Error(`The reset would change ${total} records. The limit is 300, so nothing was written.`);

const HS = 'https://api.hubapi.com/crm/v3/objects/contacts/batch/';
const ops = [
  ...chunk(strays, 10).map((ids) => ({ system: 'airtable', method: 'DELETE', url: `${BASE}?${ids.map((id) => `records[]=${id}`).join('&')}`, body: {} })),
  ...chunk(rows, 10).map((records) => ({ system: 'airtable', method: 'PATCH', url: BASE, body: { performUpsert: { fieldsToMergeOn: ['record_key'] }, records } })),
  ...(extra.length ? [{ system: 'hubspot', method: 'POST', url: HS + 'archive', body: { inputs: extra } }] : []),
  // Contacts that give up an email go first, because HubSpot allows each email once.
  ...[want.filter((w) => !w.email), want.filter((w) => w.email)].filter((a) => a.length).map((a) => ({ system: 'hubspot', method: 'POST', url: HS + 'upsert', body: upsert(a) })),
];
const parts = [rows.length && `${rows.length} Airtable rows put back`, strays.length && `${strays.length} extra rows removed`, extra.length && `${extra.length} HubSpot contacts from the last run removed`, want.length && `${want.length} HubSpot contacts put back`].filter(Boolean);
const text = `Reset list ${list.toUpperCase()} to its starting state: ${parts.join(', ') || 'nothing had changed'}.`;
return (ops.length ? ops : [{ system: 'none' }]).map((op) => ({ json: { ...op, text } }));
