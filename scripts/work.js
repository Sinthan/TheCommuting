/* ══════════════════════════════════════════════════════════════════
   work.js — A Business Trip / Ticket + CV drawer logic
   Extracted from work.html for maintainability.
   ══════════════════════════════════════════════════════════════════ */

(function () {

  /* ── CV SECTIONS DATA ─────────────────────────────────────────
     Content lives in content/cv.json (edited from /backstage). Every
     translatable value there is an { en, it, zh } object; L() picks the
     live language and falls back to English. Values may carry inline HTML
     (highlight spans), so they are inserted as markup, not text.       */
  let CV_DATA = null;
  const cvReady = fetch('./content/cv.json', { cache: 'no-cache' })
    .then(r => r.json())
    .then(d => { CV_DATA = d; CV_SECTIONS = buildCV(); })
    .catch(err => console.error('Failed to load cv.json:', err));

  /* cv.json may carry a little markup (highlight spans, &nbsp;). Anything
     beyond that whitelist is reduced to its text, so content can never add
     a script, an event handler or a foreign tag to the page. */
  const ALLOWED = new Set(['SPAN', 'BR', 'EM', 'STRONG', 'B', 'I']);
  function clean(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html);           // parsed inert: nothing runs or loads
    (function walk(node) {
      [...node.childNodes].forEach(n => {
        if (n.nodeType === 1) {
          if (!ALLOWED.has(n.tagName)) { n.replaceWith(document.createTextNode(n.textContent)); return; }
          const cls = (n.getAttribute('class') || '').split(/\s+/).filter(c => /^cv-hl-[a-z-]+$/.test(c));
          [...n.attributes].forEach(a => n.removeAttribute(a.name));
          if (cls.length) n.setAttribute('class', cls.join(' '));
          walk(n);
        } else if (n.nodeType !== 3) n.remove();
      });
    })(tpl.content);
    return tpl.innerHTML;
  }
  const safeUrl = (u) => /^https?:\/\//i.test(String(u || '')) ? String(u).replace(/"/g, '%22') : '#';

  function L(v) {
    if (v == null) return '';
    if (typeof v !== 'object') return clean(v);
    const lang = (typeof window.getCurrentLang === 'function') ? window.getCurrentLang() : 'en';
    return clean(v[lang] || v.en || Object.values(v)[0] || '');
  }

  function renderEntry(e) {
    const bullets = (e.bullets || []).length
      ? `<ul class="cv-bullets">${e.bullets.map(b => `<li>${L(b)}</li>`).join('')}</ul>` : '';
    const desc = e.desc ? `<p class="cv-desc">${L(e.desc)}</p>` : '';
    const links = (e.links || []).length ? `
              <div class="cv-links">
                <span class="cv-links-label">${L(CV_DATA.labels && CV_DATA.labels.links) || 'LINKS //'}</span>
                <ul class="cv-link-list">${e.links.map(l =>
                  `<li><a href="${safeUrl(l.url)}" target="_blank" rel="noopener noreferrer">${L(l.label)}</a></li>`).join('')}</ul>
              </div>` : '';
    return `
          <div class="cv-entry">
            <div class="cv-entry-side">
              <div class="cv-entry-dates"><span class="cv-date-from">${L(e.from)}</span><span class="cv-date-arrow">↓</span><span class="cv-date-to">${L(e.to)}</span></div>
              <div class="cv-entry-num">${L(e.num)}</div>
            </div>
            <div class="cv-entry-body">
              <div class="cv-entry-company">${L(e.company)}</div>
              <div class="cv-entry-role">${L(e.role)}</div>
              <div class="cv-entry-dept">${L(e.dept)}</div>
              ${bullets}${desc}${links}
            </div>
          </div>`;
  }

  const RENDER = {
    entries: s => (s.entries || []).map(renderEntry).join('<div class="cv-inner-divider"></div>'),
    narrative: s => `
          <div class="cv-narrative">
            ${(s.paragraphs || []).map(p => `<p class="cv-narrative-para">${L(p)}</p>`).join('')}
            ${(s.inline || []).length ? '<div class="cv-narrative-divider"></div>' : ''}
            ${(s.inline || []).map(g => `
            <div class="cv-narrative-inline-group">
              <span class="cv-narrative-inline-label">${L(g.label)}</span>
              <span class="cv-narrative-inline-text">${L(g.text)}</span>
            </div>`).join('')}
          </div>`,
    grid: s => `
          <div class="cv-int-grid">${(s.items || []).map(it =>
            `<div class="cv-int-item"><div class="cv-int-label">${L(it.label)}</div><p class="cv-int-desc">${L(it.desc)}</p></div>`).join('')}
          </div>`
  };

  function buildCV() {
    const out = {};
    if (!CV_DATA) return out;
    (CV_DATA.sections || []).forEach(s => {
      out[s.key] = { id: s.id, title: L(s.title), html: (RENDER[s.type] || RENDER.entries)(s) };
    });
    return out;
  }

  let CV_SECTIONS = buildCV();
  let _activeSectionKey = null;

  // Re-render the open CV drawer when language changes
  window.addEventListener('tc-lang-changed', () => {
    CV_SECTIONS = buildCV();
    if (_activeSectionKey && drawer && drawer.classList.contains('open')) {
      const s = CV_SECTIONS[_activeSectionKey];
      if (s) {
        const titleEl = document.getElementById('drawer-title');
        const bodyEl  = document.getElementById('cv-drawer-body');
        if (titleEl) titleEl.textContent = s.title;
        if (bodyEl)  bodyEl.innerHTML = s.html;
      }
    }
  });

  /* ── DRAWER ───────────────────────────────────────────────── */
  const drawer   = document.getElementById('cv-drawer');
  const backdrop = document.getElementById('cv-backdrop');
  let lastTriggerRow = null;

  function openDrawer(key, triggerEl) {
    if (!CV_DATA) { cvReady.then(() => CV_DATA && openDrawer(key, triggerEl)); return; }
    CV_SECTIONS = buildCV(); // refresh in case lang changed before opening
    const s = CV_SECTIONS[key];
    if (!s) return;
    _activeSectionKey = key;
    lastTriggerRow = triggerEl || null;
    document.getElementById('drawer-id').textContent    = s.id;
    document.getElementById('drawer-title').textContent = s.title;
    document.getElementById('cv-drawer-body').innerHTML = s.html;
    drawer.classList.add('open');
    backdrop.classList.add('open');
    document.body.style.overflow = 'hidden';
  }

  function closeDrawer() {
    drawer.classList.remove('open');
    backdrop.classList.remove('open');
    document.body.style.overflow = '';
    _activeSectionKey = null;
    if (lastTriggerRow && typeof lastTriggerRow.focus === 'function') {
      lastTriggerRow.focus();
    }
  }

  document.querySelectorAll('.ticket-section-row').forEach(row => {
    row.addEventListener('click', () => openDrawer(row.dataset.section, row));
  });
  document.getElementById('cv-drawer-close').addEventListener('click', closeDrawer);
  backdrop.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && drawer.classList.contains('open')) closeDrawer();
  });
})();
