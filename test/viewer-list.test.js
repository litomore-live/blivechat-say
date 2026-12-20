import assert from 'node:assert/strict';
import {test} from 'node:test';
import {filterViewers, viewerList} from '../ui/src/viewer-list.ts';

const baseline = {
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
  assert.deepEqual(names(filterViewers(rows, '已设置', '')), ['Alice', '小明']);
  assert.deepEqual(names(filterViewers(rows, '已忽略', '')), ['Bob', 'Carla', '小明']);
  assert.deepEqual(names(filterViewers(rows, '未保存', '')), []);
  for (const query of ['明明', '婷婷', ' ting ']) assert.deepEqual(names(filterViewers(rows, '全部', query)), ['小明']);
  assert.deepEqual(names(filterViewers(rows, '全部', 'aLiCe')), ['Alice']);
  assert.deepEqual(names(filterViewers(rows, '全部', 'LIVE')), ['Dan']);
  assert.deepEqual(names(filterViewers(rows, '已忽略', 'live')), []);
});

test('draft changes include ignore-only edits and pending removals until saved', () => {
  const draft = {...baseline, users: {小明: {}, Alice: {...baseline.users.Alice}, Dan: {voice: 'fixed'}},
    ignoredUsers: ['小明'], ignoredEnterUsers: ['Carla', 'Eve']};
  const rows = viewerList(draft, baseline, live, label);
  assert.deepEqual(names(filterViewers(rows, '未保存', '')), ['Bob', 'Dan', 'Eve', '小明']);
  assert.deepEqual(names(filterViewers(rows, '未保存', 'fixed')), ['Dan']);
  assert.deepEqual(names(filterViewers(rows, '全部', 'other')), ['小明']);
  const saved = viewerList(draft, draft, live, label);
  assert.deepEqual(names(filterViewers(saved, '未保存', '')), []);
  assert.ok(!names(saved).includes('Bob'));
});

test('a removed rule can still be reviewed without live state, including reserved object names', () => {
  const draft = {...baseline, users: {}, ignoredUsers: ['__proto__', 'constructor']};
  const rows = viewerList(draft, baseline, null, label);
  assert.deepEqual(names(filterViewers(rows, '已设置', '')), []);
  assert.deepEqual(names(filterViewers(rows, '未保存', '')), ['Alice', 'Bob', '__proto__', 'constructor', '小明']);
});
