import assert from 'node:assert/strict';
import {test} from 'node:test';
import {activeViewer, editViewerVoice, filterViewers, viewerList} from '../ui/src/viewer-list.ts';

const baseline = {
  voiceChanges: {},
  users: {小明: {voice: 'native:Ting', spokenName: '明明'}, Alice: {playbackGain: 0.5}},
  default: {voice: 'default'},
  ignoredUsers: ['小明', 'Bob'],
  ignoredEnterUsers: ['Carla'],
};
const live = {小明: {voice: 'other'}, Dan: {voice: 'live'}};
const label = voice => voice === 'native:Ting' ? '婷婷' : voice;
const names = rows => rows.map(row => row.name).sort();

test('viewer list merges rules, live voices and both ignore lists by exact nickname', () => {
  const rows = viewerList(baseline, baseline, live, label);
  assert.deepEqual(names(rows), ['Alice', 'Bob', 'Carla', 'Dan', '小明']);
  assert.deepEqual(names(filterViewers(rows, 'configured', '')), ['Alice', '小明']);
  assert.deepEqual(names(filterViewers(rows, 'ignored', '')), ['Bob', 'Carla', '小明']);
  assert.deepEqual(names(filterViewers(rows, 'unsaved', '')), []);
  for (const query of ['明明', '婷婷', ' ting ']) assert.deepEqual(names(filterViewers(rows, 'all', query)), ['小明']);
  assert.deepEqual(names(filterViewers(rows, 'all', 'aLiCe')), ['Alice']);
  assert.deepEqual(names(filterViewers(rows, 'all', 'LIVE')), ['Dan']);
  assert.deepEqual(names(filterViewers(rows, 'ignored', 'live')), []);
});

test('automatic selection waits for live voices and uses the first merged viewer', () => {
  const draft = {...baseline, users: {Bravo: {}}, ignoredUsers: [], ignoredEnterUsers: []};
  const pick = (state, selected = '') => activeViewer(viewerList(draft, draft, state, label), selected, state)?.name;
  const state = {Alpha: {voice: 'live'}};
  assert.equal(pick(null), undefined);
  assert.equal(pick({}), 'Bravo');
  assert.equal(pick(state), 'Alpha');
  assert.equal(pick(null, 'Bravo'), 'Bravo');
  assert.equal(pick(state, 'Bravo'), 'Bravo');
  assert.equal(pick({...state, Aaron: {voice: 'new'}}, 'Alpha'), 'Alpha');
  assert.equal(pick({}, 'Alpha'), 'Bravo');
  assert.equal(activeViewer([], '', {}), undefined);
});

test('draft changes include ignore-only edits and pending removals until saved', () => {
  const draft = {...baseline, users: {小明: {}, Alice: {...baseline.users.Alice}, Dan: {voice: 'fixed'}},
    ignoredUsers: ['小明'], ignoredEnterUsers: ['Carla', 'Eve']};
  const rows = viewerList(draft, baseline, live, label);
  assert.deepEqual(names(filterViewers(rows, 'unsaved', '')), ['Bob', 'Dan', 'Eve', '小明']);
  assert.deepEqual(names(filterViewers(rows, 'unsaved', 'fixed')), ['Dan']);
  assert.deepEqual(names(filterViewers(rows, 'all', 'other')), ['小明']);
  const saved = viewerList(draft, draft, live, label);
  assert.deepEqual(names(filterViewers(saved, 'unsaved', '')), []);
  assert.ok(!names(saved).includes('Bob'));
});

test('a removed rule can still be reviewed without live state, including reserved object names', () => {
  const draft = {...baseline, users: {}, ignoredUsers: ['__proto__', 'constructor']};
  const rows = viewerList(draft, baseline, null, label);
  assert.deepEqual(names(filterViewers(rows, 'configured', '')), []);
  assert.deepEqual(names(filterViewers(rows, 'unsaved', '')), ['Alice', 'Bob', '__proto__', 'constructor', '小明']);
});

test('an unlocked draft follows the selected voice through polling, locking, unlocking and clearing', () => {
  let draft = baseline;
  const row = (state = live) => viewerList(draft, baseline, state, label).find(row => row.name === 'Dan');
  function select(voice, locked) {
    draft = {...draft, ...editViewerVoice(draft, row(), voice, locked)};
  }
  assert.equal(row().personalVoice, 'live');
  select('new', false);
  assert.equal(row().changed, true);
  assert.equal(row({Dan: {voice: 'another'}}).voice, 'new');
  assert.deepEqual(draft.voiceChanges, {Dan: {previous: 'live', voice: 'new'}});
  assert.equal(draft.users.Dan, undefined);
  select('new', true);
  assert.deepEqual(draft.voiceChanges, {});
  assert.equal(row().user.voice, 'new');
  select('new', false);
  assert.equal(row().user, undefined);
  assert.equal(row().voice, 'new');
  select('', false);
  assert.equal(row().personalVoice, '');
  assert.equal(row().voice, 'default');
  assert.equal(draft.voiceChanges.Dan.voice, null);
  select('live', false);
  assert.equal(row().changed, false);
});

test('unlocking retains the saved voice even before plugin startup and preserves other rules', () => {
  const row = viewerList(baseline, baseline, {}, label).find(row => row.name === '小明');
  const update = editViewerVoice(baseline, row, row.personalVoice, false);
  assert.deepEqual(update.users.小明, {spokenName: '明明'});
  assert.deepEqual(update.voiceChanges.小明, {previous: null, voice: 'native:Ting'});
});
