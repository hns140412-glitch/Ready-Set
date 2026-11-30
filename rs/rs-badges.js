// Ready & Set -> TAKY central badges (Taky 2026-11-30 "2": 실제 획득까지).
// At the end of an exploration Ready reports what the child explicitly did (TAKY_BADGE_SOURCE_OBSERVATION_V1).
// The TAKY central server matches each report to the 60-badge catalog and keeps the awards; Ready never decides
// an award itself and never counts time/score alone. Reports wait in a local queue until the family session is
// there, and re-sending one is harmless (the server keys every award by its source event).
(function (root) {
  'use strict';
  const QKEY = 'rs2:badgeq:v1';
  const C = 'TAKY_BADGE_SOURCE_OBSERVATION_V1';
  // slot -> [event_family, behavior_code, source_contract_id] (TAKY BADGE matcher matrix V2, READY_SET rows)
  const M = {
    1: ['SELF_START', 'EARLY_START', 'READY_EARLY_START_BOUNDARY_V1'],
    5: ['GOAL_COMPLETE', 'PREPARATION_COMPLETE', 'READY_PREPARATION_TO_START_V1'],
    6: ['TIME_CREATION', 'SELF_START_IN_FREE_WINDOW', 'READY_FREE_WINDOW_SELF_START_V1'],
    11: ['SELF_CHOICE', 'SELF_CHOICE', 'READY_EXPLICIT_TASK_SWITCH_V1'],
    12: ['SELF_PLANNING', 'SELF_PLANNED_SEQUENCE', 'READY_CHILD_SEQUENCE_PLAN_V1'],
    13: ['FOCUS', 'SINGLE_TASK_FOCUS', 'READY_EXPLICIT_SINGLE_TASK_FOCUS_V1'],
    14: ['GOAL_COMPLETE', 'FAST_COMPLETE_WITH_CHECK', 'READY_FAST_COMPLETE_WITH_CHECK_V1'],
    15: ['GOAL_COMPLETE', 'ACCURACY_COMPLETE', 'READY_CAREFUL_OVERRUN_COMPLETE_V1'],
    16: ['GOAL_COMPLETE', 'CHILD_CHUNKED_TASK_COMPLETE', 'READY_CHILD_CHUNKED_TASK_V1'],
    17: ['GOAL_COMPLETE', 'PERSIST_TO_COMPLETE', 'READY_PERSIST_TO_COMPLETE_V1'],
    18: ['FOCUS', 'LONG_FOCUS', 'READY_CHILD_SUSTAINED_FOCUS_V1'],
    19: ['FOCUS', 'QUIET_IMMERSION', 'READY_CHILD_QUIET_IMMERSION_V1'],
    20: ['SELF_CHOICE', 'VOLUNTARY_NEXT_TASK_CONTINUE', 'READY_VOLUNTARY_FLOW_CONTINUATION_V1'],
    21: ['RETURN_RECOVERY', 'SELF_RETURN', 'READY_EXPLICIT_PAUSE_RETURN_V1'],
    8: ['EXTRA_TASK', 'VOLUNTARY_EXTRA_AFTER_REQUIRED_COMPLETE', 'READY_VOLUNTARY_EXTRA_CHOICE_V1'],
    22: ['RETURN_RECOVERY', 'FOCUS_RETURN', 'READY_EXPLICIT_FOCUS_RETURN_V1'],
    23: ['RETURN_RECOVERY', 'SELF_NOTICE_RETURN', 'READY_EXPLICIT_SELF_NOTICE_RETURN_V1'],
    32: ['CONCEPT_UNDERSTANDING', 'CONCEPT_UNDERSTANDING', 'READY_CHILD_CONCEPT_EXPLANATION_V1'],
    33: ['DEEP_THINKING', 'REFLECT_BEFORE_PROCEED', 'READY_EXPLICIT_REFLECTION_V1'],
    34: ['ERROR_CORRECTION', 'REREAD_CHECK', 'READY_EXPLICIT_REREAD_CHECK_V1'],
    39: ['BREAKTHROUGH', 'BLOCK_RESOLVED', 'READY_CHILD_STRATEGY_TO_COMPLETION_V1'],
    40: ['SELF_REGULATION', 'STOP_AT_RIGHT_TIME', 'READY_EXPLICIT_STOP_AT_RIGHT_TIME_V1'],
    41: ['SELF_REGULATION', 'MEANINGFUL_OVERRUN', 'READY_CHILD_MEANINGFUL_OVERRUN_V1'],
    43: ['RETURN_RECOVERY', 'BREAK_RETURN', 'READY_SCHEDULED_BREAK_RETURN_V1'],
    44: ['RETURN_RECOVERY', 'TIMER_RETURN', 'READY_BREAK_TIMER_RETURN_V1'],
    45: ['SELF_REGULATION', 'DISTRACTION_RESISTANCE', 'READY_EXPLICIT_DISTRACTION_RESISTANCE_V1'],
    46: ['RETURN_RECOVERY', 'TASK_RESTART', 'READY_EXPLICIT_TASK_RESTART_V1'],
    47: ['GOAL_COMPLETE', 'CARRY_OVER_COMPLETE', 'READY_CARRY_OVER_COMPLETION_V1'],
    48: ['GOAL_COMPLETE', 'SELF_CHECK_COMPLETE', 'READY_WRAP_UP_SELF_CHECK_V1'],
    49: ['GOAL_COMPLETE', 'MICRO_TASK_COMPLETE', 'READY_EXPLICIT_MICRO_TASK_COMPLETE_V1'],
    50: ['SELF_CHOICE', 'PRIORITIZE_HARD', 'READY_CHILD_PRIORITY_CHOICE_V1'],
    51: ['SELF_CHOICE', 'WARM_START', 'READY_CHILD_PRIORITY_CHOICE_V1'],
    52: ['STRATEGY_SWITCH', 'STRATEGY_SWITCH', 'READY_CHILD_STRATEGY_SWITCH_V1'],
    53: ['SELF_EXPLANATION', 'SELF_EXPLANATION', 'READY_CHILD_SELF_EXPLANATION_V1'],
    57: ['SELF_START', 'START_DESPITE_CONDITION', 'READY_START_DESPITE_CONDITION_V1'],
    58: ['RETURN_RECOVERY', 'REST_AND_RETURN', 'READY_CONDITION_PAUSE_RETURN_V1'],
  };
  const BREAK_REASONS = ['화장실', '물·간식'];
  const CONDITION = '컨디션';
  // "이번 탐험에서 해낸 것": what the child taps on the end sheet (optional, its own words in a chip). code -> slot
  const DID = { REREAD: 34, REFLECT: 33, RESIST: 45, BACK: 22, NOTICE: 23, CONCEPT: 32, CHECK: 14, SWITCH: 52, HARD_FIRST: 50, EASY_FIRST: 51, CONDITION: 57 };
  // week board slots (오전 / 오후 / 저녁) by the hour the child pressed 출발
  const slotOf = h => (h < 12 ? 'am' : h < 18 ? 'pm' : 'ev');

  // Which badges did this finished exploration earn evidence for? Every rule needs an explicit child action
  // (a tap, a choice, a recording) plus at least one task the child marked 다 했어요. Pure: testable in Node.
  //   s    finished session (tasks with outcome + detail, laps, pauses, bgm, chose[], flowNext[], recDone)
  //   rec  the saved record (targetMs, focusMs)
  //   ctx  { carryBefore: S.carry before this exploration, carryAfter: S.carry after, startHour }
  function slotsFor(s, rec, ctx = {}) {
    // the planned set (tasks) vs "하나 더" extras the child added after finishing it; extras never spoil the planned set
    const every = s.tasks || [], tasks = every.filter(t => !t.extra), extra = every.filter(t => t.extra), done = every.filter(t => t.outcome === 'COMPLETED');
    if (!done.length) return [];
    const out = new Set(), laps = s.laps || [], pauses = (s.pauses || []).filter(p => !p.auto && p.e);
    const chose = s.chose || [], flow = s.flowNext || [], before = ctx.carryBefore || [];
    const did = new Set((s.did || []).filter(k => DID[k]));
    const isDone = id => every.some(t => t.id === id && t.outcome === 'COMPLETED');
    const hour = ctx.startHour != null ? ctx.startHour : new Date(s.startAt).getHours() + new Date(s.startAt).getMinutes() / 60;
    const target = rec.targetMs, focus = rec.focusMs, all = tasks.length > 0 && tasks.every(t => t.outcome === 'COMPLETED');
    if (hour >= 5 && hour < 7.5) out.add(1);                                     // started before 7:30 (the child pressed 출발)
    if (done.some(t => String(t.detail || '').trim())) out.add(5);               // wrote down exactly what to do (예: 익힘책 24~25쪽) and did it
    if (chose.some(isDone)) out.add(11);                                         // picked another task itself and finished it
    if (tasks.length >= 3 && all && !chose.length) out.add(12);                  // planned 3+ in its own order and kept it
    if (tasks.length === 1 && all && !pauses.length) out.add(13);                // one task, no pause
    if (focus > target) out.add(15);                                             // took longer than planned and still finished
    if (tasks.length >= 2 && all) out.add(17);                                   // every task to the end
    if (target >= 25 * 60000 && all) out.add(18);                                // chose the long (25 min) exploration and finished it
    if (s.bgm === 'off' || s.bgmOn === false) out.add(19);                       // chose quiet
    if (flow.some(isDone)) out.add(20);                                          // 다 했어요 -> went straight on and finished the next one
    if (pauses.some(p => p.reason !== CONDITION)) out.add(21);                   // paused itself and came back
    if (pauses.some(p => p.reason === CONDITION)) out.add(58);                   // paused to look after itself (컨디션) and came back
    if (pauses.some(p => BREAK_REASONS.includes(p.reason))) out.add(43);         // a real break (toilet / water) and came back
    if (pauses.some(p => p.e - p.s <= 5 * 60000)) out.add(44);                   // came back within 5 minutes
    if (tasks.some(t => isDone(t.id) && laps.filter(l => l.task === t.id).length >= 2)) out.add(46); // left a task, came back, finished
    const carried = t => before.find(c => c.root === (t.root || t.id));
    if (done.some(carried)) out.add(47);                                         // finished something carried over
    if (done.some(t => { const c = carried(t); return c && c.outcome === 'PARTIAL'; })) out.add(16); // did it in pieces (조금 남았어요 -> 다 했어요)
    if (done.some(t => { const c = carried(t); return c && /^(BLOCKED|WAITING_FOR_PARENT)$/.test(c.outcome); })) out.add(39);
    if (all && !(ctx.carryAfter || []).length) out.add(48);                      // nothing left in the backpack for tomorrow
    if (target <= 10 * 60000) out.add(49);                                       // a small 10-minute mission, done
    if (focus < target && tasks.some(t => t.outcome === 'DEFERRED')) out.add(40); // stopped before time and chose 다음에 honestly
    if (s.recDone) out.add(53);                                                  // explained in its own voice
    if (s.recDone && focus > target) out.add(41);                                // went past the plan and said in its own voice what it found
    // the week board: the child filled in today's plan and started in a slot it left open (빈틈) or marked as free time
    const wk = ctx.week || {}, d = new Date(s.startAt), di = (d.getDay() + 6) % 7, today = ['am', 'pm', 'ev'].map(k => wk[di + '-' + k]);
    const cur = wk[di + '-' + slotOf(ctx.startHour != null ? ctx.startHour : d.getHours())];
    if (today.some(Boolean) && (!cur || cur.k === 'free')) out.add(6);
    // what the child itself said it did (end sheet chips)
    for (const k of ['REREAD', 'REFLECT', 'RESIST', 'BACK', 'NOTICE', 'SWITCH', 'CONDITION']) if (did.has(k)) out.add(DID[k]);
    if (did.has('CONCEPT') && String(s.concept || '').trim().length >= 4) out.add(32); // wrote what it understood in its own words
    if (all && extra.some(t => t.outcome === 'COMPLETED')) out.add(8);               // planned set all done, then picked one more itself and did it
    if (did.has('CHECK') && focus <= target * 0.7) out.add(14);                  // finished well inside the time and still checked it
    if (tasks.length >= 2 && did.has('HARD_FIRST') !== did.has('EASY_FIRST')) out.add(did.has('HARD_FIRST') ? 50 : 51);
    return [...out].filter(n => M[n]).sort((a, b) => a - b);
  }

  function observationsFor(s, rec, ctx) {
    const at = new Date(rec.endAt || Date.now()).toISOString();
    return slotsFor(s, rec, ctx).map(n => ({ contract_version: C, event_id: `${s.id}:b${n}`, app_id: 'READY_SET',
      event_family: M[n][0], behavior_code: M[n][1], source_contract_id: M[n][2], occurred_at: at, evidence_ref: `ready:session:${s.id}`,
      explicit_child_action: true, disposition: 'OBSERVATION_ONLY', badge_award_authorized: false, economy_mutation_authorized: false,
      catalog_activation_allowed: false }));
  }

  const ls = {
    get() { try { const v = JSON.parse(root.localStorage.getItem(QKEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } },
    set(v) { try { root.localStorage.setItem(QKEY, JSON.stringify(v.slice(-60))); } catch { /* storage blocked */ } },
  };
  function enqueue(list) { const q = ls.get(), ids = new Set(q.map(o => o.event_id)); ls.set(q.concat(list.filter(o => !ids.has(o.event_id)))); }

  async function connect() {
    const sync = root.RsTakyCharacterSync, rt = root.TAKY_FAMILY_RUNTIME;
    if (!sync || !rt || typeof rt.getToken !== 'function') return null;
    try {
      const token = String(await rt.getToken() || ''), family_id = String(await rt.getFamilyId() || '');
      const member_id = sync.resolveMember(await rt.currentSession(), '');
      const base = new URL(String(rt.apiBaseUrl || ''));
      if (!token || !family_id || !member_id || sync.tokenExpired(token)) return null;
      return { token, family_id, member_id, url: new URL('/api/family/badges', base).href };
    } catch { return null; }
  }
  async function call(body) {
    const c = await connect(); if (!c) return { ok: false, state: 'PENDING_TAKY_SESSION' };
    try {
      const r = await root.fetch(c.url, { method: 'POST', cache: 'no-store', redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + c.token },
        body: JSON.stringify(Object.assign({ family_id: c.family_id, member_id: c.member_id }, body)) });
      const j = await r.json().catch(() => ({}));
      return r.ok && j.ok ? j : { ok: false, state: r.status === 401 ? 'SESSION_EXPIRED' : 'BADGE_SERVER_ERROR', status: r.status };
    } catch { return { ok: false, state: 'CENTRAL_UNREACHABLE' }; }
  }

  // Send everything waiting (oldest first, 12 per call). Returns newly earned badges (first awards and new stars).
  let flushing = null;
  function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      const got = [];
      for (;;) {
        const q = ls.get(); if (!q.length) break;
        const batch = q.slice(0, 12), r = await call({ action: 'OBSERVE', observations: batch });
        if (!r.ok) break;
        const sent = new Set(batch.map(o => o.event_id)); ls.set(ls.get().filter(o => !sent.has(o.event_id)));
        for (const x of r.results || []) for (const b of x.matched || []) if (!b.duplicate) got.push(b);
      }
      return got;
    })();
    return flushing.finally(() => { flushing = null; });
  }
  function report(s, rec, ctx) { const list = observationsFor(s, rec, ctx); if (list.length) enqueue(list); return flush(); }
  function list() { return call({ action: 'LIST' }); }
  function pending() { return ls.get().length; }

  const api = Object.freeze({ M, DID, slotsFor, observationsFor, report, flush, list, pending });
  root.RsBadges = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
