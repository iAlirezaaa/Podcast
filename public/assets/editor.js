import {
  PODCAST_PLATFORMS,
  parseYouTubeUrl,
  normalizeEpisodeVideo,
  validatePublicUrl,
  validateEpisodePlatforms,
  validateEpisodeDetails,
} from './content-model.js';

const STORAGE_KEY = 'nemche:editor:v1';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const AUDIO_TYPES = new Set(['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/wav']);
const DETAIL_FIELDS = ['outline', 'chapters', 'transcript', 'resources'];
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = (value) => JSON.parse(JSON.stringify(value));
const text = (value) => String(value ?? '');
const fa = (value) => Number(value).toLocaleString('fa-IR');
const asciiDigits = (value) => text(value).replace(/[۰-۹]/gu, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).replace(/[٠-٩]/gu, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));

function optionalInteger(value, label) {
  const raw = asciiDigits(value).trim();
  if (!raw) return null;
  if (!/^\d+$/u.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) <= 0) {
    throw new Error(`${label} باید یک عدد صحیح بزرگ‌تر از صفر باشد.`);
  }
  return Number(raw);
}

export function parseEditorDuration(value) {
  const raw = asciiDigits(value).trim();
  if (!raw) return null;
  const parts = raw.split(':');
  if (parts.length > 3 || parts.some((part) => !/^\d+$/u.test(part))) {
    throw new Error('مدت برنامه را به شکل دقیقه:ثانیه یا ساعت:دقیقه:ثانیه وارد کن.');
  }
  const numbers = parts.map(Number);
  if (numbers.slice(1).some((part) => part >= 60)) throw new Error('بخش ثانیه و دقیقه پس از دونقطه باید کمتر از ۶۰ باشد.');
  const seconds = numbers.reduce((sum, number) => sum * 60 + number, 0);
  if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new Error('مدت برنامه باید بیشتر از صفر باشد.');
  return seconds;
}

function formatDuration(value) {
  if (!Number.isSafeInteger(value) || value <= 0) return '';
  if (value >= 3600) return `${Math.floor(value / 3600)}:${String(Math.floor(value / 60) % 60).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

function tehranDay(value) {
  if (typeof value !== 'string' || !value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/u.test(value)) return value;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function applySiteDraft(original, values = {}) {
  const next = clone(original);
  for (const key of ['youtubeUrl', ...PODCAST_PLATFORMS.map((platform) => platform.configKey)]) {
    if (Object.hasOwn(values, key)) next[key] = values[key].trim() || null;
  }
  return next;
}

/** Apply only visible fields; every other property remains byte-for-value intact. */
export function applyEpisodeDraft(original, values = {}) {
  if (!Object.keys(values).length) return clone(original);
  const next = clone(original);
  for (const key of ['title', 'subtitle', 'summary', 'slug', 'category', 'status', 'cover', 'coverAlt']) {
    if (Object.hasOwn(values, key)) next[key] = values[key].trim();
  }
  if (Object.hasOwn(values, 'number')) next.number = optionalInteger(values.number, 'شمارهٔ قسمت');
  if (Object.hasOwn(values, 'duration')) next.durationSeconds = parseEditorDuration(values.duration);
  if (Object.hasOwn(values, 'publishedAt')) {
    const date = values.publishedAt.trim();
    next.publishedAt = date ? (tehranDay(original.publishedAt) === date ? original.publishedAt : `${date}T00:00:00+03:30`) : null;
  }
  if (Object.hasOwn(values, 'youtubeUrl')) {
    const video = parseYouTubeUrl(values.youtubeUrl);
    next.youtubeUrl = video?.url ?? null;
    next.youtubeId = video?.id ?? null;
  }
  if (Object.hasOwn(values, 'audioUrl')) next.audioUrl = values.audioUrl.trim() || null;
  if (Object.hasOwn(values, 'audioBytes')) next.audioBytes = optionalInteger(values.audioBytes, 'حجم فایل صوتی');
  if (Object.hasOwn(values, 'audioMimeType')) next.audioMimeType = values.audioMimeType || 'audio/mpeg';
  if (Object.hasOwn(values, 'tags')) next.tags = values.tags.split(/[,،\n]/u).map((tag) => tag.trim()).filter(Boolean);
  const links = { ...(original.platformLinks || {}) };
  for (const platform of PODCAST_PLATFORMS) {
    const field = `platform:${platform.key}`;
    if (Object.hasOwn(values, field)) {
      const value = values[field].trim();
      if (value) links[platform.key] = value;
      else delete links[platform.key];
    }
  }
  next.platformLinks = links;
  if (Object.hasOwn(values, 'detailsJson')) {
    let details;
    try { details = JSON.parse(values.detailsJson || '{}'); }
    catch { throw new Error('متن اطلاعات تکمیلی JSON معتبر نیست. ویرگول‌ها، گیومه‌ها و بسته‌شدن براکت‌ها را بررسی کن.'); }
    if (!isRecord(details) || Object.keys(details).some((key) => !DETAIL_FIELDS.includes(key))) {
      throw new Error('اطلاعات تکمیلی فقط می‌تواند شامل outline، chapters، transcript و resources باشد.');
    }
    for (const key of DETAIL_FIELDS) {
      if (Object.hasOwn(details, key)) {
        if (!Array.isArray(details[key])) throw new Error(`بخش ${key} باید یک آرایه باشد.`);
        next[key] = clone(details[key]);
      }
    }
  }
  return next;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.+)?$/u.test(value)) return false;
  const day = value.slice(0, 10);
  const timestamp = Date.parse(value);
  const dayTimestamp = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(timestamp) && Number.isFinite(dayTimestamp) && new Date(dayTimestamp).toISOString().slice(0, 10) === day;
}

function validateChannel(value) {
  const normalized = validatePublicUrl(value, 'لینک کانال یوتیوب');
  if (!normalized) return null;
  const url = new URL(normalized);
  if (!['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname) || url.port || !/^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)(?:\/|$)/u.test(url.pathname)) {
    throw new Error('لینک کانال یوتیوب باید صفحهٔ کانال باشد؛ مثلاً https://www.youtube.com/@your-channel. لینک ویدیو را در بخش قسمت‌ها وارد کن.');
  }
  return normalized;
}

/** Pure validation shared by export/import; no fetch, storage or DOM side effects. */
export function validateEditorData(siteInput, episodesInput, { availableCovers = [] } = {}) {
  if (!isRecord(siteInput) || !Array.isArray(episodesInput)) throw new Error('فایل تنظیمات باید یک شیء و فایل قسمت‌ها باید یک آرایهٔ JSON باشد.');
  const site = clone(siteInput);
  if (typeof site.name !== 'string' || !site.name.trim()) throw new Error('نام برنامه در فایل تنظیمات خالی است.');
  for (const key of ['canonicalUrl', 'mainSiteUrl', 'blogUrl', 'instagramUrl', 'repositoryUrl']) {
    site[key] = validatePublicUrl(site[key], `تنظیمات برنامه: ${key}`);
    if (!site[key]) throw new Error(`فیلد ${key} در فایل کامل تنظیمات لازم است.`);
  }
  site.youtubeUrl = validateChannel(site.youtubeUrl);
  for (const platform of PODCAST_PLATFORMS) site[platform.configKey] = validatePublicUrl(site[platform.configKey], `صفحهٔ برنامه در ${platform.label}`);
  if (!Array.isArray(site.categories) || !site.categories.length) throw new Error('تنظیمات برنامه باید حداقل یک دسته‌بندی داشته باشد.');
  const categories = new Set();
  for (const item of site.categories) {
    if (!isRecord(item) || typeof item.id !== 'string' || !SLUG.test(item.id) || typeof item.label !== 'string' || !item.label.trim() || categories.has(item.id)) throw new Error('شناسه یا نام دسته‌بندی‌ها معتبر نیست یا تکرار شده است.');
    categories.add(item.id);
  }
  const covers = new Set(availableCovers);
  const ids = new Set();
  const slugs = new Set();
  const episodes = episodesInput.map((input, index) => {
    try {
      if (!isRecord(input)) throw new Error('اطلاعات قسمت باید یک شیء باشد.');
      let episode = normalizeEpisodeVideo(clone(input));
      episode = validateEpisodePlatforms(episode);
      episode = validateEpisodeDetails(episode);
      if (typeof episode.id !== 'string' || !SLUG.test(episode.id) || ids.has(episode.id)) throw new Error('شناسهٔ قسمت نامعتبر یا تکراری است.');
      if (typeof episode.slug !== 'string' || !SLUG.test(episode.slug) || slugs.has(episode.slug)) throw new Error('نشانی کوتاه صفحه باید یکتا و شامل حروف کوچک انگلیسی، عدد و خط تیره باشد.');
      ids.add(episode.id);
      slugs.add(episode.slug);
      for (const key of ['title', 'summary']) if (typeof episode[key] !== 'string' || !episode[key].trim()) throw new Error(key === 'title' ? 'عنوان قسمت را بنویس.' : 'معرفی کوتاه قسمت را بنویس.');
      if (!['planned', 'published'].includes(episode.status)) throw new Error('وضعیت قسمت را انتخاب کن.');
      if (!categories.has(episode.category)) throw new Error('دسته‌بندی این قسمت در تنظیمات برنامه وجود ندارد.');
      if (typeof episode.cover !== 'string' || !/^[\w.-]+\.(png|webp|jpg|jpeg)$/u.test(episode.cover) || (covers.size && !covers.has(episode.cover))) throw new Error('کاور را از تصویرهای موجود انتخاب کن؛ فایل تصویر تازه باید ابتدا به ریپو اضافه شود.');
      if (typeof episode.coverAlt !== 'string' || !episode.coverAlt.trim()) episode.coverAlt = `کاور گفت‌وگوی ${episode.title}`;
      if (!Array.isArray(episode.tags) || episode.tags.some((tag) => typeof tag !== 'string')) throw new Error('برچسب‌ها باید فهرستی از متن باشند.');
      for (const [key, label] of [['number', 'شمارهٔ قسمت'], ['durationSeconds', 'مدت برنامه'], ['audioBytes', 'حجم فایل صوتی']]) {
        if (episode[key] !== null && episode[key] !== undefined && (!Number.isSafeInteger(episode[key]) || episode[key] <= 0)) throw new Error(`${label} باید عدد صحیح مثبت باشد یا خالی بماند.`);
      }
      episode.audioUrl = validatePublicUrl(episode.audioUrl, 'لینک فایل صوتی');
      if (episode.audioUrl && !AUDIO_TYPES.has(episode.audioMimeType)) throw new Error('نوع فایل صوتی را از فهرست انتخاب کن.');
      if (episode.publishedAt && !validDate(episode.publishedAt)) throw new Error('تاریخ انتشار باید یک تاریخ واقعی میلادی باشد.');
      if (episode.status === 'published') {
        if (!episode.youtubeId && !episode.audioUrl && !Object.keys(episode.platformLinks).length) throw new Error('برای قسمت منتشرشده، لینک واقعی ویدیوی یوتیوب، فایل صوتی یا صفحهٔ همین قسمت در یکی از اپ‌ها لازم است.');
        if (!episode.publishedAt || !validDate(episode.publishedAt)) throw new Error('تاریخ انتشار قسمت منتشرشده را وارد کن.');
        if (Date.parse(episode.publishedAt) > Date.now()) throw new Error('تاریخ قسمت منتشرشده نمی‌تواند در آینده باشد؛ تا زمان انتشار، وضعیت را «در برنامه» نگه دار.');
        if (episode.audioUrl && (!Number.isSafeInteger(episode.audioBytes) || episode.audioBytes <= 0)) throw new Error('برای فایل صوتیِ قسمت منتشرشده، حجم دقیق و مثبت فایل به بایت لازم است.');
      }
      for (const key of DETAIL_FIELDS) if (episode[key] !== undefined && !Array.isArray(episode[key])) throw new Error(`بخش ${key} باید یک آرایه باشد.`);
      for (const item of episode.outline || []) if (!isRecord(item) || typeof item.title !== 'string' || typeof item.text !== 'string') throw new Error('هر یادداشت در outline باید title و text متنی داشته باشد.');
      for (const item of episode.chapters || []) if (!isRecord(item) || !Number.isSafeInteger(item.time) || item.time < 0 || typeof item.title !== 'string') throw new Error('هر فصل باید title متنی و time به ثانیه، با عدد صحیح صفر یا بیشتر داشته باشد.');
      for (const item of episode.transcript || []) if (typeof item !== 'string' && (!isRecord(item) || typeof item.text !== 'string')) throw new Error('هر بند متن گفت‌وگو باید متن ساده یا شیئی با فیلد text باشد.');
      episode.resources = (episode.resources || []).map((item) => {
        if (!isRecord(item) || typeof item.title !== 'string' || !item.title.trim()) throw new Error('هر منبع باید عنوان متنی داشته باشد.');
        const url = validatePublicUrl(item.url, 'لینک منبع');
        if (!url) throw new Error('لینک منبع نمی‌تواند خالی باشد.');
        return { ...item, url };
      });
      return episode;
    } catch (error) {
      throw new Error(`قسمت «${text(input?.title).trim() || fa(index + 1)}»:\n${error.message}`);
    }
  });
  return { site, episodes };
}

function initContentEditor() {
  const data = JSON.parse(document.getElementById('site-data').textContent);
  const initialEpisodes = clone(data.rawEpisodes || data.episodes).map((episode) => {
    // Older shells used display URLs; the new shell supplies rawEpisodes.
    if (!data.rawEpisodes) {
      episode.cover = text(episode.cover).split('/').pop();
      delete episode.href;
    }
    return episode;
  });
  const availableCovers = [...new Set([...initialEpisodes.map((episode) => episode.cover), 'nemche-cover.webp'])];
  const coverLabels = {
    'nemche-cover.webp': 'کاور اصلی نیمچه مصنوعی',
    'topic-human.webp': 'انسان و خلاقیت',
    'topic-animation.webp': 'سینما و انیمیشن',
    'topic-tools.webp': 'ابزار و تجربه',
  };
  const coverDescriptions = {
    'nemche-cover.webp': 'کاور برنامهٔ نیمچه مصنوعی با نشان و نوشته‌های استخوانی و قرمز',
    'topic-human.webp': 'دست انسانی و دست مکانیکی با رنگ‌های استخوانی و قرمز روبه‌روی هم',
    'topic-animation.webp': 'صحنهٔ تئاتر کاغذی با پرده‌های قرمز و دوربین سینمایی',
    'topic-tools.webp': 'دستگاه خلاقهٔ قرمز با پیچ آنالوگ روی میز کار تیره',
  };
  const byId = (id) => document.getElementById(id);
  const siteForm = byId('editor-site-form');
  const episodeForm = byId('editor-episode-form');
  const picker = byId('editor-episode-picker');
  const message = byId('editor-message');
  const base = data.base.endsWith('/') ? data.base : `${data.base}/`;
  let state = { site: clone(data.site), episodes: initialEpisodes, siteDraft: {}, episodeDrafts: new Map(), activeId: initialEpisodes[0]?.id || null, savedAt: null };
  let dirty = false;
  let video = null;
  let previousCover = null;
  let startupMessage = null;

  function notify(content, kind = 'success', focus = false) {
    message.textContent = content;
    message.dataset.kind = kind;
    message.hidden = false;
    message.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    if (focus) {
      message.tabIndex = -1;
      message.focus({ preventScroll: true });
      message.scrollIntoView({ behavior: 'auto', block: 'center' });
    }
  }

  function paintSaveState() {
    byId('editor-save-state').textContent = dirty ? 'تغییرهای ذخیره‌نشده' : state.savedAt ? 'پیش‌نویس روی این دستگاه ذخیره شده' : 'نسخهٔ فعلی سایت';
    byId('editor-save-detail').textContent = dirty ? 'با عوض‌کردن قسمت، نوشته‌ها در همین صفحه حفظ می‌شوند.' : state.savedAt ? `آخرین ذخیره: ${new Date(state.savedAt).toLocaleString('fa-IR', { dateStyle: 'short', timeStyle: 'short' })}` : 'ذخیره در این صفحه به معنی انتشار نیست.';
  }

  function markDirty() {
    dirty = true;
    paintSaveState();
  }

  function isStringRecord(value) {
    return isRecord(value) && Object.values(value).every((item) => typeof item === 'string');
  }

  function isRestorableEpisode(episode) {
    return isRecord(episode) && typeof episode.id === 'string' && SLUG.test(episode.id)
      && typeof episode.slug === 'string' && SLUG.test(episode.slug)
      && typeof episode.title === 'string' && typeof episode.summary === 'string'
      && typeof episode.category === 'string' && typeof episode.cover === 'string'
      && ['planned', 'published'].includes(episode.status)
      && Array.isArray(episode.tags) && episode.tags.every((tag) => typeof tag === 'string')
      && DETAIL_FIELDS.every((key) => episode[key] === undefined || Array.isArray(episode[key]));
  }

  let stored = null;
  try { stored = localStorage.getItem(STORAGE_KEY); }
  catch { startupMessage = 'ذخیرهٔ محلی در این مرورگر در دسترس نیست. می‌توانی کار کنی و فایل‌های خروجی را دریافت یا کپی کنی.'; }
  if (stored) {
    try {
      const draft = JSON.parse(stored);
      if (draft.version !== 1 || !isRecord(draft.site) || !Array.isArray(draft.site.categories) || !draft.site.categories.length || draft.site.categories.some((item) => !isRecord(item) || typeof item.id !== 'string' || !SLUG.test(item.id) || typeof item.label !== 'string') || !Array.isArray(draft.episodes) || draft.episodes.some((episode) => !isRestorableEpisode(episode)) || new Set(draft.episodes.map((episode) => episode.id)).size !== draft.episodes.length || !isStringRecord(draft.siteDraft) || !Array.isArray(draft.episodeDrafts) || draft.episodeDrafts.some((entry) => !Array.isArray(entry) || entry.length !== 2 || !draft.episodes.some((episode) => episode.id === entry[0]) || !isStringRecord(entry[1])) || !Number.isFinite(Date.parse(draft.savedAt))) {
        throw new Error('invalid local draft');
      }
      state = { site: draft.site, episodes: draft.episodes, siteDraft: draft.siteDraft, episodeDrafts: new Map(draft.episodeDrafts), activeId: draft.episodes.some((episode) => episode.id === draft.activeId) ? draft.activeId : draft.episodes[0]?.id || null, savedAt: draft.savedAt };
      startupMessage = 'پیش‌نویس ذخیره‌شدهٔ همین دستگاه بازیابی شد. این پیش‌نویس هنوز به معنی انتشار روی سایت نیست.';
    } catch {
      try { localStorage.removeItem(STORAGE_KEY); } catch { /* The published data still loads. */ }
      startupMessage = 'پیش‌نویس محلی قابل خواندن نبود؛ نسخهٔ فعلی سایت باز شد. اگر فایل خروجی داری، از پایین صفحه آن را وارد کن.';
    }
  }

  function captureForms() {
    state.siteDraft = Object.fromEntries(new FormData(siteForm).entries());
    if (state.activeId) state.episodeDrafts.set(state.activeId, Object.fromEntries(new FormData(episodeForm).entries()));
  }

  function fillForm(form, values) {
    form.reset();
    for (const [name, value] of Object.entries(values)) {
      const field = form.elements.namedItem(name);
      if (field && 'value' in field) field.value = text(value);
    }
  }

  function renderSite() {
    const values = { youtubeUrl: state.site.youtubeUrl || '' };
    for (const platform of PODCAST_PLATFORMS) values[platform.configKey] = state.site[platform.configKey] || '';
    fillForm(siteForm, { ...values, ...state.siteDraft });
  }

  function renderPicker() {
    picker.replaceChildren(...state.episodes.map((episode) => {
      const values = state.episodeDrafts.get(episode.id);
      const option = document.createElement('option');
      option.value = episode.id;
      const title = values?.title ?? episode.title;
      const status = (values?.status ?? episode.status) === 'published' ? 'منتشرشده' : 'در برنامه';
      option.textContent = `${text(title).trim() || 'قسمت تازه'} · ${status}`;
      return option;
    }));
    picker.value = state.activeId || '';
  }

  function updateVideoPreview() {
    const input = byId('ep-youtube').value;
    byId('editor-video-player').replaceChildren();
    byId('editor-video-player').hidden = true;
    byId('editor-preview-video').disabled = false;
    const preview = byId('editor-video-preview');
    preview.classList.remove('is-error');
    byId('editor-video-valid').hidden = true;
    video = null;
    try {
      video = parseYouTubeUrl(input);
      byId('editor-video-state').textContent = video ? 'لینک ویدیو شناخته شد؛ هنوز چیزی از یوتیوب بارگذاری نشده است.' : 'با واردکردن لینک، نشانی استاندارد این‌جا نمایش داده می‌شود.';
      if (video) {
        byId('editor-video-valid').hidden = false;
        byId('editor-video-id').textContent = video.id;
        byId('editor-video-link').textContent = video.url;
        byId('editor-video-link').href = video.url;
      }
    } catch (error) {
      preview.classList.add('is-error');
      byId('editor-video-state').textContent = error.message;
      byId('editor-video-link').removeAttribute('href');
    }
  }

  function updateCover(changed = false) {
    const cover = byId('ep-cover').value;
    const description = byId('ep-cover-alt');
    if (changed && (!description.value.trim() || description.value === coverDescriptions[previousCover])) description.value = coverDescriptions[cover] || `کاور گفت‌وگوی ${byId('ep-title').value}`;
    const image = byId('editor-cover-preview');
    image.src = `${base}assets/${availableCovers.includes(cover) ? cover : 'nemche-cover.webp'}`;
    image.alt = description.value || 'کاور انتخاب‌شده';
    previousCover = cover;
  }

  function renderEpisode() {
    const episode = state.episodes.find((item) => item.id === state.activeId);
    episodeForm.hidden = !episode;
    if (!episode) return;
    byId('ep-category').replaceChildren(...state.site.categories.map((category) => {
      const option = document.createElement('option');
      option.value = category.id;
      option.textContent = category.label;
      return option;
    }));
    byId('ep-cover').replaceChildren(...availableCovers.map((cover) => {
      const option = document.createElement('option');
      option.value = cover;
      option.textContent = coverLabels[cover] || cover;
      return option;
    }));
    let normalizedVideo = null;
    try { normalizedVideo = normalizeEpisodeVideo(episode); } catch { /* Preserve the raw URL so the editor can repair it. */ }
    const values = {
      title: episode.title,
      subtitle: episode.subtitle,
      summary: episode.summary,
      slug: episode.slug,
      category: episode.category,
      status: episode.status,
      number: episode.number,
      publishedAt: tehranDay(episode.publishedAt),
      duration: formatDuration(episode.durationSeconds),
      youtubeUrl: normalizedVideo?.youtubeUrl || episode.youtubeUrl || '',
      audioUrl: episode.audioUrl,
      audioBytes: episode.audioBytes,
      audioMimeType: episode.audioMimeType || 'audio/mpeg',
      cover: episode.cover,
      coverAlt: episode.coverAlt,
      tags: (episode.tags || []).join('، '),
      detailsJson: JSON.stringify(Object.fromEntries(DETAIL_FIELDS.map((key) => [key, episode[key] || []])), null, 2),
    };
    for (const platform of PODCAST_PLATFORMS) values[`platform:${platform.key}`] = episode.platformLinks?.[platform.key] || '';
    fillForm(episodeForm, { ...values, ...state.episodeDrafts.get(episode.id) });
    updateVideoPreview();
    updateCover();
  }

  function saveDraft(event) {
    event?.preventDefault();
    captureForms();
    const savedAt = new Date().toISOString();
    const payload = { version: 1, site: state.site, episodes: state.episodes, siteDraft: state.siteDraft, episodeDrafts: [...state.episodeDrafts], activeId: state.activeId, savedAt };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      state.savedAt = savedAt;
      dirty = false;
      paintSaveState();
      renderPicker();
      notify('پیش‌نویس روی همین دستگاه ذخیره شد. هنوز چیزی روی سایت منتشر نشده است؛ هنگام دریافت فایل، کامل‌بودن اطلاعات بررسی می‌شود.');
    } catch {
      notify('مرورگر نتوانست پیش‌نویس را روی دستگاه ذخیره کند. صفحه را باز نگه دار و فایل‌های خروجی را دریافت یا کپی کن.', 'error', true);
    }
  }

  function materialize() {
    captureForms();
    return validateEditorData(applySiteDraft(state.site, state.siteDraft), state.episodes.map((episode) => {
      try { return applyEpisodeDraft(episode, state.episodeDrafts.get(episode.id)); }
      catch (error) { throw new Error(`قسمت «${state.episodeDrafts.get(episode.id)?.title || episode.title || episode.id}»:\n${error.message}`); }
    }), { availableCovers });
  }

  function outputContent(kind) {
    const valid = materialize();
    return `${JSON.stringify(valid[kind], null, 2)}\n`;
  }

  function download(kind) {
    try {
      const content = outputContent(kind);
      const objectUrl = URL.createObjectURL(new Blob([content], { type: 'application/json;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `${kind}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
      notify(`اطلاعات بررسی شد و فایل ${kind}.json برای دریافت آماده شد. برای انتشار، مراحل زیر فایل‌ها را انجام بده.`);
    } catch (error) { notify(error.message, 'error', true); }
  }

  async function copyOutput(kind) {
    try {
      const content = outputContent(kind);
      try {
        await navigator.clipboard.writeText(content);
        notify(`محتوای ${kind}.json کپی شد. فایل متناظر را در GitHub باز کن و متن را جایگزین کن.`);
      } catch {
        byId('editor-copy-title').textContent = `محتوای ${kind}.json`;
        byId('editor-copy-text').value = content;
        byId('editor-copy-dialog').showModal();
        byId('editor-copy-text').focus();
        byId('editor-copy-text').select();
      }
    } catch (error) { notify(error.message, 'error', true); }
  }

  async function importFiles(event) {
    const input = event.currentTarget;
    const files = [...input.files];
    if (!files.length) return;
    try {
      if (files.length > 2) throw new Error('در هر بار، فایل تنظیمات، فایل قسمت‌ها یا هر دو را انتخاب کن.');
      if (files.some((file) => file.size > 10 * 1024 * 1024)) throw new Error('حجم هر فایل JSON باید کمتر از ۱۰ مگابایت باشد.');
      captureForms();
      let importedSite;
      let importedEpisodes;
      for (const file of files) {
        let parsed;
        try { parsed = JSON.parse(await file.text()); } catch { throw new Error(`فایل ${file.name} یک JSON معتبر نیست.`); }
        if (Array.isArray(parsed)) {
          if (importedEpisodes) throw new Error('دو فایل قسمت‌ها انتخاب شده است. فقط یک episodes.json را وارد کن.');
          importedEpisodes = parsed;
        } else if (isRecord(parsed)) {
          if (importedSite) throw new Error('دو فایل تنظیمات انتخاب شده است. فقط یک site.json را وارد کن.');
          importedSite = parsed;
        } else throw new Error(`ساختار فایل ${file.name} با تنظیمات یا قسمت‌های برنامه سازگار نیست.`);
      }
      const candidateSite = importedSite || applySiteDraft(state.site, state.siteDraft);
      const candidateEpisodes = importedEpisodes || state.episodes.map((episode) => applyEpisodeDraft(episode, state.episodeDrafts.get(episode.id)));
      const valid = validateEditorData(candidateSite, candidateEpisodes, { availableCovers });
      const replaced = importedEpisodes ? state.episodes.filter((episode) => !valid.episodes.some((next) => next.id === episode.id)).length : 0;
      const description = `${importedSite ? 'تنظیمات برنامه' : ''}${importedSite && importedEpisodes ? ' و ' : ''}${importedEpisodes ? `فهرست ${fa(valid.episodes.length)} قسمت` : ''}`;
      const confirmation = `${description} از فایل وارد می‌شود و جای همین بخش از پیش‌نویس فعلی را می‌گیرد.${replaced ? ` ${fa(replaced)} قسمت فعلی در فایل جدید وجود ندارد و از این پیش‌نویس کنار می‌رود.` : ''}\nاین تغییر فقط در همین صفحه است و روی سایت منتشر نمی‌شود. ادامه می‌دهی؟`;
      if (!window.confirm(confirmation)) return;
      const activeId = valid.episodes.some((episode) => episode.id === state.activeId) ? state.activeId : valid.episodes[0]?.id || null;
      state = { site: valid.site, episodes: valid.episodes, siteDraft: {}, episodeDrafts: new Map(), activeId, savedAt: null };
      renderSite();
      renderPicker();
      renderEpisode();
      markDirty();
      notify(`${description} با موفقیت وارد شد. برای نگه‌داشتن آن روی همین دستگاه، ذخیرهٔ پیش‌نویس را بزن.`);
    } catch (error) { notify(error.message, 'error', true); }
    finally { input.value = ''; }
  }

  siteForm.addEventListener('input', markDirty);
  siteForm.addEventListener('change', markDirty);
  episodeForm.addEventListener('input', markDirty);
  episodeForm.addEventListener('change', markDirty);
  siteForm.addEventListener('submit', saveDraft);
  episodeForm.addEventListener('submit', saveDraft);
  document.querySelectorAll('[data-editor-save]').forEach((button) => button.addEventListener('click', saveDraft));
  picker.addEventListener('change', () => {
    const nextId = picker.value;
    captureForms();
    state.activeId = nextId;
    renderPicker();
    renderEpisode();
  });
  byId('editor-new-episode').addEventListener('click', () => {
    captureForms();
    let index = 1;
    while (state.episodes.some((episode) => episode.id === `episode-${index}` || episode.slug === `episode-${index}` || state.episodeDrafts.get(episode.id)?.slug === `episode-${index}`)) index++;
    const id = `episode-${index}`;
    state.episodes.push({ id, slug: id, number: null, status: 'planned', title: '', subtitle: '', summary: '', category: state.site.categories[0]?.id || '', tags: [], cover: 'nemche-cover.webp', coverAlt: coverDescriptions['nemche-cover.webp'], youtubeUrl: null, youtubeId: null, audioUrl: null, audioBytes: null, audioMimeType: 'audio/mpeg', durationSeconds: null, publishedAt: null, platformLinks: {}, outline: [], chapters: [], transcript: [], resources: [] });
    state.activeId = id;
    renderPicker();
    renderEpisode();
    markDirty();
    byId('ep-title').focus();
    notify('قسمت تازه به پیش‌نویس اضافه شد. عنوان، معرفی و لینک‌های آن را وارد کن؛ شناسهٔ داخلی این قسمت ثابت می‌ماند.');
  });
  byId('ep-youtube').addEventListener('input', updateVideoPreview);
  byId('ep-cover').addEventListener('change', () => updateCover(true));
  byId('ep-cover-alt').addEventListener('input', () => updateCover());
  byId('editor-preview-video').addEventListener('click', () => {
    if (!video) return;
    const iframe = document.createElement('iframe');
    iframe.src = `https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1`;
    iframe.title = 'پیش‌نمایش ویدیوی این قسمت در یوتیوب';
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    byId('editor-video-player').replaceChildren(iframe);
    byId('editor-video-player').hidden = false;
    byId('editor-preview-video').disabled = true;
  });
  document.querySelectorAll('[data-editor-export]').forEach((button) => button.addEventListener('click', () => download(button.dataset.editorExport)));
  document.querySelectorAll('[data-editor-copy]').forEach((button) => button.addEventListener('click', () => copyOutput(button.dataset.editorCopy)));
  byId('editor-import-files').addEventListener('change', importFiles);
  byId('editor-select-copy').addEventListener('click', () => { byId('editor-copy-text').focus(); byId('editor-copy-text').select(); });
  byId('editor-close-copy').addEventListener('click', () => byId('editor-copy-dialog').close());
  window.addEventListener('beforeunload', (event) => {
    if (dirty) { event.preventDefault(); event.returnValue = ''; }
  });
  renderSite();
  renderPicker();
  renderEpisode();
  paintSaveState();
  if (startupMessage) notify(startupMessage);
}

if (typeof document !== 'undefined' && document.querySelector('[data-content-editor]')) {
  try { initContentEditor(); }
  catch (error) {
    const box = document.getElementById('editor-message');
    if (box) { box.hidden = false; box.dataset.kind = 'error'; box.setAttribute('role', 'alert'); box.textContent = `میز انتشار کامل باز نشد: ${error.message}`; }
  }
}
