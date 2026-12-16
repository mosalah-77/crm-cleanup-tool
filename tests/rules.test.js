const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../public/rules.js');
const { score } = require('../scripts/score.js');

test('cleaning: digits, email, phone', () => {
  assert.equal(R.clean('  ٠١٢   x '), '012 x');
  assert.equal(R.normEmail(' Sara@Example.COM '), 'sara@example.com');
  assert.equal(R.normEmail('sara@example'), null);
  for (const p of ['٠١٠ ١٢٣٤ ٥٦٧٨', '+20 10 1234 5678', '00201012345678', '010-1234-5678']) assert.equal(R.normPhone(p), '+201012345678');
  assert.equal(R.normPhone('+44 20 7946 0000'), null);
});

test('dates: unclear ones are flagged, never guessed', () => {
  assert.equal(R.normDate('15/02/2026'), '2026-02-15');
  assert.equal(R.normDate('02/15/2026'), '2026-02-15');
  assert.equal(R.normDate('3 Mar 2026'), '2026-03-03');
  assert.equal(R.normDate('03/03/2026'), '2026-03-03');
  assert.equal(R.normDate('03/04/2026'), null);
  assert.equal(R.normDate('31/02/2026'), null);
  const row = R.cleanRecord({ start_date: '03/04/2026' });
  assert.equal(row.values.start_date, '03/04/2026');
  assert.equal(row.flags.length, 1);
});

test('name keys: variants, two scripts, unknown names', () => {
  assert.equal(R.nameKey('Muhammad El Sayed'), R.nameKey('mohamed sayed'));
  assert.equal(R.nameKey('Abd El-Rahman Ali'), 'abdelrahman ali');
  assert.equal(R.nameKey('محمد أحمد'), R.nameKey('Mohammed Ahmed'));
  assert.equal(R.nameKey('عبد الرحمن علي'), 'abdelrahman ali');
  assert.equal(R.nameKey('السيد'), 'sayed');
  assert.equal(R.nameKey('لَيلى'), 'laila');
  assert.notEqual(R.nameKey('زياد'), R.nameKey('Ziad'));
});

const A = { record_key: '1', name: 'Mohamed Ahmed', email: 'm@example.com', phone: '01012345678' };
test('matching: first rule that fits', () => {
  const is = (a, b) => R.classify(a, b).result;
  assert.equal(is(A, { name: 'Mohamed Ahmed', email: 'o@example.com', phone: '01099999999' }), 'Separate');
  assert.equal(is(A, { name: 'Muhammad Ahmed', email: 'M@example.com ' }), 'Likely same');
  assert.equal(is(A, { name_ar: 'محمد أحمد', phone: '+201012345678' }), 'Likely same');
  assert.equal(is(A, { name: 'Sara Ahmed', phone: '+201012345678' }), 'Check');
  const course = { course: 'IELTS', start_date: '2026-01-10' };
  assert.equal(is({ name: 'Ali', email: 'a@example.com', ...course }, { name: 'ali', ...course }), 'Check');
  assert.equal(is({ name: 'Ali' }, { name: 'Ali' }), 'Separate');
});

test('three linked records go to a person', () => {
  const [g] = R.findGroups([A, { ...A, record_key: '2' }, { ...A, record_key: '3' }]);
  assert.equal(g.members.length, 3);
  assert.equal(g.result, 'Check');
  assert.equal(g.suggested.length, 3);
});

test('three people on one office email: nothing is ticked for them', () => {
  const at = (n, name) => ({ record_key: n, name, email: 'office@example.com', phone: `0101234567${n}` });
  const [g] = R.findGroups([at('1', 'Ali Tarek'), at('2', 'Yasmine Nabil'), at('3', 'Hesham Samir')]);
  assert.deepEqual(g.suggested, []);
});

test('merging: blanks and bad values never win, and only a held value can be picked', () => {
  const b = { record_key: '2', name: 'Mohamed Ahmed', email: 'm@example', phone: '', status: 'dropped', course: 'Excel', start_date: '2026-01-13' };
  const a = { ...A, status: 'active' };
  assert.equal(R.mergeRecords([a, b], b).email, 'm@example.com');
  assert.equal(R.mergeRecords([a, b], b).phone, '+201012345678');
  assert.equal(R.mergeRecords([a, b], b, { status: 'active' }).status, 'active');
  assert.equal(R.mergeRecords([a, b], b, { status: 'hacked' }).status, 'dropped');
});

test('an email moves off the HubSpot duplicate before the kept contact gets it', () => {
  const plan = R.planPerson([
    { record_key: '1', name: 'Heba Adel', phone: '01000000001', email: '', course: 'x', status: 'active', start_date: '2026-01-13', in_hubspot: true },
    { record_key: '2', name: 'Heba Adel', phone: '01000000001', email: 'h@example.com', in_hubspot: true },
  ], {});
  assert.deepEqual(plan.hubspot.map((c) => [c.key, c.new.email]), [['2', ''], ['1', 'h@example.com']]);
});

test('live comparison: write, already, changed', () => {
  assert.equal(R.compareLive({ phone: '1' }, { phone: '1' }, { phone: '2' }), 'write');
  assert.equal(R.compareLive({ phone: '2' }, { phone: '1' }, { phone: '2' }), 'already');
  assert.equal(R.compareLive({ phone: '3' }, { phone: '1' }, { phone: '2' }), 'changed');
  assert.equal(R.compareLive(undefined, null, { phone: '2' }), 'write');
  assert.equal(R.compareLive(undefined, { phone: '2' }, null), 'already');
});

test('answer keys: no wrong "Likely same", and one known miss per list', () => {
  for (const id of ['a', 'b', 'c']) {
    const s = score(id);
    assert.equal(s.likely_wrong, 0, id);
    assert.equal(s.missed.length, 1, id);
    assert.deepEqual(s.unplanned, [], id);
  }
});

test('sample lists: every value is a plausible typo, not a generator bug', () => {
  for (const id of ['a', 'b', 'c']) for (const r of require(`../public/data/${id}.json`)) {
    assert.ok(!/undefined|NaN|null/.test(JSON.stringify(r)), r.record_key);
    assert.ok(R.normDate(r.start_date) || r.start_date === '03/04/2026', `${r.record_key} ${r.start_date}`);
    assert.ok(!r.phone || R.normPhone(r.phone) || r.phone.startsWith('+44'), `${r.record_key} ${r.phone}`);
    if (r.email) assert.match(r.email, /example(\.com)?$/i);
  }
});
