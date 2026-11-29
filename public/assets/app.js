import { initAudioPlayer } from './media.js';

const data = JSON.parse(document.getElementById('site-data').textContent);
const { episodes, site, base } = data;
const fa = (n) => Number(n).toLocaleString('fa-IR');
const normalize = (value) => String(value).toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\u064B-\u065F\u0670]/g, '').replace(/[\s\u200c\u200d]+/g, ' ').trim();
const memoryStorage = new Map();
const storage = {
  get(key, fallback) {
    try { const value = localStorage.getItem(key); return value == null ? fallback : JSON.parse(value); }
    catch { return memoryStorage.get(key) ?? fallback; }
  },
  set(key, value) {
    memoryStorage.set(key, value);
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch { return false; }
  },
};
let toastTimer;
function toast(message) {
  const box = document.getElementById('toast');
  if (!box) return;
  clearTimeout(toastTimer);
  box.textContent = message;
  box.hidden = false;
  toastTimer = setTimeout(() => { box.hidden = true; }, 4500);
}
window.addEventListener('podcast:toast', ({ detail }) => toast(detail?.message || 'پخش در دسترس نیست.'));
const player = initAudioPlayer(episodes);

// Theme is deliberately dark on first visit; the visitor's choice persists.
const themeButton = document.querySelector('[data-theme-toggle]');
function updateThemeLabel() {
  const light = document.documentElement.dataset.theme === 'light';
  themeButton?.setAttribute('aria-label', `تغییر به حالت ${light ? 'تیره' : 'روشن'}`);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#f1ede5' : '#121212');
}
themeButton?.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('nemche:theme', next); } catch { /* The choice still applies to this page. */ }
  updateThemeLabel();
});
updateThemeLabel();

const menuButton = document.querySelector('[data-menu-toggle]');
const mobileNav = document.getElementById('mobile-nav');
function closeMenu(restoreFocus = false) {
  if (!mobileNav) return;
  mobileNav.hidden = true;
  menuButton?.setAttribute('aria-expanded', 'false');
  menuButton?.setAttribute('aria-label', 'بازکردن منو');
  document.body.classList.remove('menu-open');
  if (restoreFocus) menuButton?.focus();
}
menuButton?.addEventListener('click', () => {
  const open = menuButton.getAttribute('aria-expanded') !== 'true';
  mobileNav.hidden = !open;
  menuButton.setAttribute('aria-expanded', String(open));
  menuButton.setAttribute('aria-label', open ? 'بستن منو' : 'بازکردن منو');
  document.body.classList.toggle('menu-open', open);
  if (open) mobileNav.querySelector('a')?.focus();
});
mobileNav?.addEventListener('click', (event) => { if (event.target.closest('a')) closeMenu(); });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menuButton?.getAttribute('aria-expanded') === 'true') closeMenu(true);
});
window.matchMedia('(min-width:821px)').addEventListener('change', ({ matches }) => { if (matches) closeMenu(); });

// A validated set prevents stale data from becoming hidden UI errors.
function readBookmarks() {
  const saved = storage.get('nemche:bookmarks', []);
  return new Set((Array.isArray(saved) ? saved : []).filter((id) => episodes.some((ep) => ep.id === id)));
}
let bookmarks = readBookmarks();
function paintBookmarks() {
  document.querySelectorAll('[data-bookmark]').forEach((button) => {
    const selected = bookmarks.has(button.dataset.bookmark);
    const title = episodes.find((ep) => ep.id === button.dataset.bookmark)?.title || 'گفت‌وگو';
    button.setAttribute('aria-pressed', String(selected));
    button.setAttribute('aria-label', `${selected ? 'حذف از ذخیره‌شده‌ها:' : 'ذخیرهٔ'} ${title}`);
  });
}
paintBookmarks();

const search = document.getElementById('episode-search');
const format = document.getElementById('format-filter');
const savedFilter = document.getElementById('saved-filter');
const chips = [...document.querySelectorAll('[data-category-filter]')];
const cards = [...document.querySelectorAll('.episode-card[data-episode-id]')];
const query = new URLSearchParams(location.search);
let selectedCategory = site.categories.some((c) => c.id === query.get('category')) ? query.get('category') : 'all';
let onlySaved = query.get('saved') === '1';
if (search) search.value = query.get('q') || '';
if (format) format.value = ['audio', 'video', 'planned'].includes(query.get('format')) ? query.get('format') : 'all';

function filterEpisodes(updateUrl = true) {
  if (!search || !format) return;
  const terms = normalize(search.value).split(' ').filter(Boolean);
  let visible = 0;
  cards.forEach((card) => {
    const ep = episodes.find((episode) => episode.id === card.dataset.episodeId);
    if (!ep) return;
    const haystack = normalize([ep.title, ep.subtitle, ep.summary, ...ep.tags, site.categories.find((c) => c.id === ep.category)?.label || ''].join(' '));
    const matchesText = terms.every((word) => haystack.includes(word));
    const matchesCategory = selectedCategory === 'all' || ep.category === selectedCategory;
    const hasAudio = ep.audioUrl || Object.values(ep.platformLinks || {}).some(Boolean);
    const matchesFormat = format.value === 'all' || (format.value === 'planned' && ep.status === 'planned') || (ep.status === 'published' && ((format.value === 'video' && ep.youtubeId) || (format.value === 'audio' && hasAudio)));
    const show = matchesText && matchesCategory && matchesFormat && (!onlySaved || bookmarks.has(ep.id));
    card.hidden = !show;
    if (show) visible++;
  });
  document.getElementById('results-count').textContent = `${fa(visible)} ${format.value === 'planned' || (format.value === 'all' && episodes.every((ep) => ep.status === 'planned')) ? 'موضوع در برنامه' : 'گفت‌وگو'}`;
  document.getElementById('empty-results').hidden = visible !== 0;
  document.getElementById('episode-grid').hidden = visible === 0;
  const emptyText = onlySaved ? 'هنوز گفت‌وگویی با این فیلتر ذخیره نکرده‌ای. با نشان کنار هر موضوع، آن را برای بعد نگه دار.' : ['audio', 'video'].includes(format.value) ? `هنوز نسخهٔ ${format.value === 'audio' ? 'صوتی' : 'ویدیویی'} مطابق این انتخاب منتشر نشده است. موضوع‌های پیش رو را ببین.` : 'عبارت دیگری را جست‌وجو کن یا فیلترها را بردار.';
  document.getElementById('empty-description').textContent = emptyText;
  const active = Boolean(search.value.trim() || selectedCategory !== 'all' || format.value !== 'all' || onlySaved);
  document.getElementById('clear-filters').hidden = !active;
  chips.forEach((chip) => {
    const chosen = chip.dataset.categoryFilter === selectedCategory;
    chip.classList.toggle('active', chosen);
    chip.setAttribute('aria-pressed', String(chosen));
  });
  savedFilter?.setAttribute('aria-pressed', String(onlySaved));
  if (updateUrl) {
    const next = new URL(location.href);
    for (const key of ['q', 'category', 'format', 'saved']) next.searchParams.delete(key);
    if (search.value.trim()) next.searchParams.set('q', search.value.trim());
    if (selectedCategory !== 'all') next.searchParams.set('category', selectedCategory);
    if (format.value !== 'all') next.searchParams.set('format', format.value);
    if (onlySaved) next.searchParams.set('saved', '1');
    history.replaceState(history.state, '', next);
  }
}
function resetFilters() {
  if (!search || !format) return;
  search.value = '';
  format.value = 'all';
  selectedCategory = 'all';
  onlySaved = false;
  filterEpisodes();
}
search?.addEventListener('input', () => filterEpisodes());
format?.addEventListener('change', () => filterEpisodes());
savedFilter?.addEventListener('click', () => { onlySaved = !onlySaved; filterEpisodes(); });
chips.forEach((chip) => chip.addEventListener('click', () => { selectedCategory = chip.dataset.categoryFilter; filterEpisodes(); }));
document.getElementById('clear-filters')?.addEventListener('click', resetFilters);
document.querySelectorAll('[data-reset-filters]').forEach((button) => button.addEventListener('click', resetFilters));
filterEpisodes(false);
document.addEventListener('keydown', (event) => {
  if (event.key === '/' && search && !event.ctrlKey && !event.metaKey && !event.altKey && !event.target.matches('input,textarea,select,[contenteditable=true]')) { event.preventDefault(); search.focus(); }
});
window.addEventListener('storage', ({ key }) => { if (key === 'nemche:bookmarks') { bookmarks = readBookmarks(); paintBookmarks(); filterEpisodes(false); } });

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const currentFocus = document.activeElement;
    const input = document.createElement('textarea');
    input.value = text;
    input.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;';
    input.setAttribute('readonly', '');
    document.body.append(input);
    input.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch { /* Manual copy remains available in the form. */ }
    input.remove();
    currentFocus?.focus({ preventScroll: true });
    return copied;
  }
}

function stopVideo() {
  document.querySelectorAll('.video-stage iframe').forEach((iframe) => iframe.remove());
  document.querySelectorAll('.video-stage > img,.video-stage > .video-play').forEach((el) => { el.hidden = false; });
}
function startVideo(button, startTime = 0) {
  const id = button?.dataset.youtube;
  if (!id || !/^[\w-]{11}$/.test(id)) return;
  player.pause();
  const stage = button.closest('.video-stage');
  stopVideo();
  const iframe = document.createElement('iframe');
  iframe.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&start=${Math.max(0, Math.floor(startTime))}`;
  iframe.title = 'نسخهٔ تصویری گفت‌وگو در یوتیوب';
  iframe.allow = 'autoplay; encrypted-media; picture-in-picture; web-share';
  iframe.allowFullscreen = true;
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';
  stage.querySelector('img').hidden = true;
  button.hidden = true;
  stage.append(iframe);
  iframe.focus();
}

const tabs = [...document.querySelectorAll('[data-tab]')];
function selectTab(tab, focus = false) {
  tabs.forEach((item) => {
    const selected = item === tab;
    item.setAttribute('aria-selected', String(selected));
    item.tabIndex = selected ? 0 : -1;
    const panel = document.getElementById(item.getAttribute('aria-controls'));
    if (panel) panel.hidden = !selected;
  });
  if (tab.dataset.tab === 'audio') stopVideo();
  if (focus) tab.focus();
}
tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', (event) => {
    let next;
    if (event.key === 'ArrowLeft') next = (index + 1) % tabs.length;
    if (event.key === 'ArrowRight') next = (index - 1 + tabs.length) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    if (next !== undefined) { event.preventDefault(); selectTab(tabs[next], true); }
  });
});

document.addEventListener('click', async (event) => {
  if (event.target.closest('[data-show-audio]')) selectTab(document.getElementById('tab-audio'), true);
  const bookmark = event.target.closest('[data-bookmark]');
  if (bookmark) {
    const id = bookmark.dataset.bookmark;
    if (!episodes.some((ep) => ep.id === id)) return;
    const existed = bookmarks.has(id);
    if (existed) bookmarks.delete(id); else bookmarks.add(id);
    const persisted = storage.set('nemche:bookmarks', [...bookmarks]);
    paintBookmarks();
    filterEpisodes(false);
    toast(persisted ? (existed ? 'از ذخیره‌شده‌ها برداشته شد.' : 'برای بعد ذخیره شد.') : 'در همین صفحه نگه داشته شد؛ مرورگر اجازهٔ ذخیرهٔ دائمی نمی‌دهد.');
  }
  const copy = event.target.closest('[data-copy]');
  if (copy) toast(await copyText(copy.dataset.copy) ? 'کپی شد.' : 'مرورگر اجازهٔ کپی نداد. متن را انتخاب و کپی کن.');
  const share = event.target.closest('[data-share]');
  if (share) {
    const shareData = { title: share.dataset.shareTitle || site.name, text: `${share.dataset.shareTitle || site.name} — نیمچه مصنوعی با هادس`, url: share.dataset.share };
    try {
      if (navigator.share && (!navigator.canShare || navigator.canShare(shareData))) await navigator.share(shareData);
      else toast(await copyText(shareData.url) ? 'لینک گفت‌وگو کپی شد.' : 'مرورگر اجازهٔ کپی نداد؛ نشانی صفحه را کپی کن.');
    } catch (error) { if (error.name !== 'AbortError') toast(await copyText(shareData.url) ? 'لینک گفت‌وگو کپی شد.' : 'اشتراک‌گذاری در این مرورگر در دسترس نیست.'); }
  }
  const video = event.target.closest('[data-youtube]');
  if (video) startVideo(video);
  if (event.target.closest('[data-play-audio]')) stopVideo();
  const chapter = event.target.closest('[data-chapter]');
  if (chapter) {
    const seconds = Number(chapter.dataset.chapter);
    if (!Number.isFinite(seconds) || seconds < 0) return;
    const selectedTab = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true');
    if (selectedTab?.dataset.tab === 'video' && document.querySelector('[data-youtube]')) startVideo(document.querySelector('[data-youtube]'), seconds);
    else {
      const current = player.getState();
      if (current.episodeId !== chapter.dataset.episode) await player.playEpisode(chapter.dataset.episode);
      player.seekTo(seconds);
    }
  }
  if (event.target.closest('[data-clear-local]')) {
    player.destroy();
    try {
      const keys = Object.keys(localStorage).filter((key) => key.startsWith('nemche:') || key.startsWith('nemche-'));
      keys.forEach((key) => localStorage.removeItem(key));
    } catch { /* The browser may disallow local storage entirely. */ }
    memoryStorage.clear();
    bookmarks.clear();
    paintBookmarks();
    document.documentElement.dataset.theme = 'dark';
    updateThemeLabel();
    toast('اطلاعات محلی نیمچه مصنوعی پاک شد.');
  }
});

const suggestion = document.getElementById('suggestion-text');
const suggestionForm = document.getElementById('suggestion-form');
if (suggestion) {
  const suggestedTopic = new URLSearchParams(location.search).get('topic');
  if (suggestedTopic) suggestion.value = `دربارهٔ «${suggestedTopic.slice(0, 250)}» دوست دارم بپرسم: `;
  const updateCount = () => { document.getElementById('suggestion-count').textContent = `${fa(suggestion.value.length)} / ۱۵۰۰`; };
  suggestion.addEventListener('input', updateCount);
  updateCount();
}
suggestionForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const value = suggestion.value.trim();
  if (!value) { suggestion.setCustomValidity('یک موضوع یا سؤال بنویس.'); suggestion.reportValidity(); suggestion.setCustomValidity(''); return; }
  const message = `سلام هادس! یک پیشنهاد برای نیمچه مصنوعی دارم:\n\n${value}`;
  const copied = await copyText(message);
  const status = document.getElementById('suggestion-status');
  status.textContent = copied ? 'متن کپی شد. حالا آن را در دایرکت اینستاگرام هادس بچسبان و بفرست.' : 'کپی خودکار در دسترس نیست. متن را از کادر بالا کپی کن و در دایرکت هادس بفرست.';
  status.hidden = false;
  if (copied) toast('پیام آماده و کپی شد؛ ارسال در دایرکت با توست.');
  else { suggestion.focus(); suggestion.select(); }
});
