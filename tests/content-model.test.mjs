import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PODCAST_PLATFORMS,
  parseYouTubeUrl,
  normalizeEpisodeVideo,
  validatePublicUrl,
  validateEpisodePlatforms,
  validateEpisodeDetails,
} from '../public/assets/content-model.js';

const VIDEO_ID = 'dQw4w9WgXcQ';
const SECOND_ID = 'aqz-KE-bpKQ';
const CANONICAL = `https://www.youtube.com/watch?v=${VIDEO_ID}`;

test('YouTube parser supports watch, short-share, Shorts, live and embed URL forms', () => {
  const urls = [
    `https://www.youtube.com/watch?v=${VIDEO_ID}`,
    `https://youtube.com/watch?v=${VIDEO_ID}&t=90&list=PLtest&feature=shared#t=100`,
    `http://m.youtube.com/watch?feature=shared&v=${VIDEO_ID}`,
    `HTTPS://WWW.YOUTUBE.COM:443/watch?v=${VIDEO_ID}`,
    `https://youtu.be/${VIDEO_ID}?si=someTracking&t=45`,
    `https://www.youtu.be/${VIDEO_ID}/`,
    `https://youtube.com/shorts/${VIDEO_ID}?feature=share`,
    `https://www.youtube.com/live/${VIDEO_ID}?si=tracking`,
    `https://www.youtube.com/embed/${VIDEO_ID}?start=30`,
    `https://youtube-nocookie.com/embed/${VIDEO_ID}`,
    `https://www.youtube-nocookie.com/embed/${VIDEO_ID}?rel=0`,
    `https://music.youtube.com/watch?v=${VIDEO_ID}&list=RDtest`,
  ];
  for (const input of urls) assert.deepEqual(parseYouTubeUrl(input), { id: VIDEO_ID, url: CANONICAL }, input);
});

test('YouTube parser keeps IDs case-sensitive and permits valid dash/underscore characters', () => {
  assert.deepEqual(parseYouTubeUrl('https://youtu.be/AbC_dEf-Gh1'), {
    id: 'AbC_dEf-Gh1', url: 'https://www.youtube.com/watch?v=AbC_dEf-Gh1',
  });
});

test('blank optional video fields return null', () => {
  for (const value of [undefined, null, '', '   ']) assert.equal(parseYouTubeUrl(value), null);
});

test('YouTube parser rejects channels, playlists, malformed IDs and ambiguous watch URLs', () => {
  const urls = [
    'https://youtube.com/@hades',
    'https://youtube.com/channel/UCsomeChannel',
    'https://youtube.com/playlist?list=PLsomeList',
    'https://youtube.com/watch',
    'https://youtube.com/watch?v=short',
    `https://youtube.com/watch?v=${VIDEO_ID}x`,
    `https://youtube.com/watch?v=${VIDEO_ID}&v=${SECOND_ID}`,
    `https://youtube.com/watch?v=${VIDEO_ID}&v=${VIDEO_ID}`,
    `https://youtube.com/anything/${VIDEO_ID}`,
    `https://youtube.com/shorts/${VIDEO_ID}/extra`,
    `https://youtu.be/${VIDEO_ID}/extra`,
    `https://youtube-nocookie.com/watch?v=${VIDEO_ID}`,
    `https://youtube.com:444/watch?v=${VIDEO_ID}`,
    VIDEO_ID,
  ];
  for (const url of urls) assert.throws(() => parseYouTubeUrl(url), Error, url);
});

test('YouTube parser rejects deceptive hosts, credentials and executable/relative input', () => {
  const inputs = [
    `https://youtube.com.evil.test/watch?v=${VIDEO_ID}`,
    `https://notyoutube.com/watch?v=${VIDEO_ID}`,
    `https://evil.test/youtube.com/watch?v=${VIDEO_ID}`,
    `https://youtube.com@evil.test/watch?v=${VIDEO_ID}`,
    `https://user:password@youtube.com/watch?v=${VIDEO_ID}`,
    `https://youtu.be.evil.test/${VIDEO_ID}`,
    `//youtube.com/watch?v=${VIDEO_ID}`,
    `/watch?v=${VIDEO_ID}`,
    `javascript:location='https://youtube.com/watch?v=${VIDEO_ID}'`,
    'data:text/html,<h1>Bad</h1>',
    `https:\\youtube.com\\watch?v=${VIDEO_ID}`,
    `https://youtube.com/\nwatch?v=${VIDEO_ID}`,
    {}, 42,
  ];
  for (const input of inputs) assert.throws(() => parseYouTubeUrl(input), Error, String(input));
});

test('legacy youtubeId normalizes into a full video URL without mutating its episode', () => {
  const episode = Object.freeze({ id: 'first', title: 'First episode', youtubeId: VIDEO_ID });
  const result = normalizeEpisodeVideo(episode);
  assert.deepEqual(result, { ...episode, youtubeUrl: CANONICAL });
  assert.notEqual(result, episode);
  assert.equal(Object.hasOwn(episode, 'youtubeUrl'), false);
});

test('full video URLs populate a backwards-compatible ID and clean tracking', () => {
  const episode = { id: 'first', youtubeUrl: `https://youtu.be/${VIDEO_ID}?si=track&t=40` };
  assert.deepEqual(normalizeEpisodeVideo(episode), { id: 'first', youtubeId: VIDEO_ID, youtubeUrl: CANONICAL });
  assert.equal(episode.youtubeId, undefined);
});

test('matching URL/id pairs normalize; conflicting or malformed fields never silently win', () => {
  assert.deepEqual(normalizeEpisodeVideo({ youtubeId: ` ${VIDEO_ID} `, youtubeUrl: CANONICAL }), {
    youtubeId: VIDEO_ID, youtubeUrl: CANONICAL,
  });
  assert.throws(() => normalizeEpisodeVideo({ youtubeId: SECOND_ID, youtubeUrl: CANONICAL }), /یکسان نیست/u);
  assert.throws(() => normalizeEpisodeVideo({ youtubeId: 'broken', youtubeUrl: CANONICAL }), /youtubeId/u);
  assert.throws(() => normalizeEpisodeVideo({ youtubeId: VIDEO_ID, youtubeUrl: 'javascript:alert(1)' }));
  assert.throws(() => normalizeEpisodeVideo({ youtubeId: CANONICAL }), /youtubeUrl/u);
  assert.throws(() => normalizeEpisodeVideo({ youtubeId: 12345678901 }));
});

test('video-less episodes remain video-less, and invalid episode containers fail clearly', () => {
  assert.deepEqual(normalizeEpisodeVideo({ id: 'planned' }), { id: 'planned', youtubeId: null, youtubeUrl: null });
  assert.deepEqual(normalizeEpisodeVideo({ youtubeId: '', youtubeUrl: ' ' }), { youtubeId: null, youtubeUrl: null });
  for (const value of [null, undefined, 'episode', []]) assert.throws(() => normalizeEpisodeVideo(value), /قسمت/u);
});

test('public URLs accept absolute HTTP(S) endpoints while preserving their useful query data', () => {
  assert.equal(validatePublicUrl(' https://OPEN.SPOTIFY.COM/episode/abc?si=share '), 'https://open.spotify.com/episode/abc?si=share');
  assert.equal(validatePublicUrl('http://localhost:8080/test.mp3'), 'http://localhost:8080/test.mp3');
  assert.equal(validatePublicUrl('https://example.org'), 'https://example.org/');
  for (const value of [null, undefined, '', '   ']) assert.equal(validatePublicUrl(value), null);
});

test('public URLs reject unsafe, relative, credential-bearing and malformed inputs', () => {
  for (const value of [
    '//example.org/episode', '/episode', 'episode.mp3', 'javascript:alert(1)',
    'ftp://example.org/audio.mp3', 'file:///etc/passwd', 'https://user:pass@example.org/show',
    'https://example.org/\tshow', 'https://example.org/\u0000show', 'https:\\example.org/show',
    'https://[invalid', 'https:///example.org/path', '\n', '\t', {}, 12,
  ]) assert.throws(() => validatePublicUrl(value, 'Spotify'), /Spotify/u, String(value));
});

test('platform catalog is immutable with the requested stable keys and config fields', () => {
  const keys = ['spotify', 'applePodcasts', 'castbox', 'pocketCasts', 'overcast', 'podcastAddict', 'antennaPod', 'amazonMusic', 'youtubeMusic'];
  assert.deepEqual(PODCAST_PLATFORMS.map(({ key }) => key), keys);
  for (const platform of PODCAST_PLATFORMS) {
    assert.equal(platform.configKey, `${platform.key}Url`);
    assert.ok(platform.label);
    assert.ok(validatePublicUrl(platform.homepage));
    assert.ok(Object.isFrozen(platform));
  }
  assert.ok(Object.isFrozen(PODCAST_PLATFORMS));
});

test('per-episode platform links normalize immutably and omit blank destinations', () => {
  const links = Object.freeze({ spotify: 'https://OPEN.SPOTIFY.COM/episode/abc', castbox: '', applePodcasts: null });
  const episode = Object.freeze({ id: 'first', platformLinks: links });
  assert.deepEqual(validateEpisodePlatforms(episode), {
    id: 'first', platformLinks: { spotify: 'https://open.spotify.com/episode/abc' },
  });
  assert.equal(episode.platformLinks.spotify, 'https://OPEN.SPOTIFY.COM/episode/abc');
  assert.deepEqual(validateEpisodePlatforms({ id: 'planned' }), { id: 'planned', platformLinks: {} });
});

test('per-episode platform validation surfaces typos and unsafe URLs instead of silently discarding them', () => {
  assert.throws(() => validateEpisodePlatforms({ platformLinks: { spotfy: 'https://example.org/' } }), /spotfy/u);
  assert.throws(() => validateEpisodePlatforms({ platformLinks: { spotify: 'javascript:alert(1)' } }), /Spotify/u);
  assert.throws(() => validateEpisodePlatforms({ platformLinks: ['https://example.org/'] }), /platformLinks/u);
  assert.throws(() => validateEpisodePlatforms({ platformLinks: 123 }), /platformLinks/u);
  assert.throws(() => validateEpisodePlatforms(null), /قسمت/u);
});

test('detail normalization turns blank audio into null before published-media presence checks', () => {
  const actual = validateEpisodeDetails({ id: 'planned', audioUrl: '   ' });
  assert.equal(actual.audioUrl, null);
  assert.equal(actual.number, null);
  assert.equal(actual.durationSeconds, null);
  for (const field of ['chapters', 'resources', 'outline', 'transcript', 'tags']) assert.deepEqual(actual[field], []);
  assert.equal(validateEpisodeDetails({ audioUrl: ' https://EXAMPLE.ORG/episode.mp3 ' }).audioUrl, 'https://example.org/episode.mp3');
  assert.throws(() => validateEpisodeDetails({ audioUrl: 'javascript:alert(1)' }));
});

test('episode number and duration accept only positive safe integers or empty optional fields', () => {
  assert.equal(validateEpisodeDetails({ number: 1, durationSeconds: 7200 }).durationSeconds, 7200);
  for (const field of ['number', 'durationSeconds']) {
    for (const value of [null, undefined, '', '   ']) assert.equal(validateEpisodeDetails({ [field]: value })[field], null);
    for (const value of [0, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, '42', '<item/>', true, {}]) {
      assert.throws(() => validateEpisodeDetails({ [field]: value }), new RegExp(field), `${field}: ${String(value)}`);
    }
  }
});

test('chapter times cannot carry HTML attributes, fractions, negative or nonnumeric values', () => {
  for (const time of ['0" onclick="alert(1)', '0', -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null, undefined, {}]) {
    assert.throws(() => validateEpisodeDetails({ chapters: [{ time, title: 'Start' }] }), /chapters/u, String(time));
  }
  assert.equal(validateEpisodeDetails({ chapters: [{ time: 0, title: ' Start ' }] }).chapters[0].title, 'Start');
});

test('chapters must increase strictly and start before the known duration ends', () => {
  assert.deepEqual(validateEpisodeDetails({ durationSeconds: 60, chapters: [
    { time: 0, title: 'Start' }, { time: 30, title: 'Middle' }, { time: 59, title: 'End' },
  ] }).chapters.map(({ time }) => time), [0, 30, 59]);
  for (const times of [[0, 0], [30, 20], [0, 60], [0, 90]]) {
    assert.throws(() => validateEpisodeDetails({ durationSeconds: 60, chapters: times.map((time) => ({ time, title: 'Chapter' })) }), /chapters/u);
  }
  assert.throws(() => validateEpisodeDetails({ chapters: [{ time: 0, title: ' ' }] }), /title/u);
});

test('resource destinations must be real absolute URLs with nonempty text titles', () => {
  assert.deepEqual(validateEpisodeDetails({ resources: [{ title: ' Source ', url: ' https://EXAMPLE.ORG/paper ' }] }).resources, [
    { title: 'Source', url: 'https://example.org/paper' },
  ]);
  for (const resource of [
    { title: '', url: 'https://example.org/' },
    { title: 123, url: 'https://example.org/' },
    { title: 'Source', url: '   ' },
    { title: 'Source', url: '/relative' },
    { title: 'Source', url: 'javascript:alert(1)' },
    null,
  ]) assert.throws(() => validateEpisodeDetails({ resources: [resource] }), /resources/u);
});

test('detail arrays and their entries reject shapes that would crash rendering or search', () => {
  for (const field of ['chapters', 'resources', 'outline', 'transcript', 'tags']) {
    for (const value of ['not an array', {}, 12, true]) assert.throws(() => validateEpisodeDetails({ [field]: value }), new RegExp(field));
  }
  for (const outline of [[null], [[]], ['text'], [{ title: 'Title' }], [{ title: 'Title', text: 123 }]]) {
    assert.throws(() => validateEpisodeDetails({ outline }), /outline/u);
  }
  for (const transcript of [[null], [42], [[]], [{}], [{ text: false }], [' ']]) {
    assert.throws(() => validateEpisodeDetails({ transcript }), /transcript/u);
  }
  assert.throws(() => validateEpisodeDetails({ tags: [null] }), /tags/u);
});

test('normalized detail entries preserve metadata without mutating inputs', () => {
  const episode = Object.freeze({
    id: 'first', custom: { keep: true }, number: 2, durationSeconds: 3600,
    audioUrl: 'https://example.org/audio.mp3',
    chapters: Object.freeze([Object.freeze({ time: 0, title: ' Opening ', customChapter: 'keep' })]),
    resources: Object.freeze([Object.freeze({ title: ' Notes ', url: 'https://EXAMPLE.ORG/', author: 'Guest' })]),
    outline: Object.freeze([Object.freeze({ title: ' Part ', text: ' Description ', extra: true })]),
    transcript: Object.freeze([' Hello ', Object.freeze({ text: ' Welcome ', speaker: 'Hades', time: 2 })]),
    tags: Object.freeze([' AI ']),
  });
  const result = validateEpisodeDetails(episode);
  assert.notEqual(result, episode);
  assert.notEqual(result.chapters[0], episode.chapters[0]);
  assert.equal(result.chapters[0].customChapter, 'keep');
  assert.equal(result.resources[0].author, 'Guest');
  assert.equal(result.outline[0].extra, true);
  assert.deepEqual(result.transcript, ['Hello', { text: 'Welcome', speaker: 'Hades', time: 2 }]);
  assert.deepEqual(result.tags, ['AI']);
  assert.equal(result.custom, episode.custom);
  assert.equal(episode.chapters[0].title, ' Opening ');
  assert.equal(episode.resources[0].url, 'https://EXAMPLE.ORG/');
});
