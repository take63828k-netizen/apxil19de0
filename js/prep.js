import { addDays, daysBetween } from './dates.js';

// テストと入試に合わせて出題を早める（設計書 6.9）。記憶の計算（FSRS）の値は変えず、出題を選ぶときだけ使う。
export const PREP_DAYS = 14;
// 入試の一通り復習：全カードを34日間へ均等に割り振り、入試の7日前の日に終える（固定の仕様。設定では変えない）。
// 初日は入試の40日前（入試 2027-01-21 なら 2026-12-12）。3教科を毎日同じ割合で混ぜ、教科の中の順は
// card_id から決まるくじ引きの順にする（2026-12-12 パパの決定。以前は26日前から20日間、単元の順）
export const EXAM_DONE_BEFORE = 7;
export const EXAM_SPREAD_DAYS = 34;
export const EXAM_PREP_DAYS = EXAM_DONE_BEFORE + EXAM_SPREAD_DAYS - 1;

// card_id の固定のハッシュ（FNV-1a の後に murmur3 の仕上げで混ぜる）。端末や日が変わっても同じ順になる。
// FNV-1a だけでは his_001・his_002 のような続き番号が近い順位に固まり、1日目が同じ単元に偏った
function hashId(id) {
  let h = 2166136261;
  for (const ch of String(id)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

// 一通り復習の順：教科ごとにくじ引きの順位を付け、(順位+0.5)/教科の枚数 で3教科を混ぜる。値は 0 からの通し番号
export function examOrder(cards) {
  const bySubject = new Map();
  for (const c of cards.values()) {
    if (c.retired) continue;
    if (!bySubject.has(c.subject)) bySubject.set(c.subject, []);
    bySubject.get(c.subject).push({ id: c.card_id, h: hashId(c.card_id) });
  }
  const byId = (a, b) => a.h - b.h || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const keyed = [];
  for (const list of bySubject.values()) {
    list.sort(byId);
    list.forEach((x, i) => keyed.push({ ...x, key: (i + 0.5) / list.length }));
  }
  keyed.sort((a, b) => a.key - b.key || byId(a, b));
  return new Map(keyed.map((x, i) => [x.id, i]));
}

// テストの日の前日まで有効。当日からは使わない
export function activeTest(settings, today) {
  const { testDate, testSubject, testFrom, testTo } = settings;
  if (!testDate || !testSubject || testFrom == null || testTo == null) return null;
  if (today >= testDate) return null;
  return { date: testDate, subject: testSubject, lo: Math.min(testFrom, testTo), hi: Math.max(testFrom, testTo) };
}

export function inTestRange(card, test) {
  return !!test && card.subject === test.subject && typeof card.unit_no === 'number' && card.unit_no >= test.lo && card.unit_no <= test.hi;
}

// 総復習の窓：初日より前に最後に答えたカードは、割り振った日（offsetOf：初日からの日数）に期日が来た扱いにする
export function prepWindows(settings, today, cards = new Map()) {
  const out = [];
  if (settings.examDate) {
    const order = examOrder(cards);
    const n = Math.max(1, order.size);
    const offsetOf = (c) => (order.has(c.card_id) ? Math.floor((order.get(c.card_id) * EXAM_SPREAD_DAYS) / n) : 0);
    out.push({ startDay: addDays(settings.examDate, -EXAM_PREP_DAYS), match: () => true, offsetOf, rank: (c) => order.get(c.card_id) ?? 0 });
  }
  const test = activeTest(settings, today);
  if (test) out.push({ startDay: addDays(test.date, -PREP_DAYS), match: (c) => inTestRange(c, test) });
  return out;
}

// 一通り復習の窓があれば、ids のうち割り振った日が today までに来た枚数。窓が無ければ null
export function assignedCount(windows, cards, ids, today) {
  const w = windows.find((x) => x.rank);
  if (!w) return null;
  let n = 0;
  for (const id of ids) {
    const c = cards.get(id);
    if (c && addDays(w.startDay, w.offsetOf(c)) <= today) n++;
  }
  return n;
}

function dayStart(day, hour) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, hour);
}

export function effectiveDue(state, card, windows, dayStartHour, now) {
  let due = new Date(state.due);
  const last = state.last_review ? new Date(state.last_review) : null;
  for (const w of windows) {
    const start = dayStart(w.startDay, dayStartHour);
    const at = w.offsetOf ? dayStart(addDays(w.startDay, w.offsetOf(card)), dayStartHour) : start;
    if (now >= at && w.match(card) && (!last || last < start) && at < due) due = at;
  }
  return due;
}

// 設定画面の単元の選択肢（その分野の小単元を、単元一覧の No の順に）
export function unitOptions(cards, subject) {
  const byNo = new Map();
  for (const c of cards.values()) {
    if (!c.retired && c.subject === subject && typeof c.unit_no === 'number' && !byNo.has(c.unit_no)) byNo.set(c.unit_no, c.category_small);
  }
  return [...byNo].sort((a, b) => a[0] - b[0]).map(([no, name]) => ({ no, name }));
}

// テストの日になったら、テストの設定を消す（消さないときは同じ物を返す）
export function clearExpiredTest(settings, today) {
  if (!settings.testDate || today < settings.testDate) return settings;
  return { ...settings, testDate: null, testSubject: null, testFrom: null, testTo: null };
}

// 範囲の新しいカードを、準備期間の初日までに出し終える1日の枚数
export function rangeQuota({ rangeUnseen, today, test }) {
  if (!test || rangeUnseen <= 0) return 0;
  const days = Math.max(1, daysBetween(today, addDays(test.date, -PREP_DAYS)));
  return Math.ceil(rangeUnseen / days);
}
