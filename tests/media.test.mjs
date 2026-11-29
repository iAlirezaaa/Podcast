import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTime, safeMediaUrl, getPlayableEpisodes, getResumePosition } from '../public/assets/media.js';

test('time labels are finite, nonnegative and correctly formatted beyond an hour', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(65.8), '1:05');
  assert.equal(formatTime(3601), '1:00:01');
  assert.equal(formatTime(7329), '2:02:09');
  for (const value of [-5, NaN, Infinity, undefined, 'invalid']) assert.equal(formatTime(value), '0:00');
});

test('media URLs support real remote media and relative deployment paths', () => {
  const base = 'https://ialirezaaa.github.io/podcast/';
  assert.equal(safeMediaUrl('audio/intro.mp3', base), `${base}audio/intro.mp3`);
  assert.equal(safeMediaUrl('/shared/audio.mp3', base), 'https://ialirezaaa.github.io/shared/audio.mp3');
  assert.equal(safeMediaUrl('https://cdn.example.org/listen?id=123', base), 'https://cdn.example.org/listen?id=123');
  assert.equal(safeMediaUrl('//cdn.example.org/episode.mp3', base), 'https://cdn.example.org/episode.mp3');
  assert.equal(safeMediaUrl('http://localhost:3000/test.mp3', base), 'http://localhost:3000/test.mp3');
});

test('media URLs reject executable schemes, embedded credentials and malformed input', () => {
  const rejected = [
    undefined, null, {}, '', '  ', 'javascript:alert(1)', 'data:audio/mpeg;base64,AAAA',
    'blob:https://example.org/id', 'file:///private.wav', 'ftp://example.org/audio.wav',
    'https://user:secret@example.org/audio.mp3', 'java\nscript:alert(1)',
    'https://example.org/\u0000audio.mp3', 'https://[broken/audio.mp3',
  ];
  for (const value of rejected) assert.equal(safeMediaUrl(value), null, String(value));
  assert.equal(safeMediaUrl('relative.mp3', 'not a URL'), null);
});

test('playlist contains only published playable episodes with unique ids', () => {
  const episodes = [
    { id: 'planned', title: 'Soon', status: 'planned', audioUrl: 'https://example.org/a.mp3' },
    { id: 'video-only', status: 'published', audioUrl: null },
    { id: 'dangerous', status: 'published', audioUrl: 'javascript:alert(1)' },
    { id: 'first', title: 'First', status: 'published', audioUrl: './audio/first.mp3' },
    { id: 'first', title: 'Duplicate', status: 'published', audioUrl: 'https://example.org/duplicate.mp3' },
    { id: '', status: 'published', audioUrl: 'https://example.org/empty.mp3' },
    null,
    { id: 'second', title: 'Second', status: 'published', audioUrl: 'https://example.org/second.mp3' },
  ];
  const actual = getPlayableEpisodes(episodes, 'https://example.org/podcast/');
  assert.deepEqual(actual.map(({ id }) => id), ['first', 'second']);
  assert.equal(actual[0].audioUrl, 'https://example.org/podcast/audio/first.mp3');
  assert.equal(episodes[3].audioUrl, './audio/first.mp3');
  assert.notEqual(actual[0], episodes[3]);
  assert.deepEqual(getPlayableEpisodes(null), []);
});

test('resume rejects broken progress and restarts finished episodes', () => {
  assert.equal(getResumePosition(125, 1800), 125);
  assert.equal(getResumePosition(1796, 1800), 0);
  assert.equal(getResumePosition(1805, 1800), 0);
  assert.equal(getResumePosition(-1, 1800), 0);
  assert.equal(getResumePosition('broken', 1800), 0);
  assert.equal(getResumePosition(Infinity, 1800), 0);
  assert.equal(getResumePosition(125, NaN), 125);
});
