import { addDays, daysBetween } from './dates.js';
import { rangeQuota, EXAM_PREP_DAYS } from './prep.js';

// 新しいカードの期限は、入試の一通り復習の初日（入試の40日前）で固定。
// 一通り復習の間（初日から）は、割り振った日が来た枚数（assigned）を出し、復習の上限で止めない（2026-12-12 パパの決定）
export function newCardQuota({ unseenCount, today, examDate, dueCount, backlogLimit, assigned = null }) {
  if (!examDate || unseenCount <= 0) return 0;
  const deadline = addDays(examDate, -EXAM_PREP_DAYS);
  if (assigned != null && today >= deadline) return Math.min(assigned, unseenCount);
  if (dueCount > backlogLimit) return 0;
  const daysLeft = Math.max(1, daysBetween(today, deadline));
  return Math.ceil(unseenCount / daysLeft);
}

// 今日すでに出した枚数を未出題へ足し戻して計算するので、途中で計算し直しても1日分が上乗せされない
export function dailyNewQuota({ unseenCount, rangeUnseen, introduced, introducedRange, today, examDate, dueCount, backlogLimit, test, assignedUnseen = null }) {
  const assigned = assignedUnseen == null ? null : assignedUnseen + introduced;
  const normal = newCardQuota({ unseenCount: unseenCount + introduced, today, examDate, dueCount, backlogLimit, assigned });
  const range = dueCount > backlogLimit ? 0 : rangeQuota({ rangeUnseen: rangeUnseen + introducedRange, today, test });
  return Math.max(introduced, normal, range);
}

export function startLabel(remain, sessionSize) {
  return remain > 0 ? `${Math.min(remain, sessionSize)}問スタート` : '今日の分はクリア！';
}

export function remainLabel(remain) {
  return remain > 0 ? `のこり ${remain} 問` : '今日の学習は完了！🎉';
}

function lastToday(logs, day) {
  const last = new Map();
  for (const l of logs) if (l.day === day && (!last.has(l.card_id) || l.at >= last.get(l.card_id).at)) last.set(l.card_id, l);
  return [...last.values()];
}

// 今日の最後の答えが正解のカード：今日はもう出さない
export function clearedToday(logs, day) {
  return new Set(lastToday(logs, day).filter((l) => l.rating !== 'again').map((l) => l.card_id));
}

// 今日の最後の答えが不正解のカード：正解するまで今日の問題に残す
export function pendingToday(logs, day) {
  return new Set(lastToday(logs, day).filter((l) => l.rating === 'again').map((l) => l.card_id));
}

// dueOf：出題を選ぶときの期日（テスト・入試の総復習で早めるとき。prep.js の effectiveDue）
// until：この時刻までに期日が来るカードを選ぶ（今日の終わりを渡すと、今日のうちに期日が来るものを数える）。
// skip：今日は済みのカード。keep：期日にかかわらず今日の問題に入れるカード（正解するまで残す不正解）
// rank：同じ期日のカードの並び（一通り復習のくじ引きの順。3教科が混ざる）
export function dueCardIds({ cards, states, now, dueOf = (s) => s.due, until = now, skip = new Set(), keep = new Set(), rank = null }) {
  const out = [];
  for (const s of states.values()) {
    const c = cards.get(s.card_id);
    if (!c || c.retired || !s.due || skip.has(s.card_id)) continue;
    const due = dueOf(s, c);
    if (due <= until || keep.has(s.card_id)) out.push({ id: s.card_id, due, r: rank ? rank(c) : 0 });
  }
  out.sort((a, b) => a.due - b.due || a.r - b.r);
  return out.map((x) => x.id);
}

// first：先に出すカード（テストの範囲）。rank：一通り復習のくじ引きの順（あれば単元の順より先に使う）
export function unseenCardIds({ cards, states, first = () => false, rank = null }) {
  const r = rank ?? (() => 0);
  return [...cards.values()]
    .filter((c) => !c.retired && !states.has(c.card_id))
    .sort((a, b) => Number(first(b)) - Number(first(a)) || r(a) - r(b) || (a.unit_order ?? 0) - (b.unit_order ?? 0) || a.priority - b.priority || a.order - b.order)
    .map((c) => c.card_id);
}

export function createSession(ids, { reinsertGap = 5, maxReinserts = 2 } = {}) {
  const queue = ids.map((id) => ({ id, repeat: false }));
  const reinserts = new Map();
  let pos = 0;
  let done = 0;
  return {
    current() { return queue[pos] ?? null; },
    answer(rating) {
      const item = queue[pos];
      if (!item) throw new Error('セッションは終わっています');
      if (!item.repeat) done++;
      if (rating === 'again') {
        const n = reinserts.get(item.id) ?? 0;
        if (n < maxReinserts) {
          reinserts.set(item.id, n + 1);
          const at = Math.min(pos + 1 + reinsertGap, queue.length);
          queue.splice(at, 0, { id: item.id, repeat: true });
        }
      }
      pos++;
      return item;
    },
    isDone() { return pos >= queue.length; },
    progress() { return { done, total: ids.length }; },
  };
}
