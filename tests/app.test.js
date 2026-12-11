// Checks for the parts of the app where a silent mistake matters most: the re-entry phase gates,
// workouts without a symptom check, program edits, rest and supersets, warm-ups, warnings and the physio report.
// Run with: npm test   (or: node --test "tests/*.test.js")
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./load-app.js');

const DAY = 24 * 60 * 60 * 1000;
// Values from the sandbox belong to another realm, so compare them as plain data
const plain = v => JSON.parse(JSON.stringify(v));

const iso = daysAgo => new Date(Date.now() - daysAgo * DAY).toISOString();

// One logged exercise. result: 'none' (no check, as the app logs now), or one of the results the
// old symptom check recorded: 'clean' | 'no-control' | 'symptoms'
function lift(name, result, { done = 3, sets = 3, weight = 8 } = {}) {
  const probeResult = {
    clean: { status: 'no symptoms', control: 'yes' },
    'no-control': { status: 'no symptoms', control: 'no' },
    symptoms: { status: 'symptoms', side: 'Centre', location: 'low back', sensation: 3 },
  }[result];
  return {
    id: 'x', name, targetReps: '8', gated: 1,
    sets: Array.from({ length: sets }, (_, i) => (i < done
      ? { weight, reps: 8, completed: true, rir: 3 }
      : { weight: 0, reps: 0, completed: false })),
    ...(probeResult && { probeResult }),
  };
}

function workout(daysAgo, exercises, extra = {}) {
  return { date: iso(daysAgo), program: 'ppl-v2', session: 'A-legs', week: 'A', dayIndex: 2, type: 'legs', notes: '', exercises, ...extra };
}

const goblet = (daysAgo, result, opts) => workout(daysAgo, [lift('Goblet Squat', result, opts)]);

function appWithHistory(records, stored = {}) {
  const a = loadApp(stored);
  a.set('history', records);
  a.run('saveHistory()');
  return a;
}

const names = (a, program, key, dayIndex, phase) =>
  plain(a.app.getExercisesFor(program, key, dayIndex, phase).map(e => e.name));

// ── Phase gates ──────────────────────────────────────────────
test('gates: no history starts at phase 1', () => {
  assert.equal(loadApp().app.currentPhase(), 1);
});

test('gates: 4 clean sessions spread over 2+ weeks unlock phase 2', () => {
  const a = appWithHistory([goblet(20, 'clean'), goblet(17, 'clean'), goblet(14, 'clean'), goblet(11, 'clean')]);
  assert.equal(a.app.currentPhase(), 2);
});

test('gates: 4 clean sessions inside 10 days are not enough', () => {
  const a = appWithHistory([goblet(10, 'clean'), goblet(8, 'clean'), goblet(6, 'clean'), goblet(4, 'clean')]);
  assert.equal(a.app.currentPhase(), 1);
});

test('gates: a passed gate is not taken back by a later bad session', () => {
  const a = appWithHistory([goblet(20, 'clean'), goblet(17, 'clean'), goblet(14, 'clean'), goblet(11, 'clean'), goblet(2, 'symptoms')]);
  assert.equal(a.app.currentPhase(), 2);
});

test('gates: a streak broken before the 2-week mark has to start again', () => {
  const a = appWithHistory([goblet(20, 'clean'), goblet(18, 'clean'), goblet(16, 'clean'), goblet(14, 'clean'),
    goblet(12, 'symptoms'), goblet(5, 'clean'), goblet(3, 'clean')]);
  assert.equal(a.app.currentPhase(), 1);
});

test('gates: tempo or left side not in control is not clean', () => {
  const a = appWithHistory([goblet(20, 'clean'), goblet(17, 'no-control'), goblet(14, 'clean'), goblet(11, 'clean'), goblet(8, 'clean')]);
  assert.equal(a.app.currentPhase(), 1);
  assert.equal(a.app.gateStatus('Goblet Squat').streak, 3);
});

test('gates: with no symptom check, 4 sessions with every set done spread over 2+ weeks unlock phase 2', () => {
  const a = appWithHistory([goblet(20, 'none'), goblet(17, 'none'), goblet(14, 'none'), goblet(11, 'none')]);
  assert.equal(a.app.currentPhase(), 2);
});

test('gates: old and new workouts count together in one streak', () => {
  const a = appWithHistory([goblet(20, 'clean'), goblet(17, 'clean'), goblet(14, 'none'), goblet(11, 'none')]);
  assert.equal(a.app.currentPhase(), 2);
});

test('gates: a new lift with no set done breaks the streak but is not a technique session', () => {
  const a = appWithHistory([goblet(12, 'none'), goblet(9, 'none'), goblet(6, 'none'), goblet(3, 'none', { done: 0 })]);
  const st = a.app.gateStatus('Goblet Squat');
  assert.equal(st.streak, 0);
  assert.equal(st.sessions, 3);
  assert.match(a.app.gateNoteHTML({ name: 'Goblet Squat' }), /No sets done last time/);
  const after = appWithHistory([goblet(12, 'none'), goblet(9, 'none'), goblet(6, 'none', { done: 0 }), goblet(3, 'none')]);
  assert.equal(after.app.gateStatus('Goblet Squat').streak, 1);
});

test('gates: an old record saved as not done still does not count', () => {
  const old = lift('Goblet Squat', 'none', { done: 0 });
  old.probeResult = { status: 'not done' };
  const a = appWithHistory([goblet(9, 'none'), workout(3, [old])]);
  assert.equal(a.app.gateStatus('Goblet Squat').sessions, 1);
  assert.equal(a.app.gateStatus('Goblet Squat').streak, 1);
});

test('gates: an unfinished session is not clean, with or without a check', () => {
  assert.equal(appWithHistory([goblet(5, 'none', { done: 2 })]).app.gateStatus('Goblet Squat').streak, 0);

  const a = appWithHistory([goblet(5, 'clean', { done: 2 })]);
  assert.equal(a.app.gateStatus('Goblet Squat').streak, 0);
});

test('gates: symptoms before the first set is ticked still count and reset the streak', () => {
  const a = appWithHistory([goblet(9, 'clean'), goblet(6, 'clean'), goblet(2, 'symptoms', { done: 0 })]);
  const st = a.app.gateStatus('Goblet Squat');
  assert.equal(st.sessions, 3);
  assert.equal(st.streak, 0);
  assert.equal(st.last.ex.probeResult.status, 'symptoms');
});

test('gates: all three lifts passed means the review is due (phase 4)', () => {
  const run = (name, start) => [0, 3, 6, 9].map(d => workout(start - d, [lift(name, 'clean')]));
  const a = appWithHistory([...run('Goblet Squat', 60), ...run('Dumbbell RDL', 40), ...run('Seated Dumbbell Overhead Press', 20)]);
  assert.equal(a.app.currentPhase(), 4);
});

test('gates: the phase set by hand in Settings wins', () => {
  assert.equal(loadApp({ phaseOverride: 3 }).app.currentPhase(), 3);
});

test('gates: lifts are tracked by name, so PPL v2 history counts in Upper/Lower v3', () => {
  const a = appWithHistory([goblet(20, 'clean'), goblet(17, 'clean'), goblet(14, 'clean'), goblet(11, 'clean')]);
  assert.equal(a.app.programPhase('ul-v3'), 2);
  assert.equal(a.app.programPhase('ppl-v1'), 1);
});

test('gates: the load suggestion waits for 4 sessions and 2 clean ones at the top of the range', () => {
  const top = result => lift('Goblet Squat', result);
  const early = appWithHistory([workout(6, [top('clean')]), workout(3, [top('clean')])]);
  assert.equal(early.app.suggestIncrease('Goblet Squat', 1), false);
  const ready = appWithHistory([9, 6, 3, 1].map(d => workout(d, [top('clean')])));
  assert.equal(ready.app.suggestIncrease('Goblet Squat', 1), true);
  const symptoms = appWithHistory([9, 6, 3].map(d => workout(d, [top('clean')])).concat(workout(1, [top('symptoms')])));
  assert.equal(symptoms.app.suggestIncrease('Goblet Squat', 1), false);
});

// ── What each program shows in each phase ────────────────────
test('PPL v2 legs: pull-through in phase 1, dumbbell RDL from phase 2', () => {
  const a = loadApp();
  const p1 = names(a, 'ppl-v2', 'A-legs', 2, 1);
  assert.ok(p1.includes('Goblet Squat') && p1.includes('Cable Pull-Through') && !p1.includes('Dumbbell RDL'));
  assert.ok(!p1.includes('Leg Extension'));
  const p2 = names(a, 'ppl-v2', 'A-legs', 2, 2);
  assert.ok(p2.includes('Dumbbell RDL') && !p2.includes('Cable Pull-Through'));
});

test('PPL v2 push: the seated DB press replaces the Arnold press on Day 4 only, from phase 3', () => {
  const a = loadApp();
  assert.ok(names(a, 'ppl-v2', 'A-push', 3, 2).includes('Arnold Press'));
  const day4 = names(a, 'ppl-v2', 'A-push', 3, 3);
  assert.ok(day4.includes('Seated Dumbbell Overhead Press') && !day4.includes('Arnold Press'));
  const day1 = names(a, 'ppl-v2', 'A-push', 0, 3);
  assert.ok(day1.includes('Arnold Press') && !day1.includes('Seated Dumbbell Overhead Press'));
});

test('Upper/Lower v3: RDL from phase 2 on Lower B, seated DB press first on Upper B from phase 3', () => {
  const a = loadApp();
  assert.ok(names(a, 'ul-v3', 'lowerB', 2, 2).includes('Dumbbell RDL'));
  const upperB = names(a, 'ul-v3', 'upperB', 3, 3);
  assert.equal(upperB[0], 'Seated Dumbbell Overhead Press');
  assert.ok(!upperB.includes('Arnold Press'));
  assert.ok(names(a, 'ul-v3', 'upperA', 1, 3).includes('Arnold Press'));
});

test('Upper/Lower v3: six-session rotation with Lower C and Upper C after Upper B', () => {
  const a = loadApp();
  const v3 = a.get('PROGRAMS')['ul-v3'];
  assert.deepEqual(plain(v3.rotation), ['lowerA', 'upperA', 'lowerB', 'upperB', 'lowerC', 'upperC']);
  assert.deepEqual(names(a, 'ul-v3', 'lowerC', 4, 1),
    ['Barbell Deadlift', 'Single-Leg Leg Press', 'Calf Press on the Leg Press', 'Side Plank']);
  assert.deepEqual(names(a, 'ul-v3', 'upperC', 5, 1),
    ['Incline Dumbbell Press', 'Single-Arm Cable Pulldown (kneeling)', 'Seated Dumbbell Lateral Raise', 'Reverse Pec Deck', 'Seated Preacher Curl']);
  // The history after Upper B moves on to Lower C, and Upper C wraps back to Lower A
  a.set('programId', 'ul-v3');
  a.set('history', [{ program: 'ul-v3', session: 'upperB', exercises: [] }]);
  assert.equal(a.app.nextRotationKey(), 'lowerC');
  a.set('history', [{ program: 'ul-v3', session: 'upperC', exercises: [] }]);
  assert.equal(a.app.nextRotationKey(), 'lowerA');
});

test('Upper/Lower v3: the deadlift starts now as a new lift; other barbell lifts still wait', () => {
  const a = loadApp();
  const dl = a.app.getExercisesFor('ul-v3', 'lowerC', 4, 1).find(e => e.name === 'Barbell Deadlift');
  assert.ok(dl.gated, 'new lift');
  assert.equal(a.app.restrictionWarning('Barbell Deadlift', 'ul-v3'), '');
  assert.match(a.app.restrictionWarning('Barbell RDL', 'ul-v3'), /PhysioFlex review/);
  const opts = a.app.libraryOptionsHTML('ul-v3');
  assert.doesNotMatch(opts, /Barbell Deadlift \(after review\)/);
  assert.match(opts, /Barbell RDL \(after review\)/);
  assert.ok(a.get('PROGRAMS')['ul-v3'].constraints.some(c => c.includes('deadlift is the exception')));
});

test('Upper/Lower v3: Lower B has no hip thrust or pull-through and ends with a side plank, in every phase', () => {
  const a = loadApp();
  for (const phase of [1, 2, 3, 4]) {
    const lowerB = names(a, 'ul-v3', 'lowerB', 2, phase);
    assert.ok(!lowerB.includes('Machine Hip Thrust') && !lowerB.includes('Cable Pull-Through'), `phase ${phase}`);
    assert.equal(lowerB[lowerB.length - 1], 'Side Plank', `phase ${phase}: side plank last`);
  }
});

test('Upper/Lower v3: sessions fit 45 minutes: 9–14 sets, with full sets kept on the new lifts', () => {
  const a = loadApp();
  const sets = key => plain(a.app.getExercisesFor('ul-v3', key, 0, 3)).reduce((n, e) => n + e.sets, 0);
  assert.deepEqual(plain(a.get('PROGRAMS')['ul-v3'].rotation).map(sets), [11, 14, 12, 14, 9, 11]);
  for (const s of Object.values(a.get('PROGRAMS')['ul-v3'].sessions)) {
    for (const e of s.exercises.filter(e => e.gated)) assert.equal(e.sets, 3, e.name);
  }
  assert.equal(plain(a.app.getExercisesFor('ppl-v1', 'A-legs', 2, 1)).find(e => e.name === 'Leg Press').sets, 3, 'other programs keep their sets');
});

test('Upper/Lower v3: no pushdowns, dips or other direct elbow work in any session or phase', () => {
  const a = loadApp();
  for (const key of a.get('PROGRAMS')['ul-v3'].rotation) {
    for (const phase of [1, 2, 3, 4]) {
      const bad = names(a, 'ul-v3', key, 0, phase).filter(n => /pushdown$|dip|tricep|close-grip/i.test(n));
      assert.deepEqual(bad, [], `${key} phase ${phase}`);
    }
  }
  assert.ok(names(a, 'ul-v3', 'upperB', 3, 3).includes('Cable Pushdown Hold'));
  assert.ok(a.get('PROGRAMS')['ul-v3'].constraints.some(c => /Sore behind the elbows/.test(c)));
});

test('Upper/Lower v2: Lower B has no hip thrust, and its rules no longer name one', () => {
  const a = loadApp();
  assert.ok(!names(a, 'ul-v2', 'lowerB', 3, 1).includes('Machine Hip Thrust'));
  const rules = a.get('PROGRAMS')['ul-v2'].constraints;
  assert.ok(!rules.some(c => /hip thrust/i.test(c)));
  assert.ok(rules.some(c => c.startsWith('Cable pull-through is a re-entry probe')));
  assert.ok(a.get('PROGRAMS')['ppl-v1'].constraints.some(c => /machine hip thrust/.test(c)), 'v1 keeps its rule');
});

test('Upper/Lower v3: Lower B is not titled as a hinge day', () => {
  assert.doesNotMatch(loadApp().get('PROGRAMS')['ul-v3'].sessions.lowerB.subtitle, /Hinge/);
});

test('re-entry programs do not call the Arnold press the only cleared overhead lift', () => {
  const a = loadApp();
  for (const [program, key, day] of [['ppl-v2', 'A-push', 0], ['ul-v3', 'upperA', 1], ['ul-v3', 'upperB', 3]]) {
    const arnold = a.app.getExercisesFor(program, key, day, 1).find(e => e.name === 'Arnold Press');
    assert.ok(!arnold.notes.includes('Only cleared'), `${program} ${key}`);
  }
  const v1 = a.app.getExercisesFor('ppl-v1', 'A-push', 0, 1).find(e => e.name === 'Arnold Press');
  assert.ok(v1.notes.includes('Only cleared'));
});

// ── Workouts without a symptom check ─────────────────────────
function startLegs(a) {
  a.set('programId', 'ppl-v2');
  a.set('schedule', { week: 'A', dayIndex: 2 });
  a.app.startWorkout();
  return a.get('activeSession');
}

function tick(a, ei, si) {
  const set = a.get('activeSession').exercises[ei].sets[si];
  set.weight = set.weight || 10;
  set.reps = set.reps || 8;
  a.app.toggleSet(ei, si);
}

test('no symptom check: no exercise card shows one, in any program', () => {
  const a = loadApp();
  for (const [id, program] of Object.entries(a.get('PROGRAMS'))) {
    for (const key of Object.keys(program.sessions)) {
      a.set('programId', id);
      a.set('pickedSession', key);
      a.set('activeSession', null);
      a.app.startWorkout();
      a.get('activeSession').exercises.forEach((ex, ei) => {
        const html = a.app.exerciseCardHTML(ex, ei, true);
        assert.doesNotMatch(html, /Symptom check|Probe result|No symptoms|setProbe/, `${id} ${key} ${ex.name}`);
      });
    }
  }
});

test('no symptom check: a new lift and a probe finish and save without being asked for one', () => {
  const a = loadApp();
  const s = startLegs(a);
  assert.equal(s.exercises[0].name, 'Goblet Squat');
  s.exercises.forEach((ex, ei) => ex.sets.forEach((_, si) => tick(a, ei, si)));
  a.app.finishWorkout();
  assert.ok(!a.dialogs.some(d => d.startsWith('alert:')), a.dialogs.join(' | '));
  const rec = plain(a.get('history'))[0];
  assert.ok(rec, 'saved');
  assert.ok(rec.exercises.every(e => !('probeResult' in e)));
  assert.equal(a.app.gateStatus('Goblet Squat').streak, 1, 'every set done counts as clean');
});

test('finishing: a workout with nothing logged is offered for discard', () => {
  const a = loadApp();
  startLegs(a);
  a.app.finishWorkout();
  assert.ok(a.dialogs.some(d => d.includes('Discard')));
  assert.equal(a.get('history').length, 0);
});

test('remove: a new lift with a ticked set is kept for history, without asking for a check', () => {
  const a = loadApp();
  startLegs(a);
  tick(a, 0, 0);
  a.app.removeExercise(0);
  assert.notEqual(a.get('activeSession').exercises[0].name, 'Goblet Squat');
  assert.ok(!a.dialogs.some(d => d.startsWith('alert:')));
  a.app.finishWorkout();
  const saved = plain(a.get('history'))[0].exercises.find(e => e.name === 'Goblet Squat');
  assert.equal(saved.removed, true);
  assert.equal(saved.sets.filter(s => s.completed).length, 1);
});

test('finishing: a new lift left untouched is saved as not done and ends its streak', () => {
  const a = appWithHistory([goblet(9, 'none'), goblet(6, 'none')]);
  const s = startLegs(a);
  s.exercises.forEach((ex, ei) => { if (ei > 0) ex.sets.forEach((_, si) => tick(a, ei, si)); });
  a.app.finishWorkout();
  const saved = plain(a.get('history')).at(-1).exercises.find(e => e.name === 'Goblet Squat');
  assert.equal(saved.sets.filter(x => x.completed).length, 0);
  assert.equal(a.app.gateStatus('Goblet Squat').streak, 0);
});

test('remove: a new lift with no set done is kept as not done, and says so', () => {
  const a = loadApp();
  startLegs(a);
  tick(a, 1, 0);
  a.app.removeExercise(0);
  assert.ok(a.dialogs.some(d => d.includes('saved as not done')));
  a.app.finishWorkout();
  const rec = plain(a.get('history'))[0];
  const saved = rec.exercises.find(e => e.name === 'Goblet Squat');
  assert.equal(saved.removed, true);
  assert.ok(!(rec.skipped || []).includes('Goblet Squat'));
});

test('finishing: a symptom result entered before the update is kept', () => {
  const a = loadApp();
  const s = startLegs(a);
  s.exercises[0].probeResult = { status: 'symptoms', side: 'Centre', location: 'low back', sensation: 4 };
  a.app.finishWorkout();
  const saved = plain(a.get('history'))[0].exercises[0];
  assert.equal(saved.probeResult.status, 'symptoms', 'kept, even with no set ticked');
});

test('remove: a plain exercise is dropped and listed as removed', () => {
  const a = loadApp();
  startLegs(a);
  a.app.removeExercise(1);
  a.get('activeSession').exercises.forEach((_, i) => tick(a, i, 0));
  a.app.finishWorkout();
  const rec = plain(a.get('history'))[0];
  assert.deepEqual(rec.skipped, ['Leg Press']);
  assert.ok(!rec.exercises.some(e => e.name === 'Leg Press'));
});

test('history: an old workout shows its logged check but the edit form has no check to change', () => {
  const a = appWithHistory([goblet(3, 'symptoms')]);
  let html = '';
  a.app.document.querySelector = sel => (sel === '#detail-content'
    ? { set innerHTML(v) { html = v; } } : a.app.document.body);
  a.app.showHistoryDetail(0);
  assert.match(html, /Probe: symptoms — Centre, low back, 3\/10/);
  a.app.showHistoryDetail(0, true);
  assert.doesNotMatch(html, /edit-status|Symptom check/);
});

// ── Rest and supersets ───────────────────────────────────────
test('rest: compound 2:00, isolation 1:30, heavy barbell lifts longer', () => {
  const { app } = loadApp();
  assert.equal(app.defaultRest('Goblet Squat'), 120);
  assert.equal(app.defaultRest('Lat Pulldown'), 120);
  assert.equal(app.defaultRest('Seated Leg Curl'), 90);
  assert.equal(app.defaultRest('Pallof Press'), 90);
  assert.equal(app.defaultRest('Barbell Back Squat'), 180);
  assert.equal(app.defaultRest('Barbell Bench Press'), 150);
  assert.equal(app.defaultRest('Something typed in'), 90);
});

test('rest: Upper/Lower v3 is shorter, except on new lifts and heavy barbell lifts', () => {
  const { app } = loadApp();
  const rest = name => app.restFor({ id: 'x', name }, 'ul-v3');
  assert.equal(rest('Leg Press'), 90);
  assert.equal(rest('Seated Leg Curl'), 60);
  assert.equal(rest('Cable Pushdown Hold'), 60);
  for (const name of ['Goblet Squat', 'Dumbbell RDL', 'Seated Dumbbell Overhead Press']) assert.equal(rest(name), 120, name);
  assert.equal(rest('Barbell Deadlift'), 180);
  assert.equal(app.restFor({ id: 'x', name: 'Leg Press' }, 'ppl-v1'), 120, 'other programs unchanged');
});

test('supersets: a short switch to the partner, then the longer of the two rests', () => {
  const a = loadApp({ program: 'ul-v3' });
  a.set('pickedSession', 'upperA');
  a.run(`overrides['ul-v3:apl3'] = { rest: 100, sets: 3 };`);
  a.app.startWorkout();
  const ex = a.get('activeSession').exercises;
  const fp = ex.findIndex(e => e.name === 'Face Pulls');
  const curl = ex.findIndex(e => e.name === 'Cable Curl');
  tick(a, fp, 0);
  assert.equal(a.app.restRemaining(), 20);
  assert.match(a.get('activeSession').restLabel, /Cable Curl/);
  tick(a, curl, 0);
  assert.equal(a.app.restRemaining(), 100);
  // Here face pulls have a third set the curl doesn't, so that one gets the full rest straight away
  tick(a, fp, 1); tick(a, curl, 1); tick(a, fp, 2);
  assert.equal(a.app.restRemaining(), 100);
});

// Swaps the exercise at ei for name, as if picked in the swap dialog
function swap(a, ei, name) {
  const real = a.app.document.querySelector;
  a.app.document.querySelector = sel => (sel === '#swap-name' ? { value: name } : real(sel));
  a.app.openSwap(ei);
  a.app.applySwap();
  a.app.document.querySelector = real;
}

test('supersets: Upper A pairs face pulls with a cable curl, so both are at one cable station', () => {
  const a = loadApp();
  const upperA = a.get('PROGRAMS')['ul-v3'].sessions.upperA.exercises;
  assert.equal(upperA.find(e => e.name === 'Face Pulls').pair, 'Cable Curl');
  assert.ok(!upperA.some(e => e.name === 'Incline Dumbbell Curl'));
});

test('supersets: Upper A face pulls + cable curl is the only superset left in Upper/Lower v3', () => {
  const a = loadApp();
  const sessions = a.get('PROGRAMS')['ul-v3'].sessions;
  const paired = Object.values(sessions).flatMap(s => s.exercises.filter(e => e.pair).map(e => e.name));
  assert.deepEqual(paired.sort(), ['Cable Curl', 'Face Pulls']);
});

test('supersets: swapping either half keeps the superset, and swapping back restores it', () => {
  const a = loadApp({ program: 'ul-v3' });
  a.set('pickedSession', 'upperA');
  a.app.startWorkout();
  const ex = () => a.get('activeSession').exercises;
  const fp = ex().findIndex(e => e.name === 'Face Pulls');
  const curl = ex().findIndex(e => e.name === 'Cable Curl');

  swap(a, curl, 'Cable Rope Hammer Curl');
  assert.equal(ex()[curl].pair, 'Face Pulls');
  assert.equal(a.app.supersetPartner(ex()[fp]).name, 'Cable Rope Hammer Curl');
  tick(a, fp, 0);
  assert.match(a.get('activeSession').restLabel, /Cable Rope Hammer Curl/);

  swap(a, fp, 'Reverse Pec Deck');
  assert.equal(a.app.supersetPartner(ex()[curl]).name, 'Reverse Pec Deck');

  swap(a, curl, 'Cable Curl');
  assert.equal(ex()[curl].swappedFrom, undefined);
  assert.equal(a.app.supersetPartner(ex()[fp]).name, 'Cable Curl');
});

test('supersets: a lift with no partner gains none when swapped', () => {
  const a = loadApp({ program: 'ul-v3' });
  a.set('pickedSession', 'upperA');
  a.app.startWorkout();
  swap(a, 0, 'Seated Cable Chest Press');
  assert.equal(a.get('activeSession').exercises[0].pair, undefined);
});

test('swap: the pushdown hold offers the pushdown, with the careful restart cue and not the old one', () => {
  const a = loadApp({ program: 'ul-v3', phaseOverride: 3 });
  a.set('pickedSession', 'upperB');
  a.app.startWorkout();
  const ei = a.get('activeSession').exercises.findIndex(e => e.name === 'Cable Pushdown Hold');
  const real = a.app.document.querySelector;
  const options = { dataset: {} };
  a.app.document.querySelector = sel => (sel === '#swap-name' ? { value: 'Cable Tricep Pushdown' } : sel === '#swap-options' ? options : real(sel));
  a.app.openSwap(ei);
  a.app.applySwap();
  a.app.document.querySelector = real;
  const swapped = a.get('activeSession').exercises[ei];
  assert.equal(swapped.name, 'Cable Tricep Pushdown');
  assert.match(swapped.notes, /2 weeks with no elbow pain/);
  assert.doesNotMatch(swapped.notes, /full extension/);
});

// ── Program edits ────────────────────────────────────────────
test('edits: an edit in one program leaves the others alone', () => {
  const a = loadApp();
  a.run(`overrides['ul-v3:ap2'] = { sets: 4 };`);
  const sets = (program, key, day) => a.app.getExercisesFor(program, key, day, 1).find(e => e.name === 'Arnold Press').sets;
  assert.equal(sets('ul-v3', 'upperA', 1), 4);
  assert.equal(sets('ppl-v1', 'A-push', 0), 3);
  assert.equal(sets('ppl-v2', 'A-push', 0), 3);
});

test('edits: old-style edits keep only the changed fields, in every program with that exercise', () => {
  const probe = loadApp();
  const chest = probe.app.findDefaultExercise('ap1');
  const pallof = probe.app.findDefaultExercise('al6');
  const a = loadApp({ overrides: {
    ap1: { sets: chest.sets, reps: '10 @ 20kg', notes: chest.notes },
    al6: { sets: pallof.sets, reps: pallof.reps, notes: pallof.notes },
  } });
  assert.deepEqual(a.stored('overrides'), {
    'ppl-v1:ap1': { reps: '10 @ 20kg' },
    'ppl-v2:ap1': { reps: '10 @ 20kg' },
    'ul-v3:ap1': { reps: '10 @ 20kg' },
  });
  const pallofV3 = a.app.getExercisesFor('ul-v3', 'lowerA', 0, 1).find(e => e.name === 'Pallof Press');
  assert.equal(pallofV3.sets, 2, "an unchanged old edit doesn't undo v3's 2 sets");
});

test('edits: new-style edits survive loading unchanged', () => {
  const edits = { 'ul-v3:ap2': { rest: 150 } };
  const a = loadApp({ overrides: edits });
  assert.deepEqual(a.stored('overrides'), edits);
  assert.deepEqual(plain(a.get('overrides')), edits);
});

test('edits: an edited rest is used for that program only', () => {
  const a = loadApp();
  a.run(`overrides['ul-v3:ap2'] = { rest: 150 };`);
  const arnold = { id: 'ap2', name: 'Arnold Press' };
  assert.equal(a.app.restFor(arnold, 'ul-v3'), 150);
  assert.equal(a.app.restFor(arnold, 'ppl-v1'), 120);
});

// ── Warm-ups ─────────────────────────────────────────────────
test('warm-up: phase 2 legs include the hip hinge drill, within 6 drills plus a ramp-up set', () => {
  const a = loadApp();
  for (const [program, key, day] of [['ul-v3', 'lowerB', 2], ['ppl-v2', 'A-legs', 2], ['ppl-v2', 'B-legs', 5]]) {
    const items = plain(a.app.buildWarmup('lower', a.app.getExercisesFor(program, key, day, 2))).map(i => i.name);
    assert.ok(items.includes('Hip Hinge Wall Tap'), `${program} ${key}`);
    assert.ok(items.length <= 7);
    assert.equal(items.at(-1), 'Ramp-up set: Goblet Squat');
  }
});

test('warm-up: the short version keeps Cat-Cow, the first lift\'s drills, other new lifts\' first drill and the ramp-up', () => {
  const a = loadApp();
  const short = key => plain(a.app.buildWarmup(key.slice(0, 5), a.app.getExercisesFor('ul-v3', key, 0, 3), true)).map(i => i.name);
  assert.deepEqual(short('lowerB'), ['Cat-Cow', 'Ankle Circles', 'Bodyweight Box Squat', 'Glute Bridge (bodyweight)', 'Hip Hinge Wall Tap', 'Ramp-up set: Goblet Squat']);
  assert.deepEqual(short('lowerC'), ['Cat-Cow', 'Dowel Hip Hinge', 'Brace Breathing', 'Glute Bridge (bodyweight)', 'Ramp-up set: Barbell Deadlift']);
  for (const key of a.get('PROGRAMS')['ul-v3'].rotation) assert.ok(short(key).length <= 6, key);
});

test('warm-up: the ramp-up set skips core and probe work', () => {
  const a = loadApp();
  const items = plain(a.app.buildWarmup('upper', a.app.getExercisesFor('ul-v2', 'upperA', 0, 1)));
  assert.equal(items.at(-1).name, 'Ramp-up set: Machine Chest Press');
});

// ── Warnings for lifts the plan doesn't allow yet ────────────
test('warnings: barbell squats and hinges wait for the review; v2 lifts wait for their phase', () => {
  const { app } = loadApp();
  assert.match(app.restrictionWarning('Barbell Back Squat', 'ppl-v2'), /review/);
  assert.match(app.restrictionWarning('Dumbbell RDL', 'ul-v3'), /phase 2/);
  assert.equal(app.restrictionWarning('Goblet Squat', 'ppl-v2'), '');
  assert.equal(app.restrictionWarning('Barbell Bench Press', 'ppl-v2'), '');
  assert.match(app.restrictionWarning('Goblet Squat', 'ppl-v1'), /on hold/);
  assert.equal(loadApp({ phaseOverride: 4 }).app.restrictionWarning('Barbell Deadlift', 'ppl-v2'), '');
});

// ── Physio report ────────────────────────────────────────────
test('report: old symptoms, every new lift and probes in the period, nothing older', () => {
  const a = appWithHistory([
    workout(60, [lift('Goblet Squat', 'symptoms')]),
    workout(10, [lift('Goblet Squat', 'symptoms', { done: 0 })], { notes: 'Pulled on set 1' }),
    workout(5, [lift('Barbell Back Squat', 'clean'), { ...lift('Cable Pull-Through', 'clean'), gated: undefined }]),
  ]);
  const r = plain(a.app.buildReport('28'));
  assert.equal(r.workouts, 2);
  assert.equal(r.symptoms.length, 1);
  assert.deepEqual(r.lifts.map(l => l.name), ['Goblet Squat', 'Barbell Back Squat', 'Cable Pull-Through']);
  const text = a.app.reportText(a.app.buildReport('28'));
  assert.match(text, /SYMPTOMS LOGGED BY THE OLD CHECK \(1\)/);
  assert.match(text, /Pulled on set 1/);
});

test('report: a lift logged without a check reads as all sets done or not, never clean', () => {
  const { app } = loadApp();
  assert.equal(app.checkText(lift('Goblet Squat', 'none')), 'all sets done');
  assert.equal(app.checkText(lift('Goblet Squat', 'clean')), 'clean');
  assert.equal(app.checkText(lift('Goblet Squat', 'none', { done: 2 })), 'not all sets done');
  assert.equal(app.checkText(lift('Goblet Squat', 'no-control')), 'tempo or left side NOT in control');
});

test('report: with no old symptoms, no "none logged" claim; every exercise note and stopped lift is listed', () => {
  const legPress = { id: 'y', name: 'Leg Press', targetReps: '10', sets: [{ weight: 50, reps: 10, completed: true }], userNote: 'Low back tight on set 2' };
  const a = appWithHistory([
    workout(5, [lift('Goblet Squat', 'none'), legPress]),
    workout(2, [lift('Goblet Squat', 'none', { done: 0 })]),
  ]);
  const r = a.app.buildReport('28');
  const text = a.app.reportText(r);
  const html = a.app.reportHTML(r);
  for (const out of [text, html]) {
    assert.doesNotMatch(out, /None logged|SYMPTOMS|Symptoms logged/);
    assert.match(out, /no longer records symptoms/);
    assert.match(out, /Leg Press: Low back tight on set 2/);
  }
  assert.deepEqual(plain(r.lifts[0].rows.map(x => x.check)), ['all sets done', 'not all sets done']);
});

test('report: sets read as load × reps with RIR, and unfinished sets are counted', () => {
  const { app } = loadApp();
  assert.equal(app.setsText(lift('Goblet Squat', 'clean', { done: 2 }).sets), '8 kg × 8, 8 · RIR 3, 3 · 1 set not done');
  assert.equal(app.setsText(lift('Goblet Squat', 'clean', { done: 0 }).sets), 'no sets done');
});

// ── Program data stays consistent ────────────────────────────
test('data: every exercise in every program has library cues', () => {
  const a = loadApp();
  const library = a.get('LIBRARY');
  for (const [id, program] of Object.entries(a.get('PROGRAMS'))) {
    for (const [key, session] of Object.entries(program.sessions)) {
      for (const ex of session.exercises) assert.ok(library[ex.name], `${id} ${key}: ${ex.name}`);
    }
  }
});

test('data: library entries, warm-up drills and stand-ins all line up', () => {
  const a = loadApp();
  const library = a.get('LIBRARY');
  const areas = plain(a.get('LIBRARY_AREAS'));
  for (const [name, lib] of Object.entries(library)) {
    assert.ok(areas.includes(lib.area), `${name} area`);
    assert.ok(lib.cues.length >= 3, `${name} cues`);
  }
  const drills = a.get('DRILLS');
  for (const [lift, list] of Object.entries(a.get('PREP'))) {
    assert.ok(library[lift], `PREP ${lift}`);
    for (const d of list) assert.ok(drills[d], `drill ${d}`);
  }
  for (const [lift, options] of Object.entries(a.get('SUBSTITUTES'))) {
    assert.ok(library[lift], `SUBSTITUTES ${lift}`);
    for (const o of options) assert.ok(library[o.name], `stand-in ${o.name}`);
  }
});

test('data: rotations name real sessions and superset partners point back at each other', () => {
  const a = loadApp();
  for (const [id, program] of Object.entries(a.get('PROGRAMS'))) {
    for (const key of program.rotation || []) assert.ok(program.sessions[key], `${id} ${key}`);
    for (const [key, session] of Object.entries(program.sessions)) {
      for (const ex of session.exercises.filter(e => e.pair)) {
        const partner = session.exercises.find(e => e.name === ex.pair);
        assert.ok(partner && partner.pair === ex.name, `${id} ${key}: ${ex.name} ⇄ ${ex.pair}`);
      }
    }
  }
});

// The background photo lives in IndexedDB, which the sandbox doesn't have, so these swap in a stand-in store
function withPhotoStore(a, put) {
  a.app.__put = put;
  a.run('photoStore.put = blob => __put(blob);');
}

test('background: the photo goes to IndexedDB and never into localStorage, which history needs', async () => {
  const a = appWithHistory([goblet(1, 'clean')]);
  const kept = [];
  withPhotoStore(a, blob => { kept.push(blob); return Promise.resolve(); });
  assert.equal(await a.run('keepPhoto("PHOTO")'), true);
  assert.deepEqual(kept, ['PHOTO']);
  assert.deepEqual(a.dialogs, []);
  assert.equal(a.stored('bgPhoto'), null);
  // Nothing about the photo touched the workout data
  assert.equal(a.stored('history').length, 1);
});

test('background: a photo that will not fit says so, and history still saves', async () => {
  const a = appWithHistory([goblet(1, 'clean')]);
  withPhotoStore(a, () => Promise.reject(Object.assign(new Error('full'), { name: 'QuotaExceededError' })));
  assert.equal(await a.run('keepPhoto("PHOTO")'), false);
  assert.match(a.dialogs.join('\n'), /not enough room/);
  a.set('history', [goblet(2, 'clean'), goblet(1, 'clean')]);
  a.run('saveHistory()');
  assert.equal(a.stored('history').length, 2);
});

test('background: a store that fails for another reason gets its own message', async () => {
  const a = loadApp();
  withPhotoStore(a, () => Promise.reject(new Error('IndexedDB unavailable')));
  assert.equal(await a.run('keepPhoto("PHOTO")'), false);
  assert.match(a.dialogs.join('\n'), /could not be saved/);
});

test('background: fade is saved, and a full storage does not throw from the slider', () => {
  const a = loadApp();
  a.run('saveFade(55)');
  assert.equal(a.stored('bgFade'), 55);
  a.run('localStorage.setItem = () => { throw new Error("QuotaExceededError"); }');
  assert.doesNotThrow(() => a.run('saveFade(60)'));
  assert.equal(a.stored('bgFade'), 55);
});

// ── Learning the big lifts ───────────────────────────────────
test('learn: every guide and every variation is a library exercise, so it can be swapped in', () => {
  const a = loadApp();
  const library = a.get('LIBRARY');
  for (const [name, guide] of Object.entries(a.get('LEARN'))) {
    assert.ok(library[name], `LEARN ${name}`);
    assert.ok(guide.learn.length >= 2, `${name} practice tips`);
    assert.ok(guide.variations.length >= 2, `${name} variations`);
    for (const v of guide.variations) {
      assert.ok(library[v.name], `${name} → ${v.name}`);
      assert.notEqual(v.name, name);
      assert.ok(v.why, `${name} → ${v.name} says what it changes`);
    }
  }
});

test('learn: the guide shows cues, practice tips and variations, and plain cues elsewhere', () => {
  const { app } = loadApp();
  const squat = app.guideHTML('Barbell Back Squat');
  assert.match(squat, /Practising it/);
  assert.match(squat, /Heels-Elevated Goblet Squat/);
  assert.equal(app.guideSummary('Barbell Back Squat'), 'Technique, practice & variations');
  assert.doesNotMatch(app.guideHTML('Leg Extension'), /Variations/);
  assert.equal(app.guideSummary('Leg Extension'), 'Technique cues');
  assert.equal(app.guideHTML('Not An Exercise'), '');
});

test('barbell basics: the barbell lifts carry no restriction warning there, but still do in re-entry', () => {
  const { app } = loadApp();
  for (const lift of ['Barbell Back Squat', 'Barbell Deadlift', 'Barbell Overhead Press', 'Front Squat', 'Sumo Deadlift']) {
    assert.equal(app.restrictionWarning(lift, 'bb-v1'), '', lift);
    assert.match(app.restrictionWarning(lift, 'ppl-v2'), /PhysioFlex review/, lift);
    if (lift !== 'Barbell Deadlift') assert.match(app.restrictionWarning(lift, 'ul-v3'), /PhysioFlex review/, lift);
  }
  assert.doesNotMatch(app.libraryOptionsHTML('bb-v1'), /after review/);
  assert.match(app.libraryOptionsHTML('ul-v3'), /Front Squat \(after review\)/);
});

test('barbell basics: squats, deadlifts and the standing press are marked as new lifts', () => {
  const a = loadApp({ program: 'bb-v1' });
  const all = Object.keys(a.get('PROGRAMS')['bb-v1'].sessions)
    .flatMap(key => plain(a.app.getExercisesFor('bb-v1', key, 0, 1)));
  const checked = all.filter(e => e.gated).map(e => e.name);
  for (const lift of ['Barbell Back Squat', 'Barbell RDL', 'Barbell Deadlift', 'Front Squat', 'Barbell Overhead Press']) {
    assert.ok(checked.includes(lift), lift);
  }
  assert.ok(!checked.includes('Barbell Bench Press'));
  // Each session opens with its main barbell lift
  assert.deepEqual(['lowerA', 'upperA', 'lowerB', 'upperB'].map(k => names(a, 'bb-v1', k, 0, 1)[0]),
    ['Barbell Back Squat', 'Barbell Bench Press', 'Barbell Deadlift', 'Barbell Overhead Press']);
});
