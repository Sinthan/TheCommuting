/* ══════════════════════════════════════════════════════════════════
   cv-gate.js — "Are you a human passenger?"

   The resume download sits behind a ticket inspection: two random,
   basic questions in the visitor's language. It keeps casual bots and
   scrapers from collecting the PDF (and the contact details in it);
   it is a speed bump, not a lock — the site is static and public.

   The PDF's path is not in the page markup: it is assembled here and
   requested only after a correct answer.
   ══════════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  const trigger = document.querySelector('[data-cv-gate]');
  if (!trigger) return;

  const PDF_PATH = ['.', 'content', 'cv', 'resume.pdf'].join('/');
  const PDF_NAME = 'Cassese_AgostinoMaria_Resume.pdf';
  const MIN_MS = 1200;   // answering faster than this is not a human

  const lang = () => {
    const l = (typeof window.getCurrentLang === 'function') ? window.getCurrentLang() : 'en';
    return ['en', 'it', 'zh'].includes(l) ? l : 'en';
  };

  /* ── UI TEXT ── */
  const UI = {
    en: { eyebrow: 'TICKET INSPECTION // 2 QUESTIONS', title: 'ARE YOU A HUMAN PASSENGER?',
          sub: 'Answer the inspector to collect the resume.', go: 'VERIFY & DOWNLOAD', cancel: 'CANCEL',
          wrong: 'Not quite — the inspector has new questions.', ok: 'Welcome aboard — downloading…',
          answer: 'Your answer', close: 'Close' },
    it: { eyebrow: 'CONTROLLO BIGLIETTI // 2 DOMANDE', title: 'SEI UN PASSEGGERO UMANO?',
          sub: 'Rispondi al controllore per ritirare il curriculum.', go: 'VERIFICA E SCARICA', cancel: 'ANNULLA',
          wrong: 'Non proprio — il controllore ha nuove domande.', ok: 'Benvenuto a bordo — download in corso…',
          answer: 'La tua risposta', close: 'Chiudi' },
    zh: { eyebrow: '查票中 // 兩個問題', title: '你是人類乘客嗎？',
          sub: '回答查票員的問題即可領取履歷。', go: '驗證並下載', cancel: '取消',
          wrong: '不太對——查票員換了新問題。', ok: '歡迎上車——下載中…',
          answer: '你的答案', close: '關閉' }
  };

  /* ── ANSWER MATCHING ── */
  const norm = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[\s.,;:!?'"’“”。，！？、]+/g, '');
  const NUM_WORDS = {
    en: ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
         'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen'],
    it: ['zero', 'uno', 'due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto', 'nove', 'dieci',
         'undici', 'dodici', 'tredici', 'quattordici', 'quindici', 'sedici', 'diciassette', 'diciotto'],
    zh: ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十',
         '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八']
  };
  const numAnswers = (n) => [String(n), NUM_WORDS.en[n], NUM_WORDS.it[n], NUM_WORDS.zh[n], n === 2 ? '兩' : null]
    .filter(Boolean);

  const rnd = (n) => Math.floor(Math.random() * n);
  const pick = (a) => a[rnd(a.length)];
  const WORDS = ['TRAIN', 'TICKET', 'METRO', 'STATION', 'TRACK', 'SEAT', 'PLATFORM', 'WAGON'];

  /* each generator → { q: { en, it, zh }, a: [accepted answers] } */
  const POOL = [
    () => { const a = 1 + rnd(9), b = 1 + rnd(9);
      return { q: { en: `What is ${a} + ${b}?`, it: `Quanto fa ${a} + ${b}?`, zh: `${a} 加 ${b} 等於多少？` }, a: numAnswers(a + b) }; },
    () => { const a = 6 + rnd(7), b = 1 + rnd(5);
      return { q: { en: `What is ${a} − ${b}?`, it: `Quanto fa ${a} − ${b}?`, zh: `${a} 減 ${b} 等於多少？` }, a: numAnswers(a - b) }; },
    () => { const w = pick(WORDS);
      return { q: { en: `How many letters are in the word ${w}?`, it: `Quante lettere ha la parola ${w}?`, zh: `${w} 這個詞有幾個字母？` }, a: numAnswers(w.length) }; },
    () => { const w = pick(['TRAIN', 'SEAT', 'STOP', 'TRACK', 'BUS']);
      return { q: { en: `Type ${w} backwards.`, it: `Scrivi ${w} al contrario.`, zh: `把 ${w} 倒過來寫。` }, a: [w.split('').reverse().join('')] }; },
    () => { const w = pick(WORDS);
      return { q: { en: `What is the first letter of ${w}?`, it: `Qual è la prima lettera di ${w}?`, zh: `${w} 的第一個字母是什麼？` }, a: [w[0]] }; },
    () => { let a = 1 + rnd(20), b = 1 + rnd(20); if (a === b) b = a + 3;
      return { q: { en: `Which is bigger: ${a} or ${b}?`, it: `Qual è più grande: ${a} o ${b}?`, zh: `${a} 和 ${b} 哪個比較大？` }, a: numAnswers(Math.max(a, b)) }; },
    () => ({ q: { en: 'How many wheels does a bicycle have?', it: 'Quante ruote ha una bicicletta?', zh: '腳踏車有幾個輪子？' }, a: numAnswers(2) }),
    () => ({ q: { en: 'How many legs does a cat have?', it: 'Quante zampe ha un gatto?', zh: '貓有幾條腿？' }, a: numAnswers(4) }),
    () => ({ q: { en: 'What colour is snow?', it: 'Di che colore è la neve?', zh: '雪是什麼顏色？' }, a: ['white', 'bianco', 'bianca', '白', '白色'] }),
    () => { const d = rnd(6);
      const days = { en: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
                     it: ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'],
                     zh: ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'] };
      return { q: { en: `Which day comes after ${days.en[d]}?`, it: `Che giorno viene dopo ${days.it[d]}?`, zh: `${days.zh[d]}的下一天是星期幾？` },
               a: [days.en[d + 1], days.it[d + 1], days.zh[d + 1], days.zh[d + 1].replace('星期', '週'), days.zh[d + 1].replace('星期', '禮拜')] }; }
  ];

  function draw() {
    const idx = new Set();
    while (idx.size < 2) idx.add(rnd(POOL.length));
    return [...idx].map(i => POOL[i]());
  }

  /* ── MODAL ── */
  let modal, form, qWrap, msg, goBtn, cancelBtn, honey, questions = [], openedAt = 0, lastFocus = null;

  function build() {
    modal = document.createElement('div');
    modal.className = 'gate';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'gate-title');
    modal.innerHTML = `
      <div class="gate-backdrop" data-close></div>
      <form class="gate-card" novalidate>
        <button type="button" class="gate-x" data-close>✕</button>
        <div class="gate-eyebrow"></div>
        <h2 class="gate-title" id="gate-title"></h2>
        <p class="gate-sub"></p>
        <div class="gate-qs"></div>
        <input class="gate-hp" type="text" name="contact_email" tabindex="-1" autocomplete="off" aria-hidden="true">
        <p class="gate-msg" role="status" aria-live="polite"></p>
        <div class="gate-acts">
          <button type="button" class="gate-cancel" data-close></button>
          <button type="submit" class="gate-go"></button>
        </div>
      </form>`;
    document.body.appendChild(modal);
    form = modal.querySelector('form');
    qWrap = modal.querySelector('.gate-qs');
    msg = modal.querySelector('.gate-msg');
    goBtn = modal.querySelector('.gate-go');
    cancelBtn = modal.querySelector('.gate-cancel');
    honey = modal.querySelector('.gate-hp');
    modal.querySelectorAll('[data-close]').forEach(el => el.addEventListener('click', close));
    form.addEventListener('submit', check);
    modal.addEventListener('keydown', e => {
      if (e.key === 'Escape') close();
      if (e.key === 'Tab') {   // keep focus inside the dialog
        const f = [...modal.querySelectorAll('button, input:not(.gate-hp)')];
        const i = f.indexOf(document.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
      }
    });
    window.addEventListener('tc-lang-changed', () => { if (modal.classList.contains('open')) paint(true); });
  }

  function paint(keepAnswers) {
    const t = UI[lang()];
    modal.querySelector('.gate-eyebrow').textContent = t.eyebrow;
    modal.querySelector('.gate-title').textContent = t.title;
    modal.querySelector('.gate-sub').textContent = t.sub;
    modal.querySelector('.gate-x').setAttribute('aria-label', t.close);
    goBtn.textContent = t.go;
    cancelBtn.textContent = t.cancel;
    const prev = keepAnswers ? [...qWrap.querySelectorAll('input')].map(i => i.value) : [];
    qWrap.replaceChildren(...questions.map((q, i) => {
      const row = document.createElement('label');
      row.className = 'gate-q';
      const num = document.createElement('span');
      num.className = 'gate-qn';
      num.textContent = `Q${i + 1}`;
      const text = document.createElement('span');
      text.className = 'gate-qt';
      text.textContent = q.q[lang()];
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.autocomplete = 'off';
      inp.spellcheck = false;
      inp.placeholder = t.answer;
      inp.value = prev[i] || '';
      row.append(num, text, inp);
      return row;
    }));
  }

  function open(e) {
    e.preventDefault();
    if (!modal) build();
    lastFocus = document.activeElement;
    questions = draw();
    paint(false);
    msg.textContent = ''; msg.className = 'gate-msg';
    honey.value = '';
    openedAt = Date.now();
    modal.classList.add('open');
    document.body.style.overflow = 'hidden';
    setTimeout(() => { const f = qWrap.querySelector('input'); if (f) f.focus(); }, 50);
  }

  function close() {
    modal.classList.remove('open');
    document.body.style.overflow = '';
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function check(e) {
    e.preventDefault();
    const t = UI[lang()];
    const answers = [...qWrap.querySelectorAll('input')].map(i => norm(i.value));
    const human = !honey.value && Date.now() - openedAt >= MIN_MS;
    const right = answers.every((a, i) => questions[i].a.some(x => norm(x) === a));
    if (human && right) {
      msg.textContent = t.ok; msg.className = 'gate-msg ok';
      const a = document.createElement('a');
      a.href = PDF_PATH; a.download = PDF_NAME; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(close, 1100);
      return;
    }
    questions = draw();
    paint(false);
    msg.textContent = t.wrong; msg.className = 'gate-msg bad';
    const f = qWrap.querySelector('input'); if (f) f.focus();
  }

  trigger.addEventListener('click', open);
})();
