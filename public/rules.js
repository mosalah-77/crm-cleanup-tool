// Cleaning and matching rules. Plain JS, no imports: the same file runs in the browser, in the
// Cloudflare Worker, in Node (tests) and inside the n8n Code nodes (pasted in by scripts/build-workflows.js).

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const NAME_VARIANTS = { mohammed: 'mohamed', muhammad: 'mohamed', mohammad: 'mohamed', muhammed: 'mohamed' };
// Arabic spelling (after normalising) to the English key. A name that isn't here never matches across scripts.
const AR_TO_EN = {
  محمد: 'mohamed', احمد: 'ahmed', محمود: 'mahmoud', مصطفي: 'mostafa', علي: 'ali', عمر: 'omar', عمرو: 'amr', خالد: 'khaled',
  حسن: 'hassan', حسين: 'hussein', ابراهيم: 'ibrahim', يوسف: 'youssef', كريم: 'karim', طارق: 'tarek', هشام: 'hesham',
  سيد: 'sayed', سمير: 'samir', ياسر: 'yasser', وليد: 'walid', شريف: 'sherif', عادل: 'adel', جمال: 'gamal', نبيل: 'nabil',
  فاطمه: 'fatma', ساره: 'sara', مريم: 'mariam', نور: 'nour', ليلي: 'laila', هدي: 'hoda', مني: 'mona', دينا: 'dina',
  ياسمين: 'yasmine', سلمي: 'salma', هبه: 'heba', رانيا: 'rania', امينه: 'amina', نادين: 'nadine', ريم: 'reem',
  عبدالرحمن: 'abdelrahman', عبدالله: 'abdallah', فاروق: 'farouk', منصور: 'mansour',
};
const FIELDS = ['name', 'email', 'phone', 'course', 'start_date', 'status'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// Trims, collapses spaces and turns Arabic digits into 0-9.
function clean(s) {
  if (s == null) return '';
  return String(s).trim().replace(/\s+/g, ' ').replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));
}

// Lowercased email, or null when it doesn't look like one. Flag it, never guess.
function normEmail(s) {
  const e = clean(s).toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? e : null;
}

// Egyptian mobiles become +201XXXXXXXXX. Anything else returns null (flagged, never matched on).
function normPhone(s) {
  let d = clean(s).replace(/[\s\-().]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  if (/^01\d{9}$/.test(d)) d = '2' + d;
  return /^201\d{9}$/.test(d) ? '+' + d : null;
}

// YYYY-MM-DD, or null when the day and month could be swapped (03/04/2026) or the date doesn't exist.
function normDate(s) {
  const t = clean(s).toLowerCase();
  let y, m, d, x;
  if ((x = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/))) [, y, m, d] = x.map(Number);
  else if ((x = t.match(/^(\d{1,2}) ([a-z]{3})[a-z]* (\d{4})$/))) { d = +x[1]; m = MONTHS.indexOf(x[2]) + 1; y = +x[3]; }
  else if ((x = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) {
    d = +x[1]; m = +x[2]; y = +x[3];
    if (m > 12) [d, m] = [m, d];
    else if (d <= 12 && d !== m) return null;
  } else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

// Comparison key only; the original spelling is kept on the record.
function nameKey(s) {
  let n = clean(s).toLowerCase();
  if (/[؀-ۿ]/.test(n)) {
    n = n.replace(/[ً-ْٰـ]/g, '')
      .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/(^|\s)عبد\s+ال/g, '$1عبدال');
    return n.split(/\s+/).map((w) => AR_TO_EN[w] || (w.startsWith('ال') && AR_TO_EN[w.slice(2)]) || w).join(' ');
  }
  n = n.replace(/\babd\s*(?:el|al|ul)?[\s-]*(rahman|aziz|hamid|halim|kader|latif|moneim|fattah|nasser|salam|wahab|ghani)\b/g, 'abdel$1')
    .replace(/\b(el|al)[\s-]+/g, '').replace(/[^a-z\s]/g, ' ');
  return n.split(/\s+/).filter(Boolean).map((w) => NAME_VARIANTS[w] || w).join(' ');
}

function nameKeys(r) {
  return [nameKey(r.name), nameKey(r.name_ar)].filter(Boolean);
}

// One row cleaned: the new values, what changed and what a person should look at.
function cleanRecord(r) {
  const values = {}, changes = [], flags = [];
  const norm = { email: normEmail, phone: normPhone, start_date: normDate };
  const why = { email: 'not a complete email address', phone: 'not an Egyptian mobile number', start_date: 'day and month are unclear' };
  for (const f of [...FIELDS, 'name_ar']) {
    const before = r[f] == null ? '' : String(r[f]);
    const tidy = f === 'status' ? clean(before).toLowerCase() : clean(before);
    const fixed = tidy && norm[f] ? norm[f](tidy) : tidy;
    if (fixed === null) flags.push({ field: f, value: before, why: why[f] });
    values[f] = fixed === null ? before : fixed;
    if (values[f] !== before) changes.push({ field: f, before, after: values[f] });
  }
  return { values, changes, flags };
}

// First row that fits, as in the README's rule table.
function classify(a, b) {
  const ea = normEmail(a.email), eb = normEmail(b.email);
  const pa = normPhone(a.phone), pb = normPhone(b.phone);
  const ka = nameKeys(a), kb = nameKeys(b);
  const agree = ka.some((k) => kb.includes(k));
  if (ea && eb && pa && pb && ea !== eb && pa !== pb) return { result: 'Separate', reason: 'emails and phones all differ' };
  const sameEmail = ea && ea === eb, samePhone = pa && pa === pb;
  const shared = sameEmail && samePhone ? 'email and phone' : sameEmail ? 'email' : samePhone ? 'phone' : null;
  if (shared && agree) return { result: 'Likely same', reason: `Same ${shared} and a matching name.` };
  if (shared) return { result: 'Check', reason: `Same ${shared} but different names. They may be relatives, or share an office.` };
  const da = normDate(a.start_date);
  if (agree && clean(a.course) && clean(a.course).toLowerCase() === clean(b.course).toLowerCase() && da && da === normDate(b.start_date)
      && (!ea || !eb || !pa || !pb)) return { result: 'Check', reason: 'Same name, course and start date. One record has no email or phone to compare.' };
  return { result: 'Separate', reason: 'no rule matched' };
}

// Every pair that isn't separate.
// shortcut: O(n²) pair scan, fine for lists of a few hundred; block by email and phone if they grow.
function findPairs(records) {
  const pairs = [];
  for (let i = 0; i < records.length; i++)
    for (let j = i + 1; j < records.length; j++) {
      const c = classify(records[i], records[j]);
      if (c.result !== 'Separate') pairs.push({ a: records[i].record_key, b: records[j].record_key, ...c });
    }
  return pairs;
}

// Joins linked pairs into groups. Three or more records always go to Check.
function findGroups(records) {
  const pairs = findPairs(records);
  const parent = {};
  const find = (x) => ((parent[x] ??= x) === x ? x : (parent[x] = find(parent[x])));
  for (const p of pairs) parent[find(p.b)] = find(p.a);
  const groups = {};
  for (const r of records) if (parent[r.record_key]) (groups[find(r.record_key)] ??= []).push(r.record_key);
  return Object.values(groups).map((members) => {
    const own = pairs.filter((p) => members.includes(p.a));
    const sure = members.length === 2 && own[0].result === 'Likely same';
    // With three or more, only the ones that probably match start out ticked.
    const likely = members.filter((m) => own.some((p) => p.result === 'Likely same' && (p.a === m || p.b === m)));
    return {
      id: members[0], members, suggested: members.length === 2 ? members : likely, result: sure ? 'Likely same' : 'Check',
      reason: members.length > 2 ? `These ${members.length} records share contact details. Tick the ones that belong to the same student.` : own[0].reason,
    };
  });
}

const usable = (r, f) => {
  const v = cleanRecord(r);
  return v.values[f] && !v.flags.some((x) => x.field === f) ? v.values[f] : '';
};

// Keep a record HubSpot already has, then the fullest, then the oldest (lowest key).
function pickKeeper(records) {
  const score = (r) => (r.in_hubspot ? 100 : 0) + FIELDS.filter((f) => usable(r, f)).length;
  return [...records].sort((a, b) => score(b) - score(a) || (a.record_key < b.record_key ? -1 : 1))[0];
}

// Fields where the records hold different usable values, so a person has to choose.
function findConflicts(records) {
  return FIELDS.filter((f) => f !== 'name').flatMap((f) => {
    const options = [...new Set(records.map((r) => usable(r, f)).filter(Boolean))];
    return options.length > 1 ? [{ field: f, options }] : [];
  });
}

// The kept record after the merge. picks = { field: value a person chose }. Blanks never replace values.
function mergeRecords(records, keeper, picks = {}) {
  const others = records.filter((r) => r !== keeper);
  const own = cleanRecord(keeper).values, out = { name: own.name || others.map((r) => clean(r.name)).find(Boolean) || '' };
  if (own.name_ar || others.some((r) => clean(r.name_ar))) out.name_ar = own.name_ar || others.map((r) => clean(r.name_ar)).find(Boolean);
  for (const f of FIELDS.slice(1)) {
    const options = records.map((r) => usable(r, f)).filter(Boolean);
    const picked = options.includes(picks[f]) ? picks[f] : '';
    out[f] = picked || usable(keeper, f) || others.map((r) => usable(r, f)).find(Boolean) || own[f];
  }
  return out;
}

// "Abdel Rahman Ali" is first name "Abdel Rahman", last name "Ali".
function splitName(name) {
  const m = clean(name).match(/^((?:abd(?:el|al|ul)?\s+(?:el\s+|al\s+)?|عبد\s+)?\S+)\s*(.*)$/i);
  return m ? { firstname: m[1], lastname: m[2] } : { firstname: '', lastname: '' };
}

// Contact values as HubSpot should hold them. A bad email is left out, because HubSpot rejects it.
function toContact(r) {
  return { ...splitName(r.name || r.name_ar), email: normEmail(r.email) || '', phone: clean(r.phone) };
}

// Everything that has to be written for one approved person: old and new values, record by record.
// The Worker and n8n both run this; n8n refuses to write when the two answers differ.
function planPerson(records, picks, emailsTaken = []) {
  const keeper = pickKeeper(records);
  const merged = mergeRecords(records, keeper, picks);
  const airtable = records.map((r) => {
    const set = r === keeper ? merged : { duplicate_of: keeper.record_key };
    const key = Object.keys(set).filter((f) => (r[f] ?? '') !== set[f]);
    return { key: r.record_key, old: Object.fromEntries(key.map((f) => [f, r[f] ?? ''])), new: Object.fromEntries(key.map((f) => [f, set[f]])) };
  }).filter((c) => Object.keys(c.new).length);

  const contact = toContact(merged);
  const note = emailsTaken.includes(contact.email) ? 'Another HubSpot contact already has this email, so this one is saved without it.' : '';
  if (note) contact.email = '';
  // HubSpot allows an email on one contact only, so it leaves the duplicate before the kept contact gets it.
  const hubspot = records.filter((r) => r.in_hubspot && r !== keeper).map((r) => {
    const was = toContact(r), moved = was.email && was.email === contact.email;
    return { key: r.record_key, old: { duplicate_of: '', ...(moved && { email: was.email }) }, new: { duplicate_of: keeper.record_key, ...(moved && { email: '' }) } };
  });
  if (keeper.in_hubspot) {
    const was = toContact(keeper), f = Object.keys(contact).filter((k) => was[k] !== contact[k]);
    if (f.length) hubspot.push({ key: keeper.record_key, old: Object.fromEntries(f.map((k) => [k, was[k]])), new: Object.fromEntries(f.map((k) => [k, contact[k]])) });
  } else hubspot.push({ key: keeper.record_key, old: null, new: contact });
  return { keep: keeper.record_key, label: merged.name || merged.name_ar, airtable, hubspot, note };
}

// Where one record stands: 'write' (still as reviewed), 'already' (has the new values) or 'changed' (someone edited it).
// before/after null means the record should not exist.
function compareLive(live, before, after) {
  const same = (want) => (want === null ? !live : !!live && Object.keys(want).every((k) => clean(live[k]).toLowerCase() === clean(want[k]).toLowerCase()));
  if (same(after)) return 'already';
  return same(before) ? 'write' : 'changed';
}

if (typeof module === 'object' && module) module.exports = {
  FIELDS, clean, normEmail, normPhone, normDate, nameKey, cleanRecord, classify, findPairs, findGroups,
  pickKeeper, findConflicts, mergeRecords, splitName, toContact, planPerson, compareLive,
};
