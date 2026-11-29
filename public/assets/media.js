/**
 * The audio player loads media only after a visitor requests a real, published
 * episode. No media, cookies, analytics or storage reads happen at import time.
 */

const PROGRESS_PREFIX = 'nemche:audio:progress:v1:';
const SPEED_KEY = 'nemche:audio:speed:v1';
const PLAYBACK_SPEEDS = [1, 1.25, 1.5, 2];

export function formatTime(value) {
  const numeric = Number(value);
  const seconds = Number.isFinite(numeric) ? Math.max(0, Math.floor(numeric)) : 0;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = String(seconds % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${remainder}` : `${minutes}:${remainder}`;
}

/** Return a normalized HTTP(S) URL, or null for unsafe/unusable input. */
export function safeMediaUrl(value, baseUrl = globalThis.location?.href ?? 'https://podcast.invalid/') {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f]/u.test(value)) return null;
  try {
    const url = new URL(value.trim(), baseUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Return independent copies in editorial order; one playable entry per id. */
export function getPlayableEpisodes(episodes, baseUrl) {
  if (!Array.isArray(episodes)) return [];
  const seen = new Set();
  return episodes.flatMap((episode) => {
    if (!episode || episode.status !== 'published' || typeof episode.id !== 'string' || !episode.id.trim() || seen.has(episode.id)) return [];
    const audioUrl = safeMediaUrl(episode.audioUrl, baseUrl);
    if (!audioUrl) return [];
    seen.add(episode.id);
    return [{ ...episode, audioUrl }];
  });
}

/** Finished episodes restart; stale/out-of-range progress cannot seek past EOF. */
export function getResumePosition(savedSeconds, duration) {
  const saved = Number(savedSeconds);
  if (!Number.isFinite(saved) || saved < 0) return 0;
  if (Number.isFinite(duration) && duration > 0 && saved >= Math.max(0, duration - 5)) return 0;
  return saved;
}

const icons = {
  play: '<path d="m8 5 11 7-11 7z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="4"/>',
  back: '<path d="M5 9V4m0 5h5M5 9a8 8 0 1 1-1 7"/>',
  forward: '<path d="M19 9V4m0 5h-5m5 0a8 8 0 1 0 1 7"/>',
  next: '<path d="m5 5 10 7-10 7z" fill="currentColor" stroke="none"/><path d="M19 5v14"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
};

function makeIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  // Icon markup is a fixed module constant; episode/user text never enters HTML.
  svg.innerHTML = icons[name];
  return svg;
}

function element(name, className, text) {
  const node = document.createElement(name);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, iconName, className = '') {
  const node = element('button', `audio-player__button ${className}`.trim());
  node.type = 'button';
  node.setAttribute('aria-label', label);
  node.title = label;
  node.append(makeIcon(iconName));
  return node;
}

function storageGet(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

function storageSet(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* Private mode/quota must not break listening. */ }
}

/**
 * DOM contract: delegation on [data-play-audio="episode-id"].
 * The returned API also supports chapter links through seekTo(seconds).
 * Call destroy() before initializing a replacement player in an SPA.
 */
export function initAudioPlayer(episodes) {
  const playlist = getPlayableEpisodes(episodes, window.location.href);
  const byId = new Map(playlist.map((episode) => [episode.id, episode]));
  let audio = null;
  let currentEpisode = null;
  let currentIndex = -1;
  let destroyed = false;
  let requestVersion = 0;
  let pendingResume = 0;
  let lastRememberedAt = 0;
  let scrubbing = false;
  let errorNotifiedFor = -1;
  let focusReturn = null;
  const cleanup = [];

  const region = element('section', 'audio-player');
  region.dataset.podcastAudioPlayer = '';
  region.dataset.state = 'idle';
  region.dir = 'rtl';
  region.hidden = true;
  region.setAttribute('aria-label', 'پخش‌کنندهٔ پادکست');
  region.setAttribute('aria-busy', 'false');

  const cover = element('img', 'audio-player__cover');
  cover.alt = '';
  cover.width = 52;
  cover.height = 52;
  cover.hidden = true;
  const info = element('div', 'audio-player__info');
  const eyebrow = element('span', 'audio-player__eyebrow', 'در حال شنیدن');
  const title = element('strong', 'audio-player__title');
  info.append(eyebrow, title);

  const controls = element('div', 'audio-player__controls');
  controls.dir = 'ltr';
  const backward = button('۱۵ ثانیه به عقب', 'back', 'audio-player__skip');
  const toggle = button('پخش', 'play', 'audio-player__play');
  const forward = button('۱۵ ثانیه به جلو', 'forward', 'audio-player__skip');
  const next = button('قسمت بعدی', 'next', 'audio-player__next');
  for (const skipButton of [backward, forward]) {
    const label = element('span', 'audio-player__skip-label', '۱۵');
    label.setAttribute('aria-hidden', 'true');
    skipButton.append(label);
  }
  controls.append(backward, toggle, forward, next);

  const timeline = element('div', 'audio-player__timeline');
  timeline.dir = 'ltr';
  const elapsed = element('span', 'audio-player__time', '0:00');
  const total = element('span', 'audio-player__time', '0:00');
  const seek = element('input', 'audio-player__seek');
  seek.type = 'range';
  seek.min = '0';
  seek.max = '100';
  seek.step = '0.1';
  seek.value = '0';
  seek.disabled = true;
  seek.setAttribute('aria-label', 'موقعیت پخش');
  timeline.append(elapsed, seek, total);

  const speed = element('select', 'audio-player__speed');
  speed.dir = 'ltr';
  speed.setAttribute('aria-label', 'سرعت پخش');
  for (const value of PLAYBACK_SPEEDS) {
    const option = element('option', '', `${value}×`);
    option.value = String(value);
    speed.append(option);
  }
  const close = button('بستن پخش‌کننده', 'close', 'audio-player__close');
  const status = element('span', 'audio-player__status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.hidden = true;
  region.append(cover, info, controls, timeline, speed, close, status);
  document.body.append(region);

  function listen(target, eventName, handler, options) {
    target.addEventListener(eventName, handler, options);
    cleanup.push(() => target.removeEventListener(eventName, handler, options));
  }

  function toast(message) {
    window.dispatchEvent(new CustomEvent('podcast:toast', { detail: { message } }));
  }

  function state(name, message = '') {
    region.dataset.state = name;
    region.setAttribute('aria-busy', name === 'loading' ? 'true' : 'false');
    status.textContent = message;
    status.hidden = !message;
  }

  function duration() {
    return audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
  }

  function remember(force = false) {
    if (!audio || !currentEpisode || !Number.isFinite(audio.currentTime)) return;
    const now = Date.now();
    if (!force && now - lastRememberedAt < 5000) return;
    lastRememberedAt = now;
    storageSet(`${PROGRESS_PREFIX}${currentEpisode.id}`, JSON.stringify({
      seconds: audio.ended ? 0 : audio.currentTime,
      duration: duration(),
      updatedAt: now,
    }));
  }

  function readProgress(id) {
    try {
      const saved = JSON.parse(storageGet(`${PROGRESS_PREFIX}${id}`) || 'null');
      return getResumePosition(saved?.seconds, saved?.duration);
    } catch {
      return 0;
    }
  }

  function updateTimeline() {
    const length = duration();
    const position = audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    seek.max = String(length || 100);
    if (!scrubbing) {
      seek.value = String(position);
      elapsed.textContent = formatTime(position);
      seek.setAttribute('aria-valuetext', `${formatTime(position)} از ${formatTime(length)}`);
    }
    seek.disabled = !length;
    total.textContent = formatTime(length);
    seek.style.setProperty('--progress', `${length ? Math.min(100, position / length * 100) : 0}%`);
    if (length && 'mediaSession' in navigator && typeof navigator.mediaSession.setPositionState === 'function') {
      try {
        navigator.mediaSession.setPositionState({
          duration: length,
          playbackRate: audio.playbackRate,
          position: Math.min(length, Math.max(0, position)),
        });
      } catch { /* Some browsers expose only part of Media Session. */ }
    }
  }

  function updateToggle() {
    const isPlaying = Boolean(audio && !audio.paused && !audio.ended && !audio.error);
    const label = isPlaying ? 'مکث' : 'پخش';
    toggle.replaceChildren(makeIcon(isPlaying ? 'pause' : 'play'));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    eyebrow.textContent = isPlaying ? 'در حال شنیدن' : 'نسخهٔ صوتی';
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused'; } catch { /* Optional API. */ }
    }
  }

  function reportError(message) {
    state('error', message);
    updateToggle();
    if (errorNotifiedFor !== requestVersion) {
      errorNotifiedFor = requestVersion;
      toast(message);
    }
  }

  function installMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const handlers = {
      play: () => requestPlay(),
      pause: () => audio?.pause(),
      seekbackward: (details) => seekTo((audio?.currentTime || 0) - (details.seekOffset || 15)),
      seekforward: (details) => seekTo((audio?.currentTime || 0) + (details.seekOffset || 15)),
      seekto: (details) => seekTo(details.seekTime),
      nexttrack: () => playNext(),
      previoustrack: () => {
        if (currentIndex > 0) playEpisode(playlist[currentIndex - 1].id);
        else seekTo(0);
      },
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
        cleanup.push(() => { try { navigator.mediaSession.setActionHandler(action, null); } catch { /* Optional API. */ } });
      } catch { /* Unsupported action. */ }
    }
  }

  function ensureAudio() {
    if (audio) return;
    audio = document.createElement('audio');
    audio.preload = 'metadata';
    audio.hidden = true;
    region.append(audio);
    const rememberedSpeed = Number(storageGet(SPEED_KEY));
    if (PLAYBACK_SPEEDS.includes(rememberedSpeed)) speed.value = String(rememberedSpeed);
    audio.playbackRate = Number(speed.value);

    listen(audio, 'loadedmetadata', () => {
      if (pendingResume) {
        const position = getResumePosition(pendingResume, duration());
        pendingResume = 0;
        if (position) {
          try { audio.currentTime = position; } catch { /* Some streams do not permit seeking. */ }
        }
      }
      updateTimeline();
    });
    listen(audio, 'durationchange', updateTimeline);
    listen(audio, 'timeupdate', () => { updateTimeline(); remember(); });
    listen(audio, 'playing', () => { state('playing'); updateToggle(); });
    listen(audio, 'play', updateToggle);
    listen(audio, 'pause', () => {
      if (region.dataset.state !== 'error') state('paused');
      updateToggle();
      remember(true);
    });
    listen(audio, 'waiting', () => { if (!audio.paused) state('loading', 'در حال دریافت صدا…'); });
    listen(audio, 'canplay', () => {
      if (region.dataset.state === 'loading') state(audio.paused ? 'paused' : 'playing');
    });
    listen(audio, 'ratechange', updateTimeline);
    listen(audio, 'error', () => {
      const messages = {
        1: 'دریافت صدا متوقف شد. دوباره پخش را بزنید.',
        2: 'صدا دریافت نشد. اتصال اینترنت را بررسی کنید و دوباره پخش را بزنید.',
        3: 'این فایل صوتی قابل پخش نیست. دوباره تلاش کنید یا صفحهٔ قسمت را ببینید.',
        4: 'فایل صوتی در دسترس نیست یا مرورگر از آن پشتیبانی نمی‌کند.',
      };
      reportError(messages[audio.error?.code] || 'پخش صدا ممکن نشد. دوباره تلاش کنید.');
    });
    listen(audio, 'ended', () => {
      remember(true);
      updateToggle();
      if (currentIndex < playlist.length - 1) playNext();
      else state('ended', 'به پایان این قسمت رسیدید.');
    });
    installMediaSession();
  }

  async function requestPlay() {
    if (!audio || !currentEpisode || destroyed) return false;
    const version = requestVersion;
    errorNotifiedFor = -1;
    if (audio.error) {
      pendingResume = audio.currentTime || readProgress(currentEpisode.id);
      audio.load();
    }
    state('loading', 'در حال آماده‌سازی صدا…');
    try {
      await audio.play();
      if (version !== requestVersion || destroyed) return false;
      updateToggle();
      if (!audio.paused) state('playing');
      return !audio.paused;
    } catch (error) {
      if (version !== requestVersion || destroyed || error?.name === 'AbortError') return false;
      const message = error?.name === 'NotAllowedError'
        ? 'برای شروع صدا، دکمهٔ پخش را بزنید.'
        : 'پخش صدا ممکن نشد. اتصال اینترنت یا دسترسی به فایل را بررسی کنید.';
      reportError(message);
      return false;
    }
  }

  function setMetadata(episode) {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    const artwork = safeMediaUrl(episode.cover, window.location.href);
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: episode.title || 'نیمچه مصنوعی',
        artist: 'هادس',
        album: 'نیمچه مصنوعی',
        ...(artwork ? { artwork: [{ src: artwork }] } : {}),
      });
    } catch { /* Metadata does not gate playback. */ }
  }

  async function playEpisode(id) {
    if (destroyed) return false;
    const episode = byId.get(String(id));
    if (!episode) {
      toast('نسخهٔ صوتی این قسمت هنوز منتشر نشده است.');
      return false;
    }
    ensureAudio();
    region.hidden = false;
    document.documentElement.classList.add('has-audio-player');
    if (currentEpisode?.id === episode.id) return requestPlay();
    remember(true);
    audio.pause();
    requestVersion += 1;
    currentEpisode = episode;
    currentIndex = playlist.findIndex((item) => item.id === episode.id);
    pendingResume = readProgress(episode.id);
    lastRememberedAt = 0;
    scrubbing = false;
    title.textContent = episode.title || 'نیمچه مصنوعی';
    const coverUrl = safeMediaUrl(episode.cover, window.location.href);
    cover.hidden = !coverUrl;
    if (coverUrl) cover.src = coverUrl;
    else cover.removeAttribute('src');
    next.disabled = currentIndex >= playlist.length - 1;
    next.hidden = playlist.length < 2;
    seek.value = '0';
    seek.disabled = true;
    elapsed.textContent = '0:00';
    total.textContent = '0:00';
    audio.src = episode.audioUrl;
    audio.playbackRate = Number(speed.value);
    audio.load();
    setMetadata(episode);
    return requestPlay();
  }

  function seekTo(value) {
    const target = Number(value);
    const length = duration();
    if (!audio || !length || !Number.isFinite(target)) return false;
    try {
      audio.currentTime = Math.min(length, Math.max(0, target));
      updateTimeline();
      remember(true);
      return true;
    } catch {
      toast('جابه‌جایی در این فایل صوتی هنوز ممکن نیست.');
      return false;
    }
  }

  function playNext() {
    if (currentIndex < 0 || currentIndex >= playlist.length - 1) return false;
    return playEpisode(playlist[currentIndex + 1].id);
  }

  function dismiss() {
    if (destroyed) return;
    requestVersion += 1;
    audio?.pause();
    remember(true);
    region.hidden = true;
    state('idle');
    document.documentElement.classList.remove('has-audio-player');
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = 'none'; } catch { /* Optional API. */ }
    }
    if (focusReturn?.isConnected) focusReturn.focus({ preventScroll: true });
  }

  listen(document, 'click', (event) => {
    const trigger = event.target instanceof Element ? event.target.closest('[data-play-audio]') : null;
    if (!trigger || event.defaultPrevented) return;
    event.preventDefault();
    focusReturn = trigger;
    playEpisode(trigger.dataset.playAudio);
  });
  listen(toggle, 'click', () => {
    if (audio && !audio.paused) audio.pause();
    else requestPlay();
  });
  listen(backward, 'click', () => seekTo((audio?.currentTime || 0) - 15));
  listen(forward, 'click', () => seekTo((audio?.currentTime || 0) + 15));
  listen(next, 'click', playNext);
  listen(close, 'click', dismiss);
  listen(cover, 'error', () => { cover.hidden = true; });
  listen(seek, 'pointerdown', () => { scrubbing = true; });
  listen(seek, 'input', () => {
    scrubbing = true;
    elapsed.textContent = formatTime(seek.value);
    seek.setAttribute('aria-valuetext', `${formatTime(seek.value)} از ${formatTime(duration())}`);
  });
  listen(seek, 'change', () => { scrubbing = false; seekTo(seek.value); });
  listen(seek, 'pointercancel', () => { scrubbing = false; updateTimeline(); });
  listen(seek, 'blur', () => { scrubbing = false; updateTimeline(); });
  listen(speed, 'change', () => {
    const value = Number(speed.value);
    if (!PLAYBACK_SPEEDS.includes(value)) return;
    if (audio) audio.playbackRate = value;
    storageSet(SPEED_KEY, String(value));
  });
  listen(window, 'pagehide', () => remember(true));
  listen(document, 'visibilitychange', () => { if (document.hidden) remember(true); });

  return {
    playEpisode,
    seekTo,
    pause: () => audio?.pause(),
    close: dismiss,
    getState: () => ({
      episodeId: currentEpisode?.id ?? null,
      paused: audio?.paused ?? true,
      currentTime: audio?.currentTime || 0,
      duration: duration(),
      visible: !region.hidden,
    }),
    destroy() {
      if (destroyed) return;
      remember(true);
      destroyed = true;
      requestVersion += 1;
      for (const remove of cleanup.reverse()) remove();
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.metadata = null;
          navigator.mediaSession.playbackState = 'none';
        } catch { /* Optional API. */ }
      }
      region.remove();
      document.documentElement.classList.remove('has-audio-player');
    },
  };
}
