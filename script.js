'use strict';

/**
 * Junkbox Gallery — vanilla JS masonry gallery.
 *
 * Layout model: each item's position/size is stored as FRACTIONS of the
 * gallery's current width (leftFrac, widthFrac) plus a raw pixel `top`.
 * Height is never stored — it's always `width / aspectRatio`, which is
 * what makes resize automatically aspect-locked (the resize handle only
 * ever changes width; height just follows).
 *
 * Layouts are stored per responsive breakpoint (see BREAKPOINTS), so the
 * column count genuinely changes across screen sizes, and a manual
 * drag/resize on desktop doesn't fight with the phone layout.
 */

// ---------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------

const STORAGE_KEY = 'junkbox-gallery/state';
const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'];
const VIDEO_EXT = ['mp4', 'webm', 'mov'];
const GAP = 8; // px, must match --gap in style.css

const BREAKPOINTS = [
  { name: 'xl', min: 1400, cols: 6 },
  { name: 'lg', min: 1100, cols: 5 },
  { name: 'md', min: 800, cols: 4 },
  { name: 'sm', min: 550, cols: 3 },
  { name: 'xs', min: 0, cols: 2 },
];

// ---------------------------------------------------------------------
// DOM refs
// ---------------------------------------------------------------------

const gallery = document.getElementById('gallery');
const emptyMessage = document.getElementById('empty-message');
const itemTemplate = document.getElementById('item-template');

const pickFolderBtn = document.getElementById('pick-folder-btn');
const folderInput = document.getElementById('folder-input');
const mediaCountEl = document.getElementById('media-count');

const searchInput = document.getElementById('search-input');
const sortSelect = document.getElementById('sort-select');

const favoritesTabBtn = document.getElementById('favorites-tab-btn');
const favCountEl = document.getElementById('favorites-count');
const darkToggleBtn = document.getElementById('dark-toggle-btn');

const lightbox = document.getElementById('lightbox');
const lightboxContent = document.getElementById('lightbox-content');
const lightboxCloseBtn = document.getElementById('lightbox-close');

const toast = document.getElementById('toast');

// ---------------------------------------------------------------------
// Small utils
// ---------------------------------------------------------------------

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

function kindFromName(name) {
  const ext = name.split('.').pop().toLowerCase();
  if (IMAGE_EXT.includes(ext)) return 'image';
  if (VIDEO_EXT.includes(ext)) return 'video';
  return null;
}

function idForFile(file) {
  return `${file.webkitRelativePath || file.name}__${file.size}__${file.lastModified}`;
}

let toastTimer = null;
function showToast(html, ms = 8000) {
  toast.innerHTML = html;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, ms);
}

// ---------------------------------------------------------------------
// Persisted state (layout + favorites + theme)
// ---------------------------------------------------------------------

function loadState() {
  const emptyLayouts = () => BREAKPOINTS.reduce((acc, bp) => ((acc[bp.name] = {}), acc), {});
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) throw new Error('no state');
    const parsed = JSON.parse(raw);
    const layouts = emptyLayouts();
    for (const bp of BREAKPOINTS) {
      if (parsed.layouts && parsed.layouts[bp.name]) layouts[bp.name] = parsed.layouts[bp.name];
    }
    return {
      theme: parsed.theme === 'light' ? 'light' : 'dark',
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
      layouts,
    };
  } catch {
    return { theme: 'dark', favorites: [], layouts: emptyLayouts() };
  }
}

const state = loadState();

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }, 200);
}

// ---------------------------------------------------------------------
// Media items
// ---------------------------------------------------------------------

/** id -> { id, name, url, kind, mtime, aspectRatio, el, mediaEl, placed } */
const mediaItems = new Map();

let showFavoritesOnly = false;
let searchQuery = '';

// ---------------------------------------------------------------------
// Breakpoint / column-packing (masonry) engine
// ---------------------------------------------------------------------

function currentBpName() {
  const w = gallery.clientWidth || window.innerWidth;
  for (const bp of BREAKPOINTS) if (w >= bp.min) return bp.name;
  return BREAKPOINTS[BREAKPOINTS.length - 1].name;
}

/** Converts a stored {leftFrac, top, widthFrac} slot into actual on-screen
 *  pixels, insetting by GAP so items get a visual gutter without the
 *  stored fractions needing to know about gaps at all. */
function computeVisualBox(entry, aspectRatio, containerWidth) {
  const slotLeft = entry.leftFrac * containerWidth;
  const slotWidth = entry.widthFrac * containerWidth;
  const left = slotLeft + GAP / 2;
  const width = Math.max(24, slotWidth - GAP);
  const height = width / aspectRatio;
  return { left, top: entry.top, width, height };
}

function visualLeftToFrac(visualLeft, containerWidth) {
  return (visualLeft - GAP / 2) / containerWidth;
}

function visualWidthToFrac(visualWidth, containerWidth) {
  return (visualWidth + GAP) / containerWidth;
}

// running per-column height, one array per breakpoint, used only while
// auto-placing NEW items (items with no saved layout entry yet)
const colHeightsByBp = {};

function ensureColHeights(bpName) {
  if (colHeightsByBp[bpName]) return colHeightsByBp[bpName];
  const bp = BREAKPOINTS.find((b) => b.name === bpName);
  const heights = new Array(bp.cols).fill(0);
  const containerWidth = gallery.clientWidth || 1;
  const layout = state.layouts[bpName];
  for (const id in layout) {
    const item = mediaItems.get(id);
    if (!item || item.aspectRatio == null) continue;
    const entry = layout[id];
    const box = computeVisualBox(entry, item.aspectRatio, containerWidth);
    const colIdx = clamp(Math.round(entry.leftFrac * bp.cols), 0, bp.cols - 1);
    heights[colIdx] = Math.max(heights[colIdx], box.top + box.height + GAP);
  }
  colHeightsByBp[bpName] = heights;
  return heights;
}

/** Places an item into the shortest column at the given breakpoint and
 *  records the result in state.layouts (does not render). */
function autoPlace(item, bpName) {
  const bp = BREAKPOINTS.find((b) => b.name === bpName);
  const heights = ensureColHeights(bpName);
  let colIdx = 0;
  for (let i = 1; i < heights.length; i++) if (heights[i] < heights[colIdx]) colIdx = i;

  const containerWidth = gallery.clientWidth || 1;
  const leftFrac = colIdx / bp.cols;
  const widthFrac = 1 / bp.cols;
  const entry = { leftFrac, top: heights[colIdx], widthFrac };
  state.layouts[bpName][item.id] = entry;

  const box = computeVisualBox(entry, item.aspectRatio, containerWidth);
  heights[colIdx] = box.top + box.height + GAP;
  persist();
}

/** Called once an item's real aspect ratio is known. Gives it a layout
 *  slot (reusing a saved one if present) and reveals it. */
function placeIfNeeded(item) {
  const bpName = currentBpName();
  if (!state.layouts[bpName][item.id]) autoPlace(item, bpName);
  item.placed = true;
  if (item.kind === 'video') lazyObserver.observe(item.el); // only decode/play once actually near the viewport
  if (showFavoritesOnly) {
    computeFavoritesLayout();
    renderAll();
  } else {
    renderItem(item);
    updateGalleryHeight();
  }
}

// Temporary pack (not persisted) used only while the favorites tab is
// active, so favorited items always start from the top-left regardless of
// where they sit in the normal manual layout.
let favLayout = {};

function computeFavoritesLayout() {
  favLayout = {};
  const bpName = currentBpName();
  const bp = BREAKPOINTS.find((b) => b.name === bpName);
  const heights = new Array(bp.cols).fill(0);
  const containerWidth = gallery.clientWidth || 1;

  const ids = state.favorites.filter((id) => {
    const item = mediaItems.get(id);
    return item && item.aspectRatio != null && (!searchQuery || item.name.toLowerCase().includes(searchQuery));
  });

  for (const id of ids) {
    const item = mediaItems.get(id);
    let colIdx = 0;
    for (let i = 1; i < heights.length; i++) if (heights[i] < heights[colIdx]) colIdx = i;

    const leftFrac = colIdx / bp.cols;
    const widthFrac = 1 / bp.cols;
    const entry = { leftFrac, top: heights[colIdx], widthFrac };
    favLayout[id] = entry;

    const box = computeVisualBox(entry, item.aspectRatio, containerWidth);
    heights[colIdx] = box.top + box.height + GAP;
  }
}

/** Layout entry actually driving an item's on-screen box right now — the
 *  temporary favorites pack while that tab is active, otherwise the
 *  persisted per-breakpoint layout. Drag/resize must both read and mutate
 *  this same entry or their changes get discarded on the next re-render. */
function activeLayoutEntry(item) {
  const bpName = currentBpName();
  return showFavoritesOnly ? favLayout[item.id] : state.layouts[bpName][item.id];
}

function renderItem(item) {
  const entry = activeLayoutEntry(item);
  if (!entry || item.aspectRatio == null) return;
  const containerWidth = gallery.clientWidth || 1;
  const box = computeVisualBox(entry, item.aspectRatio, containerWidth);

  // keep the item inside the gallery bounds if a narrower breakpoint
  // would otherwise push it past the right edge
  let left = box.left;
  if (left + box.width > containerWidth) left = Math.max(GAP / 2, containerWidth - box.width);

  item.el.style.left = `${left}px`;
  item.el.style.top = `${box.top}px`;
  item.el.style.width = `${box.width}px`;
  item.el.style.height = `${box.height}px`;
  item.el.style.visibility = '';
}

function renderAll() {
  for (const item of mediaItems.values()) if (item.placed) renderItem(item);
  updateGalleryHeight();
}

function updateGalleryHeight() {
  const bpName = currentBpName();
  const containerWidth = gallery.clientWidth || 1;
  const layout = showFavoritesOnly ? favLayout : state.layouts[bpName];
  let maxBottom = 0;
  for (const id in layout) {
    const item = mediaItems.get(id);
    if (!item || !item.placed) continue;
    const box = computeVisualBox(layout[id], item.aspectRatio, containerWidth);
    maxBottom = Math.max(maxBottom, box.top + box.height);
  }
  gallery.style.height = mediaItems.size ? `${maxBottom + GAP + 24}px` : '';
}

let activeBp = currentBpName();

function handleResize() {
  const newBp = currentBpName();
  if (newBp !== activeBp) {
    activeBp = newBp;
    colHeightsByBp[newBp] = undefined;
    ensureColHeights(newBp);
    for (const item of mediaItems.values()) {
      if (item.aspectRatio == null) continue;
      if (!state.layouts[newBp][item.id]) autoPlace(item, newBp);
      item.placed = true;
    }
  }
  if (showFavoritesOnly) computeFavoritesLayout();
  renderAll();
}

// ---------------------------------------------------------------------
// Folder reading: File System Access API + <input webkitdirectory> fallback
// ---------------------------------------------------------------------

const supportsFSAccess = 'showDirectoryPicker' in window;
if (!supportsFSAccess) {
  pickFolderBtn.title = '此瀏覽器不支援資料夾選取 API，將改用檔案總管的資料夾選擇視窗';
}

async function readDirectoryHandle(handle, files = []) {
  for await (const entry of handle.values()) {
    if (entry.kind === 'file') {
      files.push(await entry.getFile());
    } else if (entry.kind === 'directory') {
      await readDirectoryHandle(entry, files);
    }
  }
  return files;
}

async function pickFolder() {
  if (supportsFSAccess) {
    try {
      const dirHandle = await window.showDirectoryPicker();
      const files = await readDirectoryHandle(dirHandle);
      handleFiles(files);
    } catch (err) {
      if (err.name === 'AbortError') {
        // 使用者自己取消選取，不算錯誤
      } else if (err.name === 'SecurityError') {
        showToast(
          '瀏覽器在 <code>file://</code> 底下封鎖了資料夾選取功能。' +
            '請改用本機伺服器開啟本頁面（詳見 README），例如：<code>python3 -m http.server 8080</code>',
        );
      } else {
        console.error(err);
        showToast('選取資料夾時發生錯誤，詳情請查看瀏覽器主控台（console）。');
      }
    }
    return;
  }
  folderInput.click();
}

folderInput.addEventListener('change', (e) => {
  if (e.target.files) handleFiles(Array.from(e.target.files));
  e.target.value = '';
});

function handleFiles(files) {
  const valid = files.filter((f) => kindFromName(f.name));
  if (!valid.length) return;
  emptyMessage.hidden = true;
  valid.forEach(createItem);
  updateCounts();
}

// ---------------------------------------------------------------------
// DOM item creation
// ---------------------------------------------------------------------

// Firing every img/video src assignment at once floods the browser's
// decode pipeline on large folders — later items queue up and never get
// a chance to paint (they just sit black) until something forces a
// repaint. Capping concurrency lets every item finish decoding in turn.
const MAX_CONCURRENT_LOADS = 6;
let activeLoads = 0;
const loadQueue = [];

function queueLoad(start) {
  loadQueue.push(start);
  pumpLoadQueue();
}

function pumpLoadQueue() {
  while (activeLoads < MAX_CONCURRENT_LOADS && loadQueue.length) {
    const start = loadQueue.shift();
    activeLoads++;
    start();
  }
}

function freeLoadSlot() {
  activeLoads--;
  pumpLoadQueue();
}

// Safari caps how many <video> elements can hold a live decoder at once
// (a handful — nowhere near "80 videos in a folder"). Once that cap is
// hit, further videos never get a decoder and stay permanently black.
// So a video keeps its `src` attached only while it's the active/visible
// one; everything else falls back to a captured poster frame and has its
// decoder released, freeing capacity for whatever scrolls into view next.
function capturePoster(videoEl) {
  try {
    if (!videoEl.videoWidth || !videoEl.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = videoEl.videoWidth;
    canvas.height = videoEl.videoHeight;
    canvas.getContext('2d').drawImage(videoEl, 0, 0, canvas.width, canvas.height);
    videoEl.poster = canvas.toDataURL('image/jpeg', 0.7);
  } catch {
    // decode/security failure — leave without a poster, non-fatal
  }
}

function ensureVideoSrc(item) {
  if (!item.mediaEl.getAttribute('src')) item.mediaEl.src = item.url;
}

function releaseVideoSrc(item) {
  item.mediaEl.removeAttribute('src');
  item.mediaEl.load();
}

const lazyObserver = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      const item = mediaItems.get(entry.target.dataset.id);
      if (!item || item.kind !== 'video') continue;
      item.isVisible = entry.isIntersecting;
      if (entry.isIntersecting) {
        ensureVideoSrc(item);
        item.mediaEl.play().catch(() => {});
      } else {
        item.mediaEl.pause();
        if (item.posterReady) releaseVideoSrc(item);
      }
    }
  },
  { rootMargin: '300px' },
);

function createItem(file) {
  const id = idForFile(file);
  if (mediaItems.has(id)) return;

  const kind = kindFromName(file.name);
  const url = URL.createObjectURL(file);
  const node = itemTemplate.content.firstElementChild.cloneNode(true);
  const mediaWrap = node.querySelector('.media-wrap');
  const pinBtn = node.querySelector('.pin-btn');
  const nameEl = node.querySelector('.item-name');
  const resizeHandle = node.querySelector('.resize-handle');

  node.dataset.id = id;
  nameEl.textContent = file.name;
  node.style.visibility = 'hidden'; // stays hidden until aspect ratio is known & placed

  const item = {
    id,
    name: file.name,
    url,
    kind,
    mtime: file.lastModified,
    aspectRatio: null,
    el: node,
    mediaEl: null,
    placed: false,
    isVisible: false,
    posterReady: false,
  };
  mediaItems.set(id, item);

  let mediaEl;
  if (kind === 'image') {
    mediaEl = document.createElement('img');
    mediaEl.alt = file.name;
    mediaEl.decoding = 'async';
    mediaEl.addEventListener(
      'load',
      () => {
        item.aspectRatio = mediaEl.naturalWidth / mediaEl.naturalHeight || 1;
        placeIfNeeded(item);
        freeLoadSlot();
      },
      { once: true },
    );
    mediaEl.addEventListener('error', freeLoadSlot, { once: true });
    queueLoad(() => {
      mediaEl.src = url; // local blob URL — instant, no network cost
    });
  } else {
    mediaEl = document.createElement('video');
    mediaEl.muted = true;
    mediaEl.loop = true;
    mediaEl.playsInline = true;
    mediaEl.preload = 'metadata'; // cheap: just reads header, doesn't download/decode the video

    let posterTimer;
    let posterSettled = false;
    const settlePoster = () => {
      if (posterSettled) return;
      posterSettled = true;
      clearTimeout(posterTimer);
      capturePoster(mediaEl);
      item.posterReady = true;
      // keeps the decoder attached only if this item is currently on screen —
      // everything else releases it (falls back to the poster frame) so
      // Safari's per-page decoder cap doesn't get exhausted on large folders
      if (!item.isVisible) releaseVideoSrc(item);
      freeLoadSlot();
    };
    posterTimer = setTimeout(settlePoster, 8000); // corrupt/odd file: don't stall the load queue forever

    mediaEl.addEventListener(
      'loadedmetadata',
      () => {
        item.aspectRatio = mediaEl.videoWidth / mediaEl.videoHeight || 16 / 9;
        placeIfNeeded(item);
        // preload='metadata' guarantees no decoded frame yet — nudge the
        // playhead so the browser is forced to decode+paint one
        try {
          mediaEl.currentTime = Math.min(0.1, mediaEl.duration || 0.1);
        } catch {
          /* some codecs reject an early seek — the 8s timeout covers it */
        }
      },
      { once: true },
    );
    mediaEl.addEventListener('loadeddata', settlePoster, { once: true }); // frame available without needing the seek to finish
    mediaEl.addEventListener('seeked', settlePoster, { once: true });
    mediaEl.addEventListener('error', settlePoster, { once: true });
    queueLoad(() => {
      mediaEl.src = url;
    });
  }
  item.mediaEl = mediaEl;
  mediaWrap.appendChild(mediaEl);

  const isPinned = state.favorites.includes(id);
  pinBtn.classList.toggle('pinned', isPinned);
  pinBtn.textContent = isPinned ? '♥' : '♡';
  pinBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePin(item);
  });

  mediaWrap.addEventListener('pointerdown', (e) => startDrag(e, item));
  mediaWrap.addEventListener('click', (e) => onMediaClick(e, item));
  resizeHandle.addEventListener('pointerdown', (e) => startResize(e, item));

  gallery.appendChild(node);
  applyFilters(item);
}

// ---------------------------------------------------------------------
// Drag (free positioning)
// ---------------------------------------------------------------------

let dragState = null;
let suppressNextClick = false;

function startDrag(e, item) {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  const galleryRect = gallery.getBoundingClientRect();
  const itemRect = item.el.getBoundingClientRect();
  dragState = {
    item,
    startX: e.clientX,
    startY: e.clientY,
    origLeft: itemRect.left - galleryRect.left,
    origTop: itemRect.top - galleryRect.top,
    moved: false,
  };
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragEnd, { once: true });
}

function onDragMove(e) {
  if (!dragState) return;
  const dx = e.clientX - dragState.startX;
  const dy = e.clientY - dragState.startY;
  if (!dragState.moved && Math.hypot(dx, dy) < 4) return;
  dragState.moved = true;
  dragState.item.el.classList.add('dragging');
  const newLeft = Math.max(0, dragState.origLeft + dx);
  const newTop = Math.max(0, dragState.origTop + dy);
  dragState.item.el.style.left = `${newLeft}px`;
  dragState.item.el.style.top = `${newTop}px`;
}

function onDragEnd() {
  window.removeEventListener('pointermove', onDragMove);
  if (!dragState) return;
  const { item, moved } = dragState;
  item.el.classList.remove('dragging');
  suppressNextClick = moved;

  if (moved) {
    const containerWidth = gallery.clientWidth || 1;
    const entry = activeLayoutEntry(item);
    const leftPx = parseFloat(item.el.style.left);
    const topPx = parseFloat(item.el.style.top);
    entry.leftFrac = clamp(visualLeftToFrac(leftPx, containerWidth), 0, 1 - entry.widthFrac);
    entry.top = Math.max(0, topPx);
    persist();
    renderItem(item);
    updateGalleryHeight();
  }
  dragState = null;
}

// ---------------------------------------------------------------------
// Resize (bottom-right handle, aspect ratio always locked)
// ---------------------------------------------------------------------

function startResize(e, item) {
  e.stopPropagation();
  e.preventDefault();
  const startX = e.clientX;
  const startWidth = item.el.getBoundingClientRect().width;

  function onMove(ev) {
    const containerWidth = gallery.clientWidth || 1;
    const dx = ev.clientX - startX;
    const newWidth = clamp(startWidth + dx, 80, containerWidth - parseFloat(item.el.style.left));
    const newHeight = newWidth / item.aspectRatio; // aspect ratio is never editable, only width drives size
    item.el.style.width = `${newWidth}px`;
    item.el.style.height = `${newHeight}px`;
  }

  function onUp() {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    const containerWidth = gallery.clientWidth || 1;
    const entry = activeLayoutEntry(item);
    const widthPx = parseFloat(item.el.style.width);
    entry.widthFrac = clamp(visualWidthToFrac(widthPx, containerWidth), 0.08, 1);
    if (entry.leftFrac + entry.widthFrac > 1) entry.leftFrac = Math.max(0, 1 - entry.widthFrac);
    persist();
    renderItem(item);
    updateGalleryHeight();
  }

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp, { once: true });
}

// ---------------------------------------------------------------------
// Pin / favorites
// ---------------------------------------------------------------------

function togglePin(item) {
  const idx = state.favorites.indexOf(item.id);
  const pinBtn = item.el.querySelector('.pin-btn');
  if (idx === -1) {
    state.favorites.push(item.id);
    pinBtn.classList.add('pinned');
    pinBtn.textContent = '♥';
  } else {
    state.favorites.splice(idx, 1);
    pinBtn.classList.remove('pinned');
    pinBtn.textContent = '♡';
  }
  persist();
  updateFavCount();
  applyFilters(item);
  if (showFavoritesOnly) {
    computeFavoritesLayout();
    renderAll();
  }
}

favoritesTabBtn.addEventListener('click', () => {
  showFavoritesOnly = !showFavoritesOnly;
  favoritesTabBtn.classList.toggle('active', showFavoritesOnly);
  for (const item of mediaItems.values()) applyFilters(item);
  if (showFavoritesOnly) computeFavoritesLayout();
  renderAll();
});

// ---------------------------------------------------------------------
// Search + filtering
// ---------------------------------------------------------------------

searchInput.addEventListener('input', () => {
  searchQuery = searchInput.value.trim().toLowerCase();
  for (const item of mediaItems.values()) applyFilters(item);
  if (showFavoritesOnly) {
    computeFavoritesLayout();
    renderAll();
  }
});

function applyFilters(item) {
  const matchesSearch = !searchQuery || item.name.toLowerCase().includes(searchQuery);
  const matchesFav = !showFavoritesOnly || state.favorites.includes(item.id);
  item.el.classList.toggle('hidden-by-filter', !(matchesSearch && matchesFav));
}

// ---------------------------------------------------------------------
// Sort (explicit action: re-packs the CURRENT breakpoint from scratch)
// ---------------------------------------------------------------------

sortSelect.addEventListener('change', () => {
  const mode = sortSelect.value;
  sortSelect.value = '';
  if (!mode) return;

  const list = Array.from(mediaItems.values()).filter((it) => it.aspectRatio != null);
  if (mode === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
  else if (mode === 'date') list.sort((a, b) => a.mtime - b.mtime);
  else if (mode === 'random') list.sort(() => Math.random() - 0.5);

  const bpName = currentBpName();
  state.layouts[bpName] = {}; // sorting intentionally discards manual placement for this breakpoint
  colHeightsByBp[bpName] = undefined;
  ensureColHeights(bpName);
  list.forEach((item) => {
    autoPlace(item, bpName);
    item.placed = true;
  });
  renderAll();
});

// ---------------------------------------------------------------------
// Lightbox
// ---------------------------------------------------------------------

function onMediaClick(e, item) {
  if (suppressNextClick) {
    suppressNextClick = false;
    return;
  }
  openLightbox(item);
}

function openLightbox(item) {
  lightboxContent.innerHTML = '';
  let el;
  if (item.kind === 'image') {
    el = document.createElement('img');
    el.src = item.url;
    el.alt = item.name;
  } else {
    el = document.createElement('video');
    el.src = item.url;
    el.autoplay = true;
    el.muted = true;
    el.loop = true;
    el.playsInline = true;
    el.controls = true;
  }
  lightboxContent.appendChild(el);
  lightbox.hidden = false;
}

function closeLightbox() {
  lightbox.hidden = true;
  lightboxContent.innerHTML = '';
}

lightboxCloseBtn.addEventListener('click', closeLightbox);
lightbox.addEventListener('click', (e) => {
  if (e.target === lightbox) closeLightbox();
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !lightbox.hidden) closeLightbox();
});

// ---------------------------------------------------------------------
// Dark mode
// ---------------------------------------------------------------------

function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  darkToggleBtn.textContent = state.theme === 'dark' ? '🌙' : '☀️';
}

darkToggleBtn.addEventListener('click', () => {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  applyTheme();
  persist();
});

// ---------------------------------------------------------------------
// Counts + init
// ---------------------------------------------------------------------

function updateCounts() {
  mediaCountEl.textContent = `${mediaItems.size} 個媒體`;
}
function updateFavCount() {
  favCountEl.textContent = state.favorites.length;
}

pickFolderBtn.addEventListener('click', pickFolder);
window.addEventListener('resize', debounce(handleResize, 120));

applyTheme();
updateCounts();
updateFavCount();
