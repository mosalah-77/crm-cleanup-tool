// Writes the three made-up lists and their answer keys. Run: node scripts/make-lists.js
// The answer key comes from who each row was made from, never from what the rules decide.
// Emails are example.com and phones start 0100 000, so nobody real is in here.
const fs = require('node:fs');
const path = require('node:path');

const FIRST = [['Ahmed', 'أحمد'], ['Mahmoud', 'محمود'], ['Mostafa', 'مصطفى'], ['Ali', 'علي'], ['Omar', 'عمر'], ['Amr', 'عمرو'], ['Khaled', 'خالد'],
  ['Hassan', 'حسن'], ['Ibrahim', 'إبراهيم'], ['Youssef', 'يوسف'], ['Karim', 'كريم'], ['Tarek', 'طارق'], ['Hesham', 'هشام'], ['Samir', 'سمير'],
  ['Walid', 'وليد'], ['Sherif', 'شريف'], ['Fatma', 'فاطمة'], ['Sara', 'سارة'], ['Mariam', 'مريم'], ['Nour', 'نور'], ['Laila', 'ليلى'], ['Hoda', 'هدى'],
  ['Mona', 'منى'], ['Dina', 'دينا'], ['Yasmine', 'ياسمين'], ['Salma', 'سلمى'], ['Heba', 'هبة'], ['Rania', 'رانيا'], ['Amina', 'أمينة'], ['Reem', 'ريم']];
const LAST = [['Farouk', 'فاروق'], ['Mansour', 'منصور'], ['Gamal', 'جمال'], ['Nabil', 'نبيل'], ['Adel', 'عادل'], ['Yasser', 'ياسر'], ['Hussein', 'حسين'],
  ['Samir', 'سمير'], ['Khaled', 'خالد'], ['Ibrahim', 'إبراهيم'], ['Tarek', 'طارق']];
const COURSES = ['IELTS Prep', 'Business English', 'Excel Basics', 'Graphic Design'];
const STATUS = ['active', 'active', 'active', 'completed', 'dropped'];
const AR = '٠١٢٣٤٥٦٧٨٩';
const arabicDigits = (s) => s.replace(/\d/g, (d) => AR[d]);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dates = {
  slash: (d) => d.split('-').reverse().join('/'),
  words: (d) => `${+d.slice(8)} ${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`,
};
const phones = {
  spaced: (p) => `+20 ${p.slice(1, 4)} ${p.slice(4, 7)} ${p.slice(7)}`,
  zeros: (p) => '0020' + p.slice(1),
  dashes: (p) => `${p.slice(0, 4)}-${p.slice(4, 7)}-${p.slice(7)}`,
  arabic: arabicDigits,
};

let serial = 0;
function person(i, over = {}) {
  const [f, fAr] = FIRST[i % FIRST.length], [l, lAr] = LAST[(i * 7 + Math.floor(i / FIRST.length)) % LAST.length];
  const n = ++serial;
  const p = {
    name: `${f} ${l}`, name_ar: `${fAr} ${lAr}`, phone: '0100000' + String(1000 + n),
    course: COURSES[n % 4], start_date: `2026-${String(1 + (n % 9)).padStart(2, '0')}-${String(13 + (n % 15)).padStart(2, '0')}`, status: STATUS[n % 5], ...over,
  };
  p.email = over.email ?? p.name.toLowerCase().replace(/[^a-z]+/g, '.') + `.${n}@example.com`;
  return p;
}

// A row as somebody typed it. Every row gets a little ordinary mess, the same each time this runs.
function mess(p, i) {
  const r = { ...p };
  if (i % 4 === 1) r.phone = phones.spaced(r.phone);
  if (i % 7 === 3) r.phone = phones.arabic(p.phone);
  if (i % 9 === 4) r.phone = phones.dashes(p.phone);
  if (i % 3 === 1) r.start_date = dates.slash(r.start_date);
  if (i % 8 === 5) r.start_date = dates.words(p.start_date);
  if (i % 6 === 2) r.name = `  ${r.name} `;
  if (i % 10 === 7) r.email = r.email.replace(/^./, (c) => c.toUpperCase());
  if (i % 11 === 6) r.status = r.status[0].toUpperCase() + r.status.slice(1) + ' ';
  return r;
}

// rows: [{who, row}] with the repeats spread through the list, so they aren't next to each other.
function build(list, size, specials, extra = () => ({})) {
  serial = { a: 0, b: 1000, c: 2000 }[list];
  const groups = specials(person);
  const rows = [], later = [];
  for (const g of groups) g.rows.forEach((row, k) => (k ? later : rows).push({ who: g.same ? g.id : `${g.id}/${k}`, row, note: g.note }));
  for (let i = 0; rows.length + later.length < size; i++) rows.push({ who: `${list}-p${i}`, row: mess(person(i), i) });
  later.forEach((x, k) => rows.splice(Math.floor(rows.length * 0.45) + k * 2, 0, x));
  const out = rows.map((x, i) => {
    const { name, name_ar, email, phone, course, start_date, status, in_hubspot } = x.row;
    const base = { record_key: `demo-${list}-${String(i + 1).padStart(3, '0')}`, name, email, phone, course, start_date, status, ...extra(x.row, i) };
    if (list === 'b') base.name_ar = name_ar ?? '';
    if (in_hubspot) base.in_hubspot = true;
    return base;
  });
  const who = {};
  rows.forEach((x, i) => (who[out[i].record_key] = x.who));
  const same = Object.values(Object.groupBy(Object.keys(who), (k) => who[k])).filter((g) => g.length > 1);
  const notes = [...new Set(rows.map((x) => x.note).filter(Boolean))].map((n) => ({ note: n, rows: rows.flatMap((x, i) => (x.note === n ? [out[i].record_key] : [])) }));
  return { out, answers: { same_person: same, planted: notes } };
}

const lists = {};

lists.a = build('a', 80, (P) => {
  const g = [];
  const add = (id, same, note, ...rows) => g.push({ id: `a-${id}`, same, note, rows });
  let p = P(0, { name: 'Mohamed Ahmed' });
  add('mohamed', true, 'Same phone, one in +20 form; Muhammad and Mohamed', { ...p, email: '' }, { ...p, name: 'Muhammad Ahmed', phone: phones.spaced(p.phone), start_date: dates.slash(p.start_date) });
  p = P(17);
  add('arabic-digits', true, 'Phone typed in Arabic digits', p, { ...p, name: ` ${p.name}`, phone: phones.arabic(p.phone), email: p.email.toUpperCase() });
  p = P(0, { name: 'Abdel Rahman Ali' });
  add('abdel', true, 'One name spelt three ways, so three records', { ...p, email: '' }, { ...p, name: 'Abdelrahman Ali', phone: phones.zeros(p.phone) }, { ...p, name: 'Abd El Rahman Ali', phone: phones.spaced(p.phone), email: '' });
  p = P(4, { name: 'Omar Hassan', email: 'hassan.family@example.com' });
  add('siblings', false, 'Brother and sister on one phone and email', p, { ...p, name: 'Laila Hassan', course: 'Graphic Design' });
  p = P(25);
  add('email-only', true, 'Same email, phone missing from one', { ...p, phone: '' }, { ...p, start_date: dates.words(p.start_date) });
  p = P(9);
  add('changed-both', true, 'They changed both their phone number and their email', p, { ...p, phone: '01000009001', email: 'youssef.new@example.com' });
  p = P(11);
  add('no-contact', true, 'Same name, course and start date; contact details missing', { ...p, phone: '' }, { ...p, email: '' });
  p = P(0, { name: 'Mohamed Ahmed', course: 'Excel Basics', start_date: '2026-05-17' });
  add('two-mohameds', false, 'Two different people called Mohamed Ahmed', p, { ...P(0, { name: 'Mohamed Ahmed', email: 'mo.ahmed.giza@example.com' }) });
  p = P(22);
  add('status', true, 'Branches disagree on status', { ...p, status: 'active' }, { ...p, status: 'dropped', phone: phones.dashes(p.phone) });
  p = P(26);
  add('new-email', true, 'Same phone, new email', p, { ...p, email: 'heba.work@example.com', name: p.name.toUpperCase() });
  p = P(0, { name: 'Sara El Sayed' });
  add('spelling', true, 'Sara and Sarah: a spelling the rules leave to a person', p, { ...p, name: 'Sarah Sayed', email: '' });
  p = P(13);
  add('date-unclear', true, 'One start date could be 3 April or 4 March', { ...p, start_date: '2026-04-03' }, { ...p, start_date: '03/04/2026' });
  p = P(7);
  add('plain-1', true, 'Plain repeat with stray spaces', p, { ...p, name: `${p.name}  `, email: ` ${p.email}` });
  return g;
});

lists.b = build('b', 60, (P) => {
  const g = [];
  const add = (id, same, note, ...rows) => g.push({ id: `b-${id}`, same, note, rows });
  let p = P(16);
  add('two-scripts', true, 'Arabic name in one record, English in the other', { ...p, name: '' }, { ...p, name_ar: '', phone: phones.spaced(p.phone) });
  p = P(0, { name: 'Mohamed Ahmed', name_ar: 'محمد أحمد' });
  add('mohamed-ar', true, 'محمد أحمد and Mohammed Ahmed', { ...p, name: '', phone: phones.arabic(p.phone) }, { ...p, name: 'Mohammed Ahmed', name_ar: '', email: '' });
  add('mohamed-other', false, 'A different Mohamed Ahmed', P(0, { name: 'Mohamed Ahmed', name_ar: 'محمد احمد', email: 'mohamed.a.alex@example.com' }));
  p = P(0, { name: 'Abdelrahman Mansour', name_ar: 'عبد الرحمن منصور' });
  add('abdelrahman', true, 'عبد الرحمن written as two words, Abd El Rahman as three', { ...p, name: '' }, { ...p, name: 'Abd El Rahman Mansour', name_ar: '' });
  p = P(18, { name: 'Mariam Nabil', name_ar: 'مريم نبيل' });
  add('siblings', false, 'Sisters on their mother’s phone', { ...p, email: '' }, { ...p, name: 'Salma Nabil', name_ar: 'سلمى نبيل', course: 'IELTS Prep', email: 'salma.nabil@example.com' });
  p = P(0, { name: 'Ziad Fawzy', name_ar: 'زياد فوزي' });
  add('unknown-name', true, 'A name outside the table: same phone, so a person checks', { ...p, name: '' }, { ...p, name_ar: '' });
  p = P(0, { name: 'Hany Shaker', name_ar: 'هاني شاكر' });
  add('unknown-no-contact', true, 'One record has a name the rules don’t know and no contact details', { ...p, name: '', email: '' }, { ...p, name_ar: '', phone: '' });
  p = P(20, { name: 'Laila Farouk', name_ar: 'ليلى فاروق' });
  add('marks', true, 'لَيلى with vowel marks, and ليلي with a different last letter', { ...p, name: '', name_ar: 'لَيلى فاروق' }, { ...p, name_ar: 'ليلي فاروق', email: '' });
  p = P(28);
  add('no-contact', true, 'Same person in two scripts; contact details missing', { ...p, name: '', phone: '' }, { ...p, name_ar: '', email: '' });
  p = P(2);
  add('email', true, 'Same email in two scripts', { ...p, name: '', phone: '' }, { ...p, name_ar: '' });
  return g;
});

lists.c = build('c', 90, (P) => {
  const g = [];
  const H = { in_hubspot: true };
  const add = (id, same, note, ...rows) => g.push({ id: `c-${id}`, same, note, rows });
  let p = P(1);
  add('status', true, 'HubSpot says active, the partner says dropped', { ...p, ...H, status: 'active' }, { ...p, status: 'dropped', phone: phones.spaced(p.phone) });
  p = P(23);
  add('blank-phone', true, 'HubSpot has no phone, the partner does', { ...p, ...H, phone: '' }, { ...p, email: p.email.toUpperCase() });
  p = P(3, { email: 'office@example.com' });
  add('office', false, 'Three colleagues on one office email', { ...p, ...H }, { ...P(24), email: 'office@example.com' }, { ...P(12), email: 'Office@example.com' });
  p = P(6);
  add('bad-email', true, 'The partner’s email is cut short', { ...p, ...H }, { ...p, email: p.email.replace('.com', '') });
  p = P(27);
  add('inside-hubspot', true, 'Both records are already in HubSpot', { ...p, ...H, email: '' }, { ...p, ...H, phone: phones.zeros(p.phone) });
  p = P(14);
  add('new-phone', true, 'Same email, new phone', { ...p, ...H }, { ...p, phone: '01000009002' });
  p = P(21);
  add('changed-both', true, 'They changed both their phone number and their email', { ...p, ...H }, { ...p, phone: '01000009003', email: 'hoda.m@example.com' });
  p = P(8);
  add('two-ibrahims', false, 'Same name, course and date, but two people', { ...p, phone: '' }, { ...P(8, { name: p.name, course: p.course, start_date: p.start_date, email: 'ibrahim.cairo@example.com' }) });
  p = P(15);
  add('date', true, 'Partner writes dates the other way round', { ...p, ...H }, { ...p, start_date: dates.slash(p.start_date) });
  p = P(29);
  add('foreign-phone', true, 'A London landline in one record', { ...p, ...H, phone: '+44 20 0000 0000' }, { ...p });
  p = P(19);
  add('parent', false, 'A parent enrolled with a child’s phone', { ...p, ...H }, { ...p, name: 'Samia Fathy', email: 'samia.f@example.com', course: 'Excel Basics' });
  return g;
}, (row, i) => ({ source: row.in_hubspot ? 'HubSpot' : 'Partner list' }));

// Some of list C's ordinary rows are in HubSpot already, and a few carry list C's own mess.
lists.c.out.forEach((r, i) => {
  if (lists.c.answers.planted.some((x) => x.rows.includes(r.record_key))) return;
  if (i % 4 === 0) { r.in_hubspot = true; r.source = 'HubSpot'; r.email = r.email.toLowerCase(); }
  else if (i % 13 === 2) r.email = r.email.replace('@', ' at ');
  else if (i % 9 === 1) r.phone = '';
});

const root = path.join(__dirname, '..');
for (const [id, { out, answers }] of Object.entries(lists)) {
  const rows = (x) => '[\n' + x.map((r) => '  ' + JSON.stringify(r)).join(',\n') + '\n]\n';
  fs.writeFileSync(path.join(root, 'public/data', `${id}.json`), rows(out));
  fs.writeFileSync(path.join(root, 'answers', `${id}.json`), JSON.stringify(answers, null, 2) + '\n');
}
console.log(Object.entries(lists).map(([k, v]) => `${k}: ${v.out.length} rows, ${v.answers.same_person.length} people with repeats`).join('\n'));
