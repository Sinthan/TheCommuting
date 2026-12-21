/* ══════════════════════════════════════════════════════════════════
   backstage.js — content admin for The Commuting

   The site is static, so there is no server to log into. Every read and
   write goes to the GitHub API with a fine-grained access key scoped to
   this one repository (Contents: read & write). Without that key the page
   can do nothing: hiding the URL is only a courtesy, the key is the lock.

   PUBLISH stages every change (JSON, texts, photos, PDF, deletions) into a
   single commit on main. GitHub Pages redeploys on its own; new photos get
   their sm / md / lg copies from .github/workflows/photos.yml shortly after,
   and the site shows the original until then.
   ══════════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  /* ── CLICKJACKING GUARD ──
     GitHub Pages cannot send X-Frame-Options and a <meta> CSP cannot set
     frame-ancestors, so the page refuses to show itself inside a frame:
     the body stays hidden (see index.html) unless we are the top window. */
  if (window.top !== window.self) {
    try { window.top.location = window.location.href; } catch (e) {}
    return;
  }
  document.documentElement.classList.add('unframed');

  const CFG = { owner: 'Sinthan', repo: 'TheCommuting', branch: 'main' };
  const LANGS = ['en', 'it', 'zh'];
  const PATHS = {
    albums: 'content/albums.json',
    stories: 'content/stories.json',
    cv: 'content/cv.json',
    resume: 'content/cv/resume.pdf',
    photos: 'assets/photos',
    storyDir: 'content/stories'
  };
  const KEY_STORE = 'tc-backstage-key';
  const IMG_ACCEPT = 'image/jpeg,image/png,image/webp';

  /* follow the site's theme choice */
  try {
    let p = localStorage.getItem('tc-theme');
    if (p !== 'light' && p !== 'dark') p = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    document.documentElement.dataset.theme = p;
  } catch (e) {}

  const $ = (id) => document.getElementById(id);

  /* tiny DOM builder: h('div.cls', {attrs, on:{click}}, ...children) */
  function h(tag, props, ...kids) {
    const [name, ...cls] = tag.split('.');
    const el = document.createElement(name || 'div');
    if (cls.length) el.className = cls.join(' ');
    if (props) for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
      else if (k === 'text') el.textContent = v;
      else if (k === 'value') el.value = v;
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
    return el;
  }

  /* ── ENCODING ─────────────────────────────────────────────── */
  function utf8ToB64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function fileToB64(file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(',')[1]);
      r.onerror = () => rej(r.error);
      r.readAsDataURL(file);
    });
  }
  const json = (o) => JSON.stringify(o, null, 2) + '\n';
  const clone = (o) => JSON.parse(JSON.stringify(o));

  /* ── PHOTO METADATA ─────────────────────────────────────────
     Uploaded photos lose their EXIF / XMP / IPTC blocks (camera, serial,
     date, GPS) before they reach the repository, byte-for-byte: the image
     data is not re-encoded, and an EXIF orientation other than "upright"
     is kept as a 26-byte stub so the photo still shows the right way up.
     tools/build_photos.py applies the same rules as a safety net.     */
  const str = (u8, a, b) => String.fromCharCode.apply(null, u8.subarray(a, b));
  function tiffOrientation(dv, start) {
    try {
      const le = dv.getUint16(start) === 0x4949;
      const ifd = start + dv.getUint32(start + 4, le);
      const n = dv.getUint16(ifd, le);
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        if (dv.getUint16(e, le) === 0x0112) return dv.getUint16(e + 8, le);
      }
    } catch (e) {}
    return 1;
  }
  function orientationTiff(o) {   // big-endian TIFF holding one tag: Orientation
    const b = new Uint8Array(26), dv = new DataView(b.buffer);
    b.set([0x4d, 0x4d, 0x00, 0x2a]); dv.setUint32(4, 8); dv.setUint16(8, 1);
    dv.setUint16(10, 0x0112); dv.setUint16(12, 3); dv.setUint32(14, 1); dv.setUint16(18, o); dv.setUint32(22, 0);
    return b;
  }
  const cat = (parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; parts.forEach(p => { out.set(p, o); o += p.length; }); return out; };

  function stripJpeg(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const keep = [u8.subarray(0, 2)];
    let pos = 2, orient = 1, done = false;
    while (pos + 4 <= u8.length && u8[pos] === 0xFF) {
      const marker = u8[pos + 1];
      if (marker === 0xDA) { keep.push(u8.subarray(pos)); done = true; break; }   // start of scan: the rest is image data
      const len = dv.getUint16(pos + 2);
      if (marker === 0xE1 && str(u8, pos + 4, pos + 10) === 'Exif\0\0') orient = tiffOrientation(dv, pos + 10);
      const drop = marker === 0xE1 || marker === 0xED || marker === 0xFE;   // EXIF / XMP, IPTC, comment
      if (!drop) keep.push(u8.subarray(pos, pos + 2 + len));
      pos += 2 + len;
    }
    if (!done) return u8;   // unexpected layout: leave the file untouched
    if (orient !== 1) {
      const t = orientationTiff(orient);
      const head = new Uint8Array([0xFF, 0xE1, 0, 0, 0x45, 0x78, 0x69, 0x66, 0, 0]);
      new DataView(head.buffer).setUint16(2, 2 + 6 + t.length);
      keep.splice(1, 0, cat([head, t]));
    }
    return cat(keep);
  }

  function stripPng(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const keep = [u8.subarray(0, 8)];
    const DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
    let pos = 8, done = false;
    while (pos + 12 <= u8.length) {
      const len = dv.getUint32(pos);
      const type = str(u8, pos + 4, pos + 8);
      if (!DROP.has(type)) keep.push(u8.subarray(pos, pos + 12 + len));
      pos += 12 + len;
      if (type === 'IEND') { done = true; break; }
    }
    return done ? cat(keep) : u8;
  }

  function stripWebp(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let pos = 12, orient = 1, vp8x = -1;
    const chunks = [];
    while (pos + 8 <= u8.length) {
      const id = str(u8, pos, pos + 4);
      const len = dv.getUint32(pos + 4, true);
      const end = pos + 8 + len + (len & 1);
      if (end > u8.length + 1) return u8;
      if (id === 'EXIF') {
        let t = pos + 8;
        if (str(u8, t, t + 6) === 'Exif\0\0') t += 6;
        orient = tiffOrientation(dv, t);
      } else if (id !== 'XMP ') {
        if (id === 'VP8X') vp8x = chunks.length;
        chunks.push(u8.slice(pos, Math.min(end, u8.length)));
      }
      pos = end;
    }
    if (vp8x >= 0) {
      chunks[vp8x][8] &= ~0x0C;                      // clear the EXIF + XMP flags
      if (orient !== 1) {
        chunks[vp8x][8] |= 0x08;
        const t = orientationTiff(orient);
        const head = new Uint8Array(8); head.set([0x45, 0x58, 0x49, 0x46]);
        new DataView(head.buffer).setUint32(4, t.length, true);
        chunks.push(cat([head, t]));
      }
    }
    const body = cat(chunks);
    const head = u8.slice(0, 12);
    new DataView(head.buffer).setUint32(4, 4 + body.length, true);
    return cat([head, body]);
  }

  async function stripMeta(file) {
    const u8 = new Uint8Array(await file.arrayBuffer());
    let out = u8;
    try {
      if (u8[0] === 0xFF && u8[1] === 0xD8) out = stripJpeg(u8);
      else if (u8[0] === 0x89 && u8[1] === 0x50) out = stripPng(u8);
      else if (str(u8, 0, 4) === 'RIFF' && str(u8, 8, 12) === 'WEBP') out = stripWebp(u8);
    } catch (e) { console.warn('metadata strip skipped for', file.name, e); out = u8; }
    return new Blob([out], { type: file.type });
  }

  /* ── GITHUB API ───────────────────────────────────────────── */
  let TOKEN = null;
  async function gh(path, opts = {}) {
    const url = path.startsWith('http') ? path : `https://api.github.com${path}`;
    const res = await fetch(url, {
      method: opts.method || 'GET',
      cache: 'no-store',
      headers: Object.assign({
        Authorization: `Bearer ${TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      }, opts.body ? { 'Content-Type': 'application/json' } : {}, opts.headers || {}),
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    if (!res.ok) {
      let msg = `${res.status}`;
      try { msg += ' — ' + (await res.json()).message; } catch (e) {}
      throw new Error(msg);
    }
    return opts.raw ? res.text() : res.json();
  }
  const repo = (p) => `/repos/${CFG.owner}/${CFG.repo}${p}`;
  const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');
  const readText = (path) => gh(repo(`/contents/${encPath(path)}?ref=${CFG.branch}`), {
    raw: true, headers: { Accept: 'application/vnd.github.raw' }
  });

  /* ── STATE ────────────────────────────────────────────────── */
  const S = {
    tree: new Set(),          // every path on main, for existence checks
    base: {},                 // JSON as loaded: { albums, stories, cv } (strings)
    albums: [], stories: [], cv: null,
    texts: {},                // story path → { base, now }
    uploads: new Map(),       // repo path → { file, url }   (binary, new/replaced)
    deletes: new Set(),       // repo paths to remove
    tab: 'photos', open: null, storyLang: 'en'   // open: index of the item being edited, 'more', or null = list
  };

  async function loadAll() {
    status('Loading…');
    const ref = await gh(repo(`/git/ref/heads/${CFG.branch}`));
    const tree = await gh(repo(`/git/trees/${ref.object.sha}?recursive=1`));
    S.tree = new Set(tree.tree.filter(t => t.type === 'blob').map(t => t.path));
    const [a, s, c] = await Promise.all([readText(PATHS.albums), readText(PATHS.stories), readText(PATHS.cv)]);
    S.base = { albums: json(JSON.parse(a)), stories: json(JSON.parse(s)), cv: json(JSON.parse(c)) };
    S.albums = JSON.parse(a); S.stories = JSON.parse(s); S.cv = JSON.parse(c);
    S.texts = {};
    S.uploads.forEach(u => u.url && URL.revokeObjectURL(u.url));
    S.uploads.clear(); S.deletes.clear();
    render(); refreshBar();
  }

  /* ── CHANGE TRACKING ──────────────────────────────────────── */
  function changes() {
    const list = [];
    if (json(S.albums) !== S.base.albums) list.push('albums');
    if (json(S.stories) !== S.base.stories) list.push('stories');
    if (json(S.cv) !== S.base.cv) list.push('CV');
    const texts = Object.values(S.texts).filter(t => t.now !== t.base).length;
    if (texts) list.push(`${texts} text${texts > 1 ? 's' : ''}`);
    const imgs = [...S.uploads.keys()].filter(p => p.startsWith(PATHS.photos)).length;
    if (imgs) list.push(`${imgs} photo${imgs > 1 ? 's' : ''} added`);
    if (S.uploads.has(PATHS.resume)) list.push('resume PDF');
    if (S.deletes.size) list.push(`${S.deletes.size} file${S.deletes.size > 1 ? 's' : ''} removed`);
    return list;
  }
  function status(msg, cls) { const el = $('status'); el.textContent = msg; el.className = 'st' + (cls ? ' ' + cls : ''); }
  function refreshBar() {
    const c = changes();
    $('publish').disabled = $('discard').disabled = !c.length;
    status(c.length ? c.join(' · ') + ' · ready' : 'No changes');
  }
  window.addEventListener('beforeunload', e => { if (changes().length) { e.preventDefault(); e.returnValue = ''; } });

  /* ── PUBLISH: one commit through the Git Data API ─────────── */
  async function publish() {
    const summary = changes();
    if (!summary.length) return;
    $('publish').disabled = $('discard').disabled = true;
    /* a language whose text was never written must not point at a missing file */
    S.stories.forEach(st => {
      if (!st.file || typeof st.file !== 'object') return;
      for (const l of Object.keys(st.file)) {
        const p = repoPath(st.file[l]);
        if (!S.tree.has(p) && !(S.texts[p] && S.texts[p].now.trim())) delete st.file[l];
      }
    });
    try {
      status('Publishing… preparing files');
      const files = [];  // { path, content, encoding }
      if (json(S.albums) !== S.base.albums) files.push({ path: PATHS.albums, content: json(S.albums), encoding: 'utf-8' });
      if (json(S.stories) !== S.base.stories) files.push({ path: PATHS.stories, content: json(S.stories), encoding: 'utf-8' });
      if (json(S.cv) !== S.base.cv) files.push({ path: PATHS.cv, content: json(S.cv), encoding: 'utf-8' });
      for (const [path, t] of Object.entries(S.texts)) {
        if (t.now !== t.base && !S.deletes.has(path)) files.push({ path, content: t.now, encoding: 'utf-8' });
      }

      const ref = await gh(repo(`/git/ref/heads/${CFG.branch}`));
      const head = await gh(repo(`/git/commits/${ref.object.sha}`));

      const entries = [];
      let n = 0;
      for (const f of files) {
        const blob = await gh(repo('/git/blobs'), { method: 'POST', body: { content: f.content, encoding: f.encoding } });
        entries.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
      }
      for (const [path, u] of S.uploads) {
        status(`Publishing… uploading ${++n}/${S.uploads.size}`);
        const data = path.startsWith(PATHS.photos) ? await stripMeta(u.file) : u.file;
        const blob = await gh(repo('/git/blobs'), { method: 'POST', body: { content: await fileToB64(data), encoding: 'base64' } });
        entries.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
      }
      for (const path of S.deletes) {
        if (S.tree.has(path) && !S.uploads.has(path)) entries.push({ path, mode: '100644', type: 'blob', sha: null });
      }

      status('Publishing… committing');
      const tree = await gh(repo('/git/trees'), { method: 'POST', body: { base_tree: head.tree.sha, tree: entries } });
      const commit = await gh(repo('/git/commits'), {
        method: 'POST',
        body: { message: `Backstage: ${summary.join(', ')}`, tree: tree.sha, parents: [ref.object.sha] }
      });
      await gh(repo(`/git/refs/heads/${CFG.branch}`), { method: 'PATCH', body: { sha: commit.sha } });

      await loadAll();
      status('Published ✓ — the site updates in 1–2 minutes' +
        (n ? '; resized photos follow shortly after' : ''), 'ok');
    } catch (err) {
      console.error(err);
      status('Publish failed: ' + err.message + (String(err.message).startsWith('422') || String(err.message).startsWith('409')
        ? ' (someone else changed the site meanwhile — reload and redo)' : ''), 'bad');
      $('publish').disabled = $('discard').disabled = false;
    }
  }

  /* ── HELPERS ──────────────────────────────────────────────── */
  const slugify = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
  function unique(base, taken) { let s = base, i = 2; while (taken.has(s)) s = `${base}-${i++}`; return s; }
  const stem = (f) => f.replace(/\.[^.]+$/, '');
  const move = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return i; [arr[i], arr[j]] = [arr[j], arr[i]]; return j; };
  function input(value, oninput, opts = {}) {
    const long = opts.long || String(value || '').length > 70;
    const el = h(long ? 'textarea' : 'input', { value: value || '', placeholder: opts.placeholder || '', rows: long ? 3 : undefined });
    if (opts.cls) el.className = opts.cls;
    el.addEventListener('input', () => { oninput(el.value); refreshBar(); });
    return el;
  }
  function fileButton(label, accept, multiple, onfiles) {
    const inp = h('input', { type: 'file', accept, multiple, hidden: true, on: { change: () => { onfiles([...inp.files]); inp.value = ''; } } });
    return [h('button.ghost', { text: label, on: { click: () => inp.click() } }), inp];
  }

  /* ── ROUTING ──────────────────────────────────────────────────
     Each tab opens on its list; picking an item opens it on its own page.
     The hash carries the place (#photos, #photos/2, #cv/more), so the
     browser's back button and a reload both land where you were.     */
  const TABS = ['photos', 'stories', 'cv'];
  function go(tab, item) {
    const hash = '#' + tab + (item == null ? '' : '/' + item);
    if (location.hash !== hash) location.hash = hash; else route();
  }
  function route() {
    const [tab, item] = location.hash.slice(1).split('/');
    S.tab = TABS.includes(tab) ? tab : 'photos';
    S.open = (item == null || item === '') ? null : (item === 'more' ? 'more' : parseInt(item, 10));
    if (Number.isNaN(S.open)) S.open = null;
    if (S.cv) { render(); window.scrollTo(0, 0); }
  }
  window.addEventListener('hashchange', route);

  /* ── RENDER ───────────────────────────────────────────────── */
  function render() {
    document.querySelectorAll('#tabs [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
    const view = $('view');
    view.replaceChildren(({ photos: viewPhotos, stories: viewStories, cv: viewCV })[S.tab]());
  }

  /* list page: one row per item, ↑ ↓ to reorder (when the order matters),
     click the row to open it */
  function listPage({ title, hint, items, onOpen, arr, onAdd, addLabel, extra }) {
    const rows = items.map((it, i) => h('li.lrow', null,
      h('span.ord', null,
        h('span.num', { text: String(i + 1).padStart(2, '0') }),
        arr ? [
          h('button.mini', { text: '↑', title: 'Move up', disabled: i === 0, on: { click: () => { move(arr, i, -1); render(); refreshBar(); } } }),
          h('button.mini', { text: '↓', title: 'Move down', disabled: i === items.length - 1, on: { click: () => { move(arr, i, 1); render(); refreshBar(); } } })
        ] : null),
      h('button.open', { on: { click: () => onOpen(i) } },
        it.thumbs ? h('span.th', null, it.thumbs) : null,
        h('span.txt', null, h('span.nm', { text: it.name }), it.sub ? h('span.sub', { text: it.sub }) : null),
        h('span.meta', { text: it.meta || '' }),
        h('span.go', { text: '→' }))));
    return h('main.page', null,
      h('.list-head', null, h('h1', { text: title }), onAdd ? h('button.btn', { text: addLabel, on: { click: onAdd } }) : null),
      hint ? h('p.hint', { text: hint }) : null,
      items.length ? h('ol.rows', null, rows) : h('p.hint', { text: 'Nothing here yet.' }),
      extra || null);
  }

  /* detail page header: back to the list, position, previous / next */
  function crumb(tab, backLabel, i, total) {
    const num = typeof i === 'number';
    return h('.crumb', null,
      h('button.back', { text: '← ' + backLabel, on: { click: () => go(tab) } }),
      num ? h('span.pos', null,
        h('button.mini', { text: '‹', title: 'Previous', disabled: i === 0, on: { click: () => go(tab, i - 1) } }),
        h('span', { text: `${i + 1} / ${total}` }),
        h('button.mini', { text: '›', title: 'Next', disabled: i === total - 1, on: { click: () => go(tab, i + 1) } })) : null);
  }

  /* ── PHOTOS ── */
  const photoPath = (slug, size, file) => size === 'original'
    ? `${PATHS.photos}/${slug}/original/${file}`
    : `${PATHS.photos}/${slug}/${size}/${stem(file)}.webp`;

  function addPhotos(album, files) {
    /* compare stems: "Rush.jpg" and "Rush.webp" would share one sm/md/lg copy */
    const taken = new Set(album.images.map(f => stem(f).toLowerCase()));
    for (const file of files) {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { status(`Skipped ${file.name}: use JPG, PNG or WEBP`, 'bad'); continue; }
      const ext = (file.name.match(/\.[^.]+$/) || ['.jpg'])[0].toLowerCase().replace('.jpeg', '.jpg');
      const base = stem(file.name).replace(/[\\/:*?"<>|#%]+/g, ' ').replace(/\s+/g, ' ').trim() || 'photo';
      let name = base + ext, i = 2;
      while (taken.has(stem(name).toLowerCase())) name = `${base} ${i++}${ext}`;
      taken.add(stem(name).toLowerCase());
      album.images.push(name);
      const path = photoPath(album.slug, 'original', name);
      S.deletes.delete(path);
      S.uploads.set(path, { file, url: URL.createObjectURL(file) });
    }
    render(); refreshBar();
  }

  function removePhoto(album, idx) {
    const name = album.images.splice(idx, 1)[0];
    const path = photoPath(album.slug, 'original', name);
    const up = S.uploads.get(path);
    if (up) { URL.revokeObjectURL(up.url); S.uploads.delete(path); }
    else S.deletes.add(path);   // sm/md/lg copies are cleaned up by the photo workflow
    render(); refreshBar();
  }

  const thumbImg = (al, file) => {
    const orig = photoPath(al.slug, 'original', file);
    const up = S.uploads.get(orig);
    const img = h('img', { alt: '', loading: 'lazy', src: up ? up.url : '../' + encPath(photoPath(al.slug, 'sm', file)) });
    if (!up) img.addEventListener('error', () => { img.src = '../' + encPath(orig); }, { once: true });
    return img;
  };

  function viewPhotos() {
    const A = S.albums;
    const al = typeof S.open === 'number' ? A[S.open] : null;
    if (!al) return listPage({
      title: 'Albums',
      hint: 'Order here = order on the site. Click an album to edit it.',
      items: A.map(a => ({
        name: a.name || '(untitled)',
        sub: a.quote,
        meta: `${a.images.length} photo${a.images.length === 1 ? '' : 's'}`,
        thumbs: a.images.slice(0, 3).map(f => thumbImg(a, f))
      })),
      arr: A,
      onOpen: i => go('photos', i),
      addLabel: '+ NEW ALBUM',
      onAdd: () => {
        const name = prompt('Album name');
        if (!name) return;
        const slug = unique(slugify(name), new Set([...A.map(a => a.slug), ...[...S.tree].filter(p => p.startsWith(PATHS.photos + '/')).map(p => p.split('/')[2])]));
        const id = unique('album-' + String(A.length + 1).padStart(2, '0'), new Set(A.map(a => a.id)));
        A.push({ id, name, quote: '', slug, images: [] });
        refreshBar(); go('photos', A.length - 1);
      }
    });

    const drop = h('label.drop', null,
      h('b', { text: 'DROP PHOTOS HERE' }), ' or tap to choose · originals are fine — resized automatically',
      h('input', { type: 'file', accept: IMG_ACCEPT, multiple: true, hidden: true, on: { change: e => { addPhotos(al, [...e.target.files]); e.target.value = ''; } } }));
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); addPhotos(al, [...e.dataTransfer.files]); });

    const grid = h('.grid', null, al.images.map((file, i) => {
      const up = S.uploads.get(photoPath(al.slug, 'original', file));
      return h('.ph', null,
        h('.im', null, thumbImg(al, file), i < 4 ? h('span.tag', { text: 'PREVIEW' }) : null),
        h('.m', null, up ? h('em', { text: 'NEW · ' }) : null, stem(file)),
        h('.ctl', null,
          h('button.mini', { text: '←', title: 'Earlier', disabled: i === 0, on: { click: () => { move(al.images, i, -1); render(); refreshBar(); } } }),
          h('button.mini', { text: '→', title: 'Later', disabled: i === al.images.length - 1, on: { click: () => { move(al.images, i, 1); render(); refreshBar(); } } }),
          h('button.mini.x.danger', { text: '✕', title: 'Remove', on: { click: () => { if (confirm(`Remove "${stem(file)}"?`)) removePhoto(al, i); } } })));
    }));

    return h('main.page', null,
      crumb('photos', 'ALL ALBUMS', S.open, A.length),
      h('h1', { text: al.name || '(untitled)' }),
      h('.row', null, h('label', { text: 'Name' }), input(al.name, v => { al.name = v; document.querySelector('main h1').textContent = v; })),
      h('.row', null, h('label', { text: 'Quote' }), input(al.quote, v => { al.quote = v; }, { long: true })),
      h('.row', null, h('label', { text: 'Folder' }), h('.ro', { text: `${PATHS.photos}/${al.slug}/` })),
      drop,
      h('p.hint', { text: 'The first 4 photos are the album preview on the site.' }),
      grid,
      h('.toolbar', null, h('button.ghost.danger', { text: 'DELETE ALBUM', on: { click: () => {
        if (!confirm(`Delete "${al.name}" and its ${al.images.length} photos?`)) return;
        while (al.images.length) removePhoto(al, 0);
        S.albums.splice(S.open, 1); refreshBar(); go('photos');
      } } })));
  }

  /* ── STORIES ── */
  const fileField = (st) => (st.file && typeof st.file === 'object') ? st.file : (st.file = { it: st.file || '' });
  const repoPath = (p) => (p || '').replace(/^\.\//, '');

  async function storyText(path) {
    if (!path) return '';
    if (!S.texts[path]) {
      const exists = S.tree.has(path);
      S.texts[path] = { base: '', now: '', loading: exists };
      if (exists) {
        try { const t = await readText(path); S.texts[path] = { base: t, now: t }; }
        catch (e) { S.texts[path] = { base: '', now: '', error: e.message }; }
      }
    }
    return S.texts[path];
  }

  function viewStories() {
    const L = S.stories;
    const st = typeof S.open === 'number' ? L[S.open] : null;
    if (!st) return listPage({
      title: 'Stories',
      hint: 'Order here = order on the departures board. Click a story to edit it.',
      items: L.map(x => ({
        name: (x.title && (x.title.en || x.title.it)) || x.id,
        sub: x.info && (x.info.en || x.info.it),
        meta: x.file && typeof x.file === 'object' ? Object.keys(x.file).map(l => l.toUpperCase()).join(' · ') : 'IT'
      })),
      arr: L,
      onOpen: i => go('stories', i),
      addLabel: '+ NEW STORY',
      onAdd: () => {
        const title = prompt('Story title (English)');
        if (!title) return;
        const n = L.reduce((m, x) => Math.max(m, parseInt(String(x.id).replace(/\D/g, ''), 10) || 0), 0) + 1;
        const slug = unique(slugify(title), new Set([...S.tree].filter(p => p.startsWith(PATHS.storyDir)).map(p => p.split('/').pop().split('.')[0])));
        const file = {}; LANGS.forEach(l => { file[l] = `./${PATHS.storyDir}/${slug}.${l}.txt`; });
        L.push({ id: 'story-' + String(n).padStart(2, '0'), title: { en: title, it: title, zh: title }, info: { en: '', it: '', zh: '' }, file });
        LANGS.forEach(l => { S.texts[repoPath(file[l])] = { base: '', now: '' }; });
        refreshBar(); go('stories', L.length - 1);
      }
    });

    st.title = st.title || {}; st.info = st.info || {};
    const files = fileField(st);

    const i18nRows = (label, obj) => h('.row', null, h('label', { text: label }),
      h('.i18n', null, LANGS.map(l => h('div', null, h('span.lbl', { text: l.toUpperCase() }), input(obj[l], v => { obj[l] = v; })))));

    const lang = S.storyLang;
    const path = repoPath(files[lang]);
    const area = h('textarea.long', { placeholder: path ? 'Loading…' : 'No file for this language yet — type to create one.' });
    const pathEl = h('.path', { text: path ? path : `will be created as ${PATHS.storyDir}/${slugify((st.title.en || st.id))}.${lang}.txt` });
    area.disabled = !!path;
    if (path) storyText(path).then(t => {
      if (S.tab !== 'stories' || S.open !== L.indexOf(st) || S.storyLang !== lang) return;
      area.disabled = false; area.placeholder = t.error ? 'Could not load: ' + t.error : '';
      area.value = t.now;
    });
    area.addEventListener('input', () => {
      let p = repoPath(files[lang]);
      if (!p) { p = `${PATHS.storyDir}/${slugify(st.title.en || st.id)}.${lang}.txt`; files[lang] = './' + p; S.texts[p] = { base: '', now: '' }; pathEl.textContent = p; }
      S.texts[p].now = area.value; refreshBar();
    });

    return h('main.page', null,
      crumb('stories', 'ALL STORIES', S.open, L.length),
      h('h1', { text: st.title.en || st.title.it || st.id }),
      i18nRows('Title', st.title),
      i18nRows('Info line', st.info),
      h('p.hint', { text: 'Info line format: SERIES | GENRE | one-line hook.' }),
      h('.langs', null, LANGS.map(l => h('button' + (l === lang ? '.on' : ''), { text: 'TEXT · ' + l.toUpperCase(), on: { click: () => { S.storyLang = l; render(); } } }))),
      pathEl, area,
      h('p.hint', { text: 'Readers fall back to the Italian text when a language is missing.' }),
      h('.toolbar', null, h('button.ghost.danger', { text: 'DELETE STORY', on: { click: () => {
        if (!confirm(`Delete "${st.title.en || st.id}" and its text files?`)) return;
        Object.values(files).forEach(p => { p = repoPath(p); delete S.texts[p]; if (S.tree.has(p)) S.deletes.add(p); });
        L.splice(S.open, 1); refreshBar(); go('stories');
      } } })));
  }

  /* ── CV — a generic editor over content/cv.json ──
     { en, it, zh } objects become three language fields; arrays get
     add / move / remove; key, id and type are structural and read-only;
     the list of sections itself is fixed (each one has a ticket row). */
  const isI18n = (v) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length && Object.keys(v).every(k => LANGS.includes(k));
  const READONLY = new Set(['key', 'id', 'type']);
  const FIXED_ARRAYS = new Set(['sections']);
  const pretty = (k) => String(k).replace(/([A-Z])/g, ' $1');

  function blankLike(v) {
    if (Array.isArray(v)) return [];
    if (isI18n(v)) return Object.fromEntries(LANGS.map(l => [l, '']));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, READONLY.has(k) ? x : blankLike(x)]));
    return '';
  }

  function editNode(holder, key, depth) {
    const v = holder[key];
    if (isI18n(v)) return h('.row', null, h('label', { text: pretty(key) }),
      h('.i18n', null, LANGS.map(l => h('div', null, h('span.lbl', { text: l.toUpperCase() }), input(v[l], x => { v[l] = x; })))));
    if (Array.isArray(v)) {
      const fixed = FIXED_ARRAYS.has(key);
      const fs = h('fieldset', null, h('legend', { text: `${pretty(key)} (${v.length})` }));
      v.forEach((item, i) => {
        const title = (item && (L1(item.title) || L1(item.company) || L1(item.label) || item.num)) || `#${i + 1}`;
        const head = h('.arr-head', null, h('span.lbl', { text: title }),
          fixed ? null : [
            h('button.mini', { text: '↑', disabled: i === 0, on: { click: () => { move(v, i, -1); render(); refreshBar(); } } }),
            h('button.mini', { text: '↓', disabled: i === v.length - 1, on: { click: () => { move(v, i, 1); render(); refreshBar(); } } }),
            h('button.mini.danger', { text: '✕', on: { click: () => { if (confirm('Remove this item?')) { v.splice(i, 1); render(); refreshBar(); } } } })
          ]);
        const body = (item && typeof item === 'object' && !isI18n(item))
          ? Object.keys(item).map(k => editNode(item, k, depth + 1))
          : [editNode(v, i, depth + 1)];
        fs.append(h('.arr-item', null, head, body));
      });
      if (!fixed) fs.append(h('button.ghost', { text: '+ ADD', on: { click: () => {
        v.push(v.length ? blankLike(v[v.length - 1]) : Object.fromEntries(LANGS.map(l => [l, ''])));
        render(); refreshBar();
      } } }));
      return fs;
    }
    if (v && typeof v === 'object') {
      const fs = h('fieldset', null, h('legend', { text: pretty(key) }));
      Object.keys(v).forEach(k => fs.append(editNode(v, k, depth + 1)));
      return fs;
    }
    if (READONLY.has(key)) return h('.row', null, h('label', { text: pretty(key) }), h('.ro', { text: v }));
    return h('.row', null, h('label', { text: typeof key === 'number' ? '' : pretty(key) }), input(v, x => { holder[key] = x; }));
  }
  const L1 = (v) => (v && typeof v === 'object') ? (v.en || v.it || '') : (v || '');

  function viewCV() {
    const cv = S.cv;
    const count = (x) => {
      const n = (x.entries || x.items || x.paragraphs || []).length;
      return x.entries ? `${n} entr${n === 1 ? 'y' : 'ies'}` : x.items ? `${n} item${n === 1 ? '' : 's'}` : `${n} paragraph${n === 1 ? '' : 's'}`;
    };
    if (S.open !== 'more' && !(typeof S.open === 'number' && cv.sections[S.open])) return listPage({
      title: 'CV',
      hint: 'The sections match the rows of the ticket on the Work page, so their order is fixed. Click one to edit it.',
      items: cv.sections.map(x => ({ name: L1(x.title) || x.key, sub: x.id, meta: count(x) })),
      onOpen: i => go('cv', i),
      extra: h('ol.rows.solo', null, h('li.lrow', null, h('span.ord', null, h('span.num', { text: '··' })),
        h('button.open', { on: { click: () => go('cv', 'more') } },
          h('span.txt', null, h('span.nm', { text: 'Labels & resume PDF' }), h('span.sub', { text: 'shared labels · downloadable PDF' })),
          h('span.meta', { text: S.uploads.has(PATHS.resume) ? 'NEW PDF' : '' }), h('span.go', { text: '→' }))))
    });
    const sec = cv.sections[S.open];

    if (S.open === 'more') {
      const up = S.uploads.get(PATHS.resume);
      const [btn, inp] = fileButton('UPLOAD NEW PDF', 'application/pdf', false, ([f]) => {
        if (!f) return;
        if (f.type !== 'application/pdf') { status('Resume must be a PDF', 'bad'); return; }
        S.uploads.set(PATHS.resume, { file: f }); render(); refreshBar();
      });
      const labels = Object.keys(cv).filter(k => k !== 'sections');
      return h('main.page', null,
        crumb('cv', 'CV SECTIONS'),
        h('h1', { text: 'Labels & resume' }),
        labels.map(k => editNode(cv, k, 0)),
        h('fieldset', null, h('legend', { text: 'Resume PDF' }),
          h('p.hint', { text: up ? `Ready to replace with: ${up.file.name} (${Math.round(up.file.size / 1024)} KB)` : `Current file: ${PATHS.resume}` }),
          h('.toolbar', null, btn, inp, up ? h('button.ghost', { text: 'UNDO', on: { click: () => { S.uploads.delete(PATHS.resume); render(); refreshBar(); } } }) : null)));
    }

    const body = Object.keys(sec).filter(k => !READONLY.has(k)).map(k => editNode(sec, k, 0));
    return h('main.page', null,
      crumb('cv', 'CV SECTIONS', S.open, cv.sections.length),
      h('h1', { text: L1(sec.title) || sec.key }),
      h('p.hint', { text: 'Text may contain simple HTML, e.g. <span class="cv-hl-green">…</span> for highlights.' }),
      body);
  }

  /* ── LOGIN / BOOT ─────────────────────────────────────────── */
  async function unlock(token, remember) {
    TOKEN = token.trim();
    const info = await gh(repo(''));
    if (!info.permissions || !info.permissions.push) throw new Error('this key cannot write to the repository');
    let who = '';
    try { who = (await gh('/user')).login; } catch (e) { /* fine-grained keys may not read /user */ }
    try {
      (remember ? localStorage : sessionStorage).setItem(KEY_STORE, TOKEN);
      (remember ? sessionStorage : localStorage).removeItem(KEY_STORE);
    } catch (e) {}
    $('who').textContent = who ? `LOGGED AS ${who} · github ✓` : 'GITHUB ✓';
    $('login').hidden = true; $('app').hidden = false; $('tabs').hidden = false;
    route();
    await loadAll();
  }

  function lock() {
    if (changes().length && !confirm('Discard unpublished changes and lock?')) return;
    try { localStorage.removeItem(KEY_STORE); sessionStorage.removeItem(KEY_STORE); } catch (e) {}
    location.reload();
  }

  $('unlock').addEventListener('click', async () => {
    $('loginErr').textContent = '';
    try { await unlock($('token').value, $('remember').checked); }
    catch (e) { TOKEN = null; $('loginErr').textContent = 'Access denied: ' + e.message; }
  });
  $('token').addEventListener('keydown', e => { if (e.key === 'Enter') $('unlock').click(); });
  $('logout').addEventListener('click', lock);
  $('publish').addEventListener('click', publish);
  $('discard').addEventListener('click', () => { if (confirm('Discard all unpublished changes?')) loadAll(); });
  $('tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-tab]');
    if (b) go(b.dataset.tab);
  });

  let saved = null;
  try { saved = localStorage.getItem(KEY_STORE) || sessionStorage.getItem(KEY_STORE); } catch (e) {}
  if (saved) unlock(saved, !!localStorage.getItem(KEY_STORE)).catch(e => {
    TOKEN = null; $('loginErr').textContent = 'Saved key no longer works: ' + e.message;
  });
})();
