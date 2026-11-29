/**
 * Shared content validation for the browser editor and the static generator.
 * This module has no DOM, network, storage or Node-specific dependencies.
 */

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/u;
const MAIN_YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const SHORT_YOUTUBE_HOSTS = new Set(['youtu.be', 'www.youtu.be']);
const EMBED_YOUTUBE_HOSTS = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com']);

export const PODCAST_PLATFORMS = Object.freeze([
  { key: 'spotify', label: 'Spotify', configKey: 'spotifyUrl', homepage: 'https://open.spotify.com/' },
  { key: 'applePodcasts', label: 'Apple Podcasts', configKey: 'applePodcastsUrl', homepage: 'https://podcasts.apple.com/' },
  { key: 'castbox', label: 'Castbox', configKey: 'castboxUrl', homepage: 'https://castbox.fm/' },
  { key: 'pocketCasts', label: 'Pocket Casts', configKey: 'pocketCastsUrl', homepage: 'https://pocketcasts.com/' },
  { key: 'overcast', label: 'Overcast', configKey: 'overcastUrl', homepage: 'https://overcast.fm/' },
  { key: 'podcastAddict', label: 'Podcast Addict', configKey: 'podcastAddictUrl', homepage: 'https://podcastaddict.com/' },
  { key: 'antennaPod', label: 'AntennaPod', configKey: 'antennaPodUrl', homepage: 'https://antennapod.org/' },
  { key: 'amazonMusic', label: 'Amazon Music', configKey: 'amazonMusicUrl', homepage: 'https://music.amazon.com/podcasts' },
  { key: 'youtubeMusic', label: 'YouTube Music', configKey: 'youtubeMusicUrl', homepage: 'https://music.youtube.com/' },
].map((platform) => Object.freeze(platform)));

const PLATFORM_BY_KEY = new Map(PODCAST_PLATFORMS.map((platform) => [platform.key, platform]));

function isBlank(value) {
  return value === null || value === undefined || (typeof value === 'string' && !value.trim());
}

function requireEpisode(episode) {
  if (!episode || typeof episode !== 'object' || Array.isArray(episode)) {
    throw new Error('اطلاعات قسمت باید یک شیء معتبر باشد.');
  }
}

/**
 * Return an absolute HTTP(S) URL or null for a blank field.
 * Relative/protocol-relative URLs, credentials and control characters are not
 * valid public destinations. Keep endpoint-specific query strings unchanged.
 */
export function validatePublicUrl(value, label = 'نشانی') {
  if (typeof value === 'string' && (/[\u0000-\u001f\u007f]/u.test(value) || value.includes('\\'))) {
    throw new Error(`${label} شامل نویسهٔ غیرمجاز است.`);
  }
  if (isBlank(value)) return null;
  if (typeof value !== 'string') throw new Error(`${label} باید به شکل یک نشانی کامل وارد شود.`);
  const input = value.trim();
  if (!/^https?:\/\/[^/?#\s]/iu.test(input)) {
    throw new Error(`${label} باید یک نشانی کامل با https:// یا http:// باشد.`);
  }
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error(`${label} معتبر نیست.`);
  }
  if (!['https:', 'http:'].includes(url.protocol) || !url.hostname) {
    throw new Error(`${label} باید یک نشانی عمومی با پروتکل HTTP یا HTTPS باشد.`);
  }
  if (url.username || url.password) {
    throw new Error(`${label} نباید شامل نام کاربری یا رمز عبور باشد.`);
  }
  return url.href;
}

function canonicalYouTubeUrl(id) {
  return `https://www.youtube.com/watch?v=${id}`;
}

/**
 * Accept full watch, share, Shorts, live and embed URLs. Normalize every format
 * to a watch URL, intentionally dropping tracking, playlists and timestamps.
 * A bare legacy video id belongs in normalizeEpisodeVideo({ youtubeId }), not
 * this URL-only entry point.
 */
export function parseYouTubeUrl(value) {
  const normalized = validatePublicUrl(value, 'نشانی ویدیوی یوتیوب');
  if (!normalized) return null;
  const url = new URL(normalized);
  if (url.port) throw new Error('نشانی یوتیوب نباید پورت سفارشی داشته باشد.');

  const host = url.hostname.toLowerCase();
  let id = null;
  if (SHORT_YOUTUBE_HOSTS.has(host)) {
    id = url.pathname.match(/^\/([A-Za-z0-9_-]{11})\/?$/u)?.[1] ?? null;
  } else if (MAIN_YOUTUBE_HOSTS.has(host)) {
    if (/^\/watch\/?$/u.test(url.pathname)) {
      const ids = url.searchParams.getAll('v');
      if (ids.length !== 1) throw new Error('نشانی یوتیوب باید دقیقاً یک شناسهٔ ویدیو داشته باشد.');
      id = ids[0];
    } else {
      id = url.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})\/?$/u)?.[1] ?? null;
    }
  } else if (EMBED_YOUTUBE_HOSTS.has(host)) {
    id = url.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})\/?$/u)?.[1] ?? null;
  } else {
    throw new Error('نشانی ویدیو باید متعلق به youtube.com، youtu.be یا youtube-nocookie.com باشد.');
  }

  if (!id || !YOUTUBE_ID.test(id)) {
    throw new Error('نشانی یوتیوب باید به یک ویدیو با شناسهٔ ۱۱ نویسه‌ای اشاره کند؛ لینک کانال یا فهرست پخش کافی نیست.');
  }
  return { id, url: canonicalYouTubeUrl(id) };
}

/**
 * Immutable migration/normalization: both URL and legacy id remain available
 * to callers. Never silently choose one when an editor supplies a mismatch.
 */
export function normalizeEpisodeVideo(episode) {
  requireEpisode(episode);
  const parsed = parseYouTubeUrl(episode.youtubeUrl);
  let legacyId = null;
  if (!isBlank(episode.youtubeId)) {
    if (typeof episode.youtubeId !== 'string' || /[\u0000-\u001f\u007f]/u.test(episode.youtubeId) || !YOUTUBE_ID.test(episode.youtubeId.trim())) {
      throw new Error('youtubeId باید شناسهٔ معتبر ۱۱ نویسه‌ای ویدیو باشد. نشانی کامل را در youtubeUrl وارد کنید.');
    }
    legacyId = episode.youtubeId.trim();
  }
  if (parsed && legacyId && parsed.id !== legacyId) {
    throw new Error('شناسهٔ youtubeId با ویدیوی youtubeUrl یکسان نیست. هر دو را به یک ویدیو تنظیم کنید.');
  }
  const id = parsed?.id ?? legacyId;
  return {
    ...episode,
    youtubeId: id,
    youtubeUrl: id ? canonicalYouTubeUrl(id) : null,
  };
}

/** Validate optional per-episode app links, without changing the input. */
export function validateEpisodePlatforms(episode) {
  requireEpisode(episode);
  const input = episode.platformLinks;
  if (input !== null && input !== undefined && (typeof input !== 'object' || Array.isArray(input))) {
    throw new Error('platformLinks باید نگاشت نام پلتفرم به نشانی قسمت باشد.');
  }
  const platformLinks = {};
  for (const [key, value] of Object.entries(input ?? {})) {
    const platform = PLATFORM_BY_KEY.get(key);
    if (!platform) throw new Error(`پلتفرم «${key}» شناخته‌شده نیست.`);
    const normalized = validatePublicUrl(value, `نشانی ${platform.label}`);
    if (normalized) platformLinks[key] = normalized;
  }
  return { ...episode, platformLinks };
}

function optionalPositiveInteger(value, field) {
  if (isBlank(value)) return null;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${field} باید عدد صحیح مثبت و معتبر باشد.`);
  }
  return value;
}

function detailArray(value, field) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`${field} باید آرایه باشد.`);
  return value;
}

function detailObject(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${field} باید یک شیء معتبر باشد.`);
  }
  return value;
}

function detailText(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} باید متن غیرخالی باشد.`);
  return value.trim();
}

/**
 * Normalize the detail fields used by HTML, audio and RSS rendering. Numeric
 * fields stay actual safe integers, so a JSON import cannot inject attributes
 * or XML through a chapter time, episode number or duration. Existing metadata
 * on episodes and nested entries is preserved for lossless editor round trips.
 */
export function validateEpisodeDetails(episode) {
  requireEpisode(episode);
  const audioUrl = validatePublicUrl(episode.audioUrl, 'نشانی فایل صوتی');
  const number = optionalPositiveInteger(episode.number, 'number');
  const durationSeconds = optionalPositiveInteger(episode.durationSeconds, 'durationSeconds');

  let previousTime = -1;
  const chapters = detailArray(episode.chapters, 'chapters').map((entry, index) => {
    const chapter = detailObject(entry, `chapters[${index}]`);
    const { time } = chapter;
    if (!Number.isSafeInteger(time) || time < 0) {
      throw new Error(`chapters[${index}].time باید عدد صحیح نامنفی و معتبر باشد.`);
    }
    if (time <= previousTime) throw new Error('زمان فصل‌ها در chapters باید به‌ترتیب و بدون تکرار افزایش پیدا کند.');
    if (durationSeconds !== null && time >= durationSeconds) {
      throw new Error(`chapters[${index}].time باید پیش از پایان مدت برنامه باشد.`);
    }
    previousTime = time;
    return { ...chapter, time, title: detailText(chapter.title, `chapters[${index}].title`) };
  });

  const resources = detailArray(episode.resources, 'resources').map((entry, index) => {
    const resource = detailObject(entry, `resources[${index}]`);
    const title = detailText(resource.title, `resources[${index}].title`);
    const url = validatePublicUrl(resource.url, `resources[${index}].url`);
    if (!url) throw new Error(`resources[${index}].url نباید خالی باشد.`);
    return { ...resource, title, url };
  });

  const outline = detailArray(episode.outline, 'outline').map((entry, index) => {
    const section = detailObject(entry, `outline[${index}]`);
    return {
      ...section,
      title: detailText(section.title, `outline[${index}].title`),
      text: detailText(section.text, `outline[${index}].text`),
    };
  });

  const transcript = detailArray(episode.transcript, 'transcript').map((entry, index) => {
    if (typeof entry === 'string') return detailText(entry, `transcript[${index}]`);
    const paragraph = detailObject(entry, `transcript[${index}]`);
    return { ...paragraph, text: detailText(paragraph.text, `transcript[${index}].text`) };
  });

  // Tags also feed .map/spread calls in the renderer and archive search.
  const tags = detailArray(episode.tags, 'tags').map((tag, index) => detailText(tag, `tags[${index}]`));
  return { ...episode, audioUrl, number, durationSeconds, chapters, resources, outline, transcript, tags };
}
