// Ready badge evidence: which explicit child actions at the end of an exploration report which badge.
// Run: node tests/rs-badges.test.js
const assert = require('node:assert/strict');
const B = require('../rs/rs-badges.js');

const T0 = new Date(2026, 10, 30, 16, 0).getTime(); // 16:00 local
const ses = (o = {}) => Object.assign({ id: 'ses_x', startAt: T0, tasks: [], laps: [], pauses: [], moods: [], bgm: 'essential', bgmOn: true, recDone: false }, o);
const rec = (o = {}) => Object.assign({ targetMs: 15 * 60000, focusMs: 12 * 60000, endAt: T0 + 13 * 60000 }, o);
const task = (id, outcome, extra = {}) => Object.assign({ id, outcome, cat: '재능', item: id }, extra);

// nothing finished -> nothing reported, whatever else happened
assert.deepEqual(B.slotsFor(ses({ tasks: [task('a', 'PARTIAL', { detail: 'x' })], recDone: true, bgm: 'off' }), rec()), []);

// one task, done, no pause
assert.deepEqual(B.slotsFor(ses({ tasks: [task('a', 'COMPLETED')], laps: [{ task: 'a', s: T0, e: T0 + 1 }] }), rec(), { carryAfter: [] }), [13, 48]);

// wrote what exactly to do, quiet, own voice, 10-minute mission, early start
let s = B.slotsFor(ses({ tasks: [task('a', 'COMPLETED', { detail: '익힘책 24~25쪽' })], bgm: 'off', recDone: true }), rec({ targetMs: 10 * 60000, focusMs: 9 * 60000 }), { startHour: 6.9, carryAfter: [{}] });
assert.deepEqual(s, [1, 5, 13, 19, 49, 53]);
assert.equal(B.slotsFor(ses({ tasks: [task('a', 'COMPLETED')] }), rec(), { startHour: 7.6, carryAfter: [{}] }).includes(1), false);

// three tasks in own order, all done; overran the plan; long 25 minutes
s = B.slotsFor(ses({ tasks: [task('a', 'COMPLETED'), task('b', 'COMPLETED'), task('c', 'COMPLETED')] }), rec({ targetMs: 25 * 60000, focusMs: 27 * 60000 }), { carryAfter: [] });
assert.deepEqual(s, [12, 15, 17, 18, 48]);

// chose another task itself (11), went straight on after 다 했어요 (20), left a task and came back (46)
s = B.slotsFor(ses({ tasks: [task('a', 'COMPLETED'), task('b', 'COMPLETED'), task('c', 'DEFERRED')], chose: ['c', 'a'], flowNext: ['b'],
  laps: [{ task: 'a', s: 1, e: 2 }, { task: 'c', s: 2, e: 3 }, { task: 'a', s: 3, e: 4 }, { task: 'b', s: 4, e: 5 }] }), rec(), { carryAfter: [{}] });
assert.deepEqual(s, [11, 20, 40, 46]);

// pauses: manual short break for water (21, 43, 44); an automatic "자리 비움" pause never counts
s = B.slotsFor(ses({ tasks: [task('a', 'COMPLETED'), task('b', 'PARTIAL')], pauses: [{ s: 0, e: 3 * 60000, reason: '물·간식' }] }), rec(), { carryAfter: [{}] });
assert.deepEqual(s, [21, 43, 44]);
s = B.slotsFor(ses({ tasks: [task('a', 'COMPLETED'), task('b', 'PARTIAL')], pauses: [{ s: 0, e: 9 * 60000, reason: '자리 비움', auto: true }] }), rec(), { carryAfter: [{}] });
assert.deepEqual(s, []);

// carry-over: finished a carried task (47); it had been 막혔어요 before (39)
s = B.slotsFor(ses({ tasks: [task('t2', 'COMPLETED', { root: 'r1' }), task('t3', 'PARTIAL')] }), rec(),
  { carryBefore: [{ root: 'r1', outcome: 'BLOCKED' }], carryAfter: [{ root: 'r3' }] });
assert.deepEqual(s, [39, 47]);

// did it in pieces: the carried task had been 조금 남았어요 (16, plus 47)
s = B.slotsFor(ses({ tasks: [task('t2', 'COMPLETED', { root: 'r1' }), task('t3', 'PARTIAL')] }), rec(), { carryBefore: [{ root: 'r1', outcome: 'PARTIAL' }], carryAfter: [{}] });
assert.deepEqual(s, [16, 47]);

// a 컨디션 pause is looking after itself (58), not a plain self-return (21)
s = B.slotsFor(ses({ tasks: [task('a', 'COMPLETED'), task('b', 'PARTIAL')], pauses: [{ s: 0, e: 8 * 60000, reason: '컨디션' }] }), rec(), { carryAfter: [{}] });
assert.deepEqual(s, [58]);

// overran the plan and explained in its own voice (41 with 15 and 53)
s = B.slotsFor(ses({ tasks: [task('a', 'COMPLETED'), task('b', 'PARTIAL')], recDone: true }), rec({ focusMs: 17 * 60000 }), { carryAfter: [{}] });
assert.deepEqual(s, [15, 41, 53]);

// week board: today planned, started in a slot left open (or marked free) -> 6; an empty board or a busy slot -> nothing
const wkDay = (new Date(T0).getDay() + 6) % 7; // T0 is 16:00 = 오후
const two = [task('a', 'COMPLETED'), task('b', 'PARTIAL')];
assert.deepEqual(B.slotsFor(ses({ tasks: two }), rec(), { carryAfter: [{}], week: { [wkDay + '-am']: { k: 'fixed', t: '학교' } } }), [6]);
assert.deepEqual(B.slotsFor(ses({ tasks: two }), rec(), { carryAfter: [{}], week: { [wkDay + '-pm']: { k: 'free', t: '자유 시간' } } }), [6]);
assert.deepEqual(B.slotsFor(ses({ tasks: two }), rec(), { carryAfter: [{}], week: { [wkDay + '-pm']: { k: 'other', t: '학원' } } }), []);
assert.deepEqual(B.slotsFor(ses({ tasks: two }), rec(), { carryAfter: [{}], week: {} }), []);

// end-sheet chips: each is the child's own report; 검토 counts only when finished well inside the time; 어려운/쉬운 need 2+ tasks and one side
s = B.slotsFor(ses({ tasks: two, did: ['REREAD', 'REFLECT', 'RESIST', 'BACK', 'SWITCH', 'CONDITION', 'HARD_FIRST', 'CHECK'] }), rec(), { carryAfter: [{}] });
assert.deepEqual(s, [22, 33, 34, 45, 50, 52, 57]); // 12 of 15 minutes: no 14
assert.deepEqual(B.slotsFor(ses({ tasks: two, did: ['CHECK', 'EASY_FIRST'] }), rec({ focusMs: 9 * 60000 }), { carryAfter: [{}] }), [14, 51]);
assert.deepEqual(B.slotsFor(ses({ tasks: two, did: ['HARD_FIRST', 'EASY_FIRST'] }), rec(), { carryAfter: [{}] }), []);
assert.deepEqual(B.slotsFor(ses({ tasks: [task('a', 'COMPLETED')], did: ['HARD_FIRST'] }), rec(), { carryAfter: [{}] }), [13]);
assert.deepEqual(B.slotsFor(ses({ tasks: [task('a', 'PARTIAL')], did: ['REREAD', 'CHECK'] }), rec({ focusMs: 1 }), {}), []); // nothing finished, nothing reported
assert.deepEqual(B.slotsFor(ses({ tasks: two, did: ['MADE_UP'] }), rec(), { carryAfter: [{}] }), []);

// 하나 더: the planned set done, then an extra the child picked and finished (8); an unfinished extra never spoils the planned set
const ab = [task('a', 'COMPLETED'), task('b', 'COMPLETED')];
assert.deepEqual(B.slotsFor(ses({ tasks: ab.concat([task('x', 'COMPLETED', { extra: true })]) }), rec(), { carryAfter: [] }), [8, 17, 48]);
assert.deepEqual(B.slotsFor(ses({ tasks: ab.concat([task('x', 'PARTIAL', { extra: true })]) }), rec(), { carryAfter: [{ root: 'x' }] }), [17]);
assert.deepEqual(B.slotsFor(ses({ tasks: [task('a', 'COMPLETED'), task('b', 'PARTIAL'), task('x', 'COMPLETED', { extra: true })] }), rec(), { carryAfter: [{}] }), []);
// 딴생각 알아채고 복귀 (23); 이해한 걸 한 줄로 needs real words (32)
assert.deepEqual(B.slotsFor(ses({ tasks: two, did: ['NOTICE', 'CONCEPT'], concept: '분모가 같으면 분자끼리 더해요' }), rec(), { carryAfter: [{}] }), [23, 32]);
assert.deepEqual(B.slotsFor(ses({ tasks: two, did: ['CONCEPT'], concept: '  네 ' }), rec(), { carryAfter: [{}] }), []);

// observations follow the contract exactly and are keyed by session + badge (re-sending never double-counts)
const obs = B.observationsFor(ses({ id: 'ses_q', tasks: [task('a', 'COMPLETED')] }), rec(), { carryAfter: [] });
assert.deepEqual(obs.map(o => o.event_id), ['ses_q:b13', 'ses_q:b48']);
for (const o of obs) {
  assert.equal(o.contract_version, 'TAKY_BADGE_SOURCE_OBSERVATION_V1'); assert.equal(o.app_id, 'READY_SET');
  assert.equal(o.explicit_child_action, true); assert.equal(o.disposition, 'OBSERVATION_ONLY');
  assert.equal(o.badge_award_authorized, false); assert.equal(o.economy_mutation_authorized, false); assert.equal(o.catalog_activation_allowed, false);
}
assert.deepEqual(B.M[47], ['GOAL_COMPLETE', 'CARRY_OVER_COMPLETE', 'READY_CARRY_OVER_COMPLETION_V1']);
console.log('PASS rs-badges: 36 Ready badge rules, explicit actions only, contract-exact observations');
