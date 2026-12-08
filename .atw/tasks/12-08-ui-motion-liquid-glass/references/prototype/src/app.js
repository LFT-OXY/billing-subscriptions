(function () {
  'use strict';

  /* ============ 工具 ============ */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const root = document.documentElement;
  const EASE = 'cubic-bezier(.2,.8,.2,1)';
  const SPRING = 'cubic-bezier(.34,1.4,.64,1)';
  const EASE_IN = 'cubic-bezier(.4,0,1,1)';
  const D2 = 240, D3 = 320;
  const mqReduce = matchMedia('(prefers-reduced-motion: reduce)');
  const mqDark = matchMedia('(prefers-color-scheme: dark)');
  const mqFine = matchMedia('(hover: hover) and (pointer: fine)');
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 预览环境可能禁用存储，忽略 */ } }
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const money = (n, d = 2) => n.toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
  const RM = () => root.classList.contains('rm');
  const quiet = (p) => p.catch(() => {});

  const svg = (p, sw = 1.8) => `<svg class="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const ICON = {
    check: svg('<path d="M5.5 12.5l4 4L18.5 7.5"/>', 2.6),
    checkCircle: svg('<circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.8 2.8L16.2 9.5"/>', 2),
    clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/>'),
    skip: svg('<circle cx="12" cy="12" r="9"/><path d="M8.5 15.5l7-7"/>'),
    calendar: svg('<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/>'),
    info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.2"/>')
  };

  /* 分段控件（role=radio），支持方向键 */
  function bindSeg(seg, onChange) {
    const btns = $$('[role="radio"]', seg);
    const mark = (b) => btns.forEach((x) => { const on = x === b; x.setAttribute('aria-checked', String(on)); x.tabIndex = on ? 0 : -1; });
    btns.forEach((b, i) => {
      b.addEventListener('click', () => { mark(b); onChange(b.dataset.value); });
      b.addEventListener('keydown', (e) => {
        let j;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % btns.length;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + btns.length) % btns.length;
        else return;
        e.preventDefault();
        mark(btns[j]); btns[j].focus(); onChange(btns[j].dataset.value);
      });
    });
    mark(btns.find((x) => x.getAttribute('aria-checked') === 'true') || btns[0]);
    return { set(v) { const b = btns.find((x) => x.dataset.value === v); if (b) mark(b); } };
  }

  /* 逐位滚动数字 */
  function Odo(el) {
    let cols = [], val = null;
    const label = document.createElement('span');
    label.className = 'vh';
    function build(len, prev) {
      el.textContent = '';
      el.append(label);
      cols = [];
      for (let i = 0; i < len; i++) {
        const d = document.createElement('span'); d.className = 'odo-d'; d.setAttribute('aria-hidden', 'true');
        const s = document.createElement('span'); s.className = 'odo-s';
        for (let k = 0; k < 10; k++) { const x = document.createElement('span'); x.textContent = k; s.append(x); }
        s.style.transform = `translateY(${-(+prev[i] || 0) * 10}%)`;
        d.append(s); el.append(d); cols.push(s);
      }
      void el.offsetWidth;
    }
    return {
      set(n, opt = {}) {
        const str = String(n);
        if (str.length !== cols.length) build(str.length, String(val ?? 0).padStart(str.length, '0').slice(-str.length));
        const instant = opt.instant || RM();
        cols.forEach((s, i) => {
          s.style.transition = instant ? 'none' : `transform 560ms ${EASE} ${(str.length - 1 - i) * 60}ms`;
          s.style.transform = `translateY(${-(+str[i]) * 10}%)`;
        });
        label.textContent = str;
        val = n;
      }
    };
  }

  /* 金额补间（rAF） */
  function tween(el, to, dur = 640) {
    const from = el._v || 0;
    el._v = to;
    cancelAnimationFrame(el._raf);
    if (RM()) { el.textContent = '¥' + money(to, 0); return; }
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - t, 3);
      el.textContent = '¥' + money(Math.round(from + (to - from) * e), 0);
      if (t < 1) el._raf = requestAnimationFrame(step);
    };
    el._raf = requestAnimationFrame(step);
  }

  /* ============ 主题 / 减少动态效果 / 工具栏 ============ */
  let themePref = store.get('bs-theme') || 'system';
  function applyTheme() {
    const t = themePref === 'system' ? (mqDark.matches ? 'dark' : 'light') : themePref;
    root.dataset.theme = t;
  }
  const themeSeg = bindSeg($('#theme-seg'), (v) => { themePref = v; store.set('bs-theme', v); applyTheme(); });
  themeSeg.set(themePref);
  applyTheme();
  mqDark.addEventListener('change', () => { if (themePref === 'system') applyTheme(); });

  const replays = {};
  const rmListeners = [];
  let rmManual = null;
  const rmSwitch = $('#rm-switch');
  function applyRM() {
    const on = rmManual === null ? mqReduce.matches : rmManual;
    root.classList.toggle('rm', on);
    rmSwitch.setAttribute('aria-checked', String(on));
    if (on) rmListeners.forEach((f) => f());
  }
  rmSwitch.addEventListener('click', () => { rmManual = !RM(); applyRM(); });
  mqReduce.addEventListener('change', () => { if (rmManual === null) applyRM(); });
  applyRM();

  const toolbar = $('.toolbar');
  const setTb = () => root.style.setProperty('--tb-h', toolbar.offsetHeight + 'px');
  setTb();
  if ('ResizeObserver' in window) new ResizeObserver(setTb).observe(toolbar);

  const sections = $$('.demo');
  const navLinks = $$('.tb-nav a');
  const nav = $('.tb-nav');
  let current = 's-intro';
  function setCurrent(id) {
    if (id === current) return;
    current = id;
    navLinks.forEach((a) => {
      const on = a.dataset.sec === id;
      a.setAttribute('aria-current', String(on));
      if (on && nav.scrollWidth > nav.clientWidth) {
        nav.scrollTo({ left: a.offsetLeft - 16, behavior: RM() ? 'auto' : 'smooth' });
      }
    });
  }
  function spy() {
    const line = toolbar.offsetHeight + window.innerHeight * 0.35;
    let id = sections[0].id;
    sections.forEach((s) => { if (s.getBoundingClientRect().top <= line) id = s.id; });
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) id = sections[sections.length - 1].id;
    setCurrent(id);
  }
  let ticking = false;
  addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; spy(); });
  }, { passive: true });
  navLinks.forEach((a) => a.addEventListener('click', (e) => {
    const t = document.getElementById(a.dataset.sec);
    if (!t) return;
    e.preventDefault();
    t.scrollIntoView({ behavior: RM() ? 'auto' : 'smooth', block: 'start' });
    setCurrent(a.dataset.sec);
  }));

  const replayBtn = $('#replay-btn');
  replayBtn.addEventListener('click', () => {
    if (!RM()) $('.od-icon', replayBtn).animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(-360deg)' }], { duration: 480, easing: EASE });
    const f = replays[current];
    if (f) f();
  });

  /* ============ 液态玻璃 ============ */
  const SVGNS = 'http://www.w3.org/2000/svg';
  const ua = navigator.userAgent;
  const isChromium = /Chrome\/|Chromium\/|Edg\//.test(ua) && !/Firefox\//.test(ua);
  // 仅 Chromium 真正渲染 backdrop-filter: url(#svg)；其余浏览器降级为模糊 + 饱和
  const FULL_GLASS = isChromium && !!(window.CSS && CSS.supports && CSS.supports('backdrop-filter', 'url(#x)'));
  root.classList.toggle('lg-full', FULL_GLASS);
  const defs = $('#lg-defs');
  let gid = 0;

  function svgEl(tag, attrs) {
    const e = document.createElementNS(SVGNS, tag);
    Object.keys(attrs).forEach((k) => e.setAttribute(k, attrs[k]));
    return e;
  }

  // 位移贴图：圆角矩形边缘一圈向内采样，模拟玻璃厚边的折射弯曲；中心保持中性 128
  function edgeMap(w, h, r, band) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(w, h);
    const d = img.data;
    const hw = w / 2, hh = h / 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const px = x + 0.5 - hw, py = y + 0.5 - hh;
        const qx = Math.abs(px) - (hw - r), qy = Math.abs(py) - (hh - r);
        const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
        const out = Math.hypot(ox, oy);
        const dist = out + Math.min(Math.max(qx, qy), 0) - r;
        let nx, ny;
        if (qx > 0 && qy > 0 && out > 0) { nx = ox / out; ny = oy / out; }
        else if (qx > qy) { nx = 1; ny = 0; }
        else { nx = 0; ny = 1; }
        nx *= px < 0 ? -1 : 1;
        ny *= py < 0 ? -1 : 1;
        const e = -dist;
        let s = 0;
        if (e < band) { const t = 1 - clamp(e, 0, band) / band; s = t * t; }
        const i = (y * w + x) * 4;
        d[i] = 128 - nx * s * 127;
        d[i + 1] = 128 - ny * s * 127;
        d[i + 2] = 128;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL();
  }

  function createGlass(slot, opt) {
    const card = $('#tpl-glass').content.firstElementChild.cloneNode(true);
    const nameEl = $('.gc-name', card);
    if (opt.split) {
      Array.from(opt.name).forEach((ch) => {
        const s = document.createElement('span'); s.className = 'gc-char'; s.textContent = ch; nameEl.append(s);
      });
    } else {
      nameEl.textContent = opt.name;
    }
    $('.gc-en', card).textContent = opt.en;
    slot.append(card);
    return card;
  }

  function makeGlass(card, opt) {
    const refract = $('.gc-refract', card);
    const g = { id: 'lg' + (++gid), scale: opt.scale, blur: opt.blur, w: 0, h: 0, disp: null };
    function apply() {
      const v = FULL_GLASS
        ? `url(#${g.id}) blur(${g.blur}px) saturate(165%) brightness(1.04)`
        : `blur(${Math.max(12, g.blur * 2 + 10)}px) saturate(170%)`;
      refract.style.webkitBackdropFilter = v;
      refract.style.backdropFilter = v;
    }
    function build() {
      const w = Math.round(card.offsetWidth), h = Math.round(card.offsetHeight);
      if (!w || !h || (w === g.w && h === g.h)) return;
      g.w = w; g.h = h;
      if (FULL_GLASS) {
        const old = document.getElementById(g.id);
        if (old) old.remove();
        const r = parseFloat(getComputedStyle(card).borderTopLeftRadius) || 18;
        const band = Math.max(14, Math.min(w, h) * 0.13);
        const f = svgEl('filter', { id: g.id, x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
        const img = svgEl('feImage', { x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'edge' });
        img.setAttribute('href', edgeMap(w, h, r, band));
        g.disp = svgEl('feDisplacementMap', { in: 'wob', in2: 'edge', scale: g.scale, xChannelSelector: 'R', yChannelSelector: 'G' });
        f.append(
          svgEl('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.010 0.014', numOctaves: 2, seed: 7, result: 'noise' }),
          svgEl('feDisplacementMap', { in: 'SourceGraphic', in2: 'noise', scale: 6, xChannelSelector: 'R', yChannelSelector: 'G', result: 'wob' }),
          img,
          g.disp
        );
        defs.append(f);
      }
      apply();
    }
    g.build = build;
    g.setBlur = (b) => { g.blur = b; apply(); };
    g.setScale = (s) => { if (g.disp) g.disp.setAttribute('scale', s.toFixed(1)); };
    if ('ResizeObserver' in window) new ResizeObserver(build).observe(card);
    apply();
    build();
    return g;
  }

  /* ============ 1 开场过场 ============ */
  (function () {
    const stage = $('#intro-stage');
    const layer = $('#intro-layer');
    const aur = $('#intro-aurora');
    const mark = $('#ov-brand-mark');
    const card = createGlass($('#intro-card-slot'), { name: '账单订阅', en: 'billing-subscriptions', split: true });
    const g = makeGlass(card, { scale: 52, blur: 1.5 });
    const items = $$('[data-ov]', stage);
    const chars = $$('.gc-char', card);
    const en = $('.gc-en', card);
    const front = $('.gc-front', card);
    const sweep = $('.gc-sweep', card);
    stage.tabIndex = -1;
    let gen = 0, running = false, anims = [];
    const A = (el, kf, o) => { const a = el.animate(kf, o); anims.push(a); return a; };

    function finish() {
      anims.forEach((a) => a.cancel());
      anims = [];
      running = false;
      const hadFocus = layer.contains(document.activeElement);
      layer.hidden = true;
      [aur, mark, card, ...items, ...chars, en].forEach((e) => { e.style.opacity = ''; });
      if (hadFocus) stage.focus({ preventScroll: true });
    }

    async function play() {
      const my = ++gen;
      const alive = () => my === gen;
      anims.forEach((a) => a.cancel());
      anims = [];
      running = true;
      layer.hidden = false;
      g.build();
      [aur, mark, ...items].forEach((e) => { e.style.opacity = '0'; });

      if (RM()) {
        A(aur, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, fill: 'both' });
        A(layer, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, fill: 'both' });
        await wait(1000); if (!alive()) return;
        A(layer, [{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: 'both' });
        A(aur, [{ opacity: 1 }, { opacity: 0.6 }], { duration: 200, fill: 'both' });
        [mark, ...items].forEach((e) => A(e, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, fill: 'both' }));
        await wait(220); if (!alive()) return;
        finish();
        return;
      }

      [...chars, en].forEach((e) => { e.style.opacity = '0'; });
      // ① 光斑淡入
      A(aur, [{ opacity: 0 }, { opacity: 1 }], { duration: 480, easing: EASE, fill: 'both' });
      // ② 卡片带 3D 角度弹性升起，落定轻微回弹
      A(card, [
        { transform: 'translateY(380px) rotateX(38deg) rotateZ(-6deg) scale(.9)' },
        { transform: 'none' }
      ], { duration: 760, delay: 140, easing: SPRING, fill: 'both' });
      await wait(740); if (!alive()) return;
      // ③ 高光从左到右扫过
      A(sweep, [
        { transform: 'translateX(-160%) skewX(-18deg)', opacity: 0 },
        { opacity: 1, offset: 0.2 },
        { opacity: 1, offset: 0.7 },
        { transform: 'translateX(330%) skewX(-18deg)', opacity: 0 }
      ], { duration: 680, easing: 'cubic-bezier(.4,0,.2,1)' });
      await wait(140); if (!alive()) return;
      // ④ 品牌名逐字浮现
      chars.forEach((c, i) => A(c, [
        { opacity: 0, transform: 'translateY(.35em)', filter: 'blur(6px)' },
        { opacity: 1, transform: 'none', filter: 'blur(0px)' }
      ], { duration: 420, delay: i * 70, easing: EASE, fill: 'both' }));
      A(en, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }],
        { duration: D3, delay: chars.length * 70 + 80, easing: EASE, fill: 'both' });
      await wait(chars.length * 70 + 600); if (!alive()) return;

      // ⑤ 卡片缩小飞向总览左上角品牌位，总览卡片依次升起
      const c = card.getBoundingClientRect();
      const t = mark.getBoundingClientRect();
      const dx = (t.left + t.width / 2) - (c.left + c.width / 2);
      const dy = (t.top + t.height / 2) - (c.top + c.height / 2);
      const s = t.width / c.width;
      A(card, [{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(${s})` }],
        { duration: 560, easing: 'cubic-bezier(.55,0,.2,1)', fill: 'both' });
      A(front, [{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: EASE_IN, fill: 'both' });
      A(card, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, delay: 420, fill: 'both' });
      A(aur, [{ opacity: 1 }, { opacity: 0.6 }], { duration: 560, easing: EASE, fill: 'both' });
      A(mark, [{ opacity: 0, transform: 'scale(.7)' }, { opacity: 1, transform: 'none' }],
        { duration: D2, delay: 440, easing: SPRING, fill: 'both' });
      items.forEach((e, i) => A(e, [
        { opacity: 0, transform: 'translateY(24px)' },
        { opacity: 1, transform: 'none' }
      ], { duration: 420, delay: 200 + i * 40, easing: EASE, fill: 'both' }));
      await wait(200 + items.length * 40 + 440); if (!alive()) return;
      finish();
    }

    function skip() { if (!running) return; gen++; finish(); }
    layer.addEventListener('click', skip);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && running) skip(); });
    replays['s-intro'] = play;
    play();
  })();

  /* ============ 2 卡片游乐场 ============ */
  (function () {
    const stageEl = $('#play-stage');
    const tilt = $('#play-tilt');
    const card = createGlass(tilt, { name: '账单订阅', en: 'billing-subscriptions' });
    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    const g = makeGlass(card, { scale: 64, blur: 1.5 });
    const spot = $('.gc-spot', card);
    const flipBtn = $('#flip-btn');
    const BASE = 64;
    let cx = 0, cy = 0, vx = 0, vy = 0, tx = 0, ty = 0;
    let sx = 0.3, sy = 0.2, tsx = 0.3, tsy = 0.2;
    let raf = 0, side = 'front', busy = false;

    $('#glass-mode').innerHTML = ICON.info + '<span></span>';
    $('#glass-mode span').textContent = FULL_GLASS
      ? '当前浏览器支持完整折射：边缘弯曲 + 模糊 + 饱和。'
      : '当前浏览器不支持 SVG 折射，已降级为模糊 + 饱和的毛玻璃；在 Chrome 或 Edge 中可看到完整折射。';

    // 阻尼弹簧：略微滞后跟随，松开后柔和回正
    function frame() {
      vx = (vx + (tx - cx) * 0.08) * 0.8;
      vy = (vy + (ty - cy) * 0.08) * 0.8;
      cx += vx; cy += vy;
      sx += (tsx - sx) * 0.14;
      sy += (tsy - sy) * 0.14;
      const w = card.offsetWidth, h = card.offsetHeight;
      tilt.style.transform = `perspective(900px) rotateX(${cx.toFixed(2)}deg) rotateY(${cy.toFixed(2)}deg)`;
      card.style.setProperty('--ex', (2 - cy * 0.22).toFixed(2) + 'px');
      card.style.setProperty('--ey', (4 + cx * 0.22).toFixed(2) + 'px');
      spot.style.transform = `translate(${(sx * w - w * 0.4).toFixed(1)}px, ${(sy * h - w * 0.4).toFixed(1)}px)`;
      g.setScale(BASE + Math.hypot(cx, cy) * 1.8);
      const still = Math.abs(tx - cx) < 0.02 && Math.abs(ty - cy) < 0.02 && Math.abs(vx) < 0.01 && Math.abs(vy) < 0.01 &&
        Math.abs(tsx - sx) < 0.002 && Math.abs(tsy - sy) < 0.002;
      if (still) {
        raf = 0;
        if (tx === 0 && ty === 0) { tilt.style.transform = ''; card.style.removeProperty('--ex'); card.style.removeProperty('--ey'); }
      } else {
        raf = requestAnimationFrame(frame);
      }
    }
    const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };

    stageEl.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || !mqFine.matches || RM()) return;
      const r = stageEl.getBoundingClientRect();
      const w = card.offsetWidth, h = card.offsetHeight;
      const nx = clamp((e.clientX - (r.left + r.width / 2)) / (w / 2), -1.15, 1.15);
      const ny = clamp((e.clientY - (r.top + r.height / 2)) / (h / 2), -1.15, 1.15);
      tx = clamp(-ny * 14, -14, 14);
      ty = clamp(nx * 14, -14, 14);
      tsx = clamp(0.5 + nx * 0.5, 0, 1);
      tsy = clamp(0.5 + ny * 0.5, 0, 1);
      spot.style.opacity = '.9';
      kick();
    });
    stageEl.addEventListener('pointerleave', () => {
      tx = 0; ty = 0; tsx = 0.3; tsy = 0.2;
      spot.style.opacity = '';
      kick();
    });

    // 触屏：轻按小幅按压缩放
    const syncCoarse = () => tilt.classList.toggle('coarse', !mqFine.matches);
    syncCoarse();
    mqFine.addEventListener('change', syncCoarse);
    card.addEventListener('pointerdown', (e) => {
      if ((e.pointerType === 'mouse' && mqFine.matches) || RM()) return;
      tilt.classList.add('pressed');
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => card.addEventListener(t, () => tilt.classList.remove('pressed')));

    function setSide(s) {
      side = s;
      card.dataset.side = s;
      g.setBlur(s === 'back' ? 9 : 1.5);
      flipBtn.textContent = s === 'back' ? '翻回正面' : '翻到背面';
      card.setAttribute('aria-label', s === 'back' ? '液态玻璃卡背面，按下翻回正面' : '液态玻璃卡正面，按下翻到背面');
    }
    setSide('front');

    async function flip() {
      if (busy) return;
      busy = true;
      const to = side === 'front' ? 'back' : 'front';
      const sgn = to === 'back' ? 1 : -1;
      if (RM()) {
        const a = card.animate([{ opacity: 1 }, { opacity: 0.3 }], { duration: 90, fill: 'forwards' });
        await quiet(a.finished);
        setSide(to);
        a.cancel();
        await quiet(card.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 110 }).finished);
        busy = false;
        return;
      }
      // 转到 90° 时换面，避免 3D 背面与 backdrop-filter 冲突
      const a1 = card.animate([
        { transform: 'perspective(1000px) rotateY(0deg)' },
        { transform: `perspective(1000px) rotateY(${90 * sgn}deg)` }
      ], { duration: 170, easing: EASE_IN, fill: 'forwards' });
      await quiet(a1.finished);
      setSide(to);
      const a2 = card.animate([
        { transform: `perspective(1000px) rotateY(${-90 * sgn}deg)` },
        { transform: 'perspective(1000px) rotateY(0deg)' }
      ], { duration: 420, easing: SPRING });
      a1.cancel();
      await quiet(a2.finished);
      busy = false;
    }
    card.addEventListener('click', flip);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); }
    });
    flipBtn.addEventListener('click', flip);

    const tintSeg = bindSeg($('#tint-seg'), (v) => { root.dataset.tint = v; store.set('bs-tint', v); });
    tintSeg.set(root.dataset.tint || 'clear');

    rmListeners.push(() => {
      cancelAnimationFrame(raf); raf = 0;
      tx = ty = cx = cy = vx = vy = 0;
      tilt.style.transform = '';
      card.style.removeProperty('--ex'); card.style.removeProperty('--ey');
      spot.style.opacity = ''; spot.style.transform = '';
    });

    replays['s-play'] = async () => {
      if (busy) return;
      if (side === 'back') await flip();
      if (!RM() && mqFine.matches) {
        const path = [[-9, 12], [8, -11], [10, 9], [-6, -8], [0, 0]];
        for (const [x, y] of path) {
          tx = x; ty = y;
          tsx = clamp(0.5 + y / 28, 0, 1); tsy = clamp(0.5 - x / 28, 0, 1);
          spot.style.opacity = x || y ? '.9' : '';
          kick();
          await wait(280);
        }
        tsx = 0.3; tsy = 0.2; kick();
      }
      await flip();
      await wait(RM() ? 600 : 1000);
      await flip();
    };
  })();

  /* ============ 3 草稿箱批量确认 ============ */
  (function () {
    const DATA = [
      { id: 'd1', name: '美团外卖', cat: '餐饮', src: '微信支付', amt: 38.5, date: '12/07' },
      { id: 'd2', name: '滴滴出行', cat: '交通', src: '招商银行信用卡', amt: 24, date: '12/07' },
      { id: 'd3', name: '瑞幸咖啡', cat: '餐饮', src: '支付宝', amt: 13.9, date: '12/06' },
      { id: 'd4', name: '京东', cat: '购物', src: '招商银行信用卡', amt: 259, date: '12/06' },
      { id: 'd5', name: '12306', cat: '交通', src: '支付宝', amt: 553, date: '12/05' },
      { id: 'd6', name: '星巴克', cat: '餐饮', src: '微信支付', amt: 36, date: '12/04' }
    ];
    const list = $('#dr-list');
    const allBtn = $('#dr-all');
    const okBtn = $('#dr-confirm');
    const left = $('#dr-left');
    const empty = $('#dr-empty');
    const pill = $('#pill-count');
    const live = $('#dr-live');
    const odo = Odo($('#pill-odo'));
    let count = 0, busy = false, epoch = 0;

    const rowHTML = (d) => `<li class="dr" data-id="${d.id}"><label class="dr-label"><input type="checkbox" class="dr-check"><span class="cbox" aria-hidden="true">${ICON.check}</span><span class="od-field od-fill"><span class="dr-name od-truncate">${d.name}</span><span class="dr-meta od-truncate">${d.cat} · ${d.src}</span></span><span class="od-field dr-right"><span class="dr-amt num od-nowrap">¥${money(d.amt)}</span><span class="dr-date num">${d.date}</span></span></label></li>`;
    const rows = () => $$('.dr', list);
    const checked = () => rows().filter((r) => $('.dr-check', r).checked);

    function update() {
      const n = checked().length, total = rows().length;
      okBtn.textContent = `确认 ${n} 条`;
      okBtn.disabled = busy || n === 0;
      allBtn.disabled = busy || total === 0;
      allBtn.textContent = total > 0 && n === total ? '取消全选' : '全选';
      left.textContent = total ? `${total} 条待确认` : '没有待确认的草稿';
      list.hidden = total === 0;
      empty.hidden = total > 0;
    }
    function reset() {
      epoch++;
      busy = false;
      $$('.fly-chip').forEach((e) => e.remove());
      list.innerHTML = DATA.map(rowHTML).join('');
      count = 0;
      odo.set(0, { instant: true });
      pill.classList.remove('is-ok');
      live.textContent = '';
      update();
    }
    function bump(k) {
      if (RM()) return;
      pill.animate([{ transform: 'scale(1)' }, { transform: `scale(${k})` }, { transform: 'scale(1)' }], { duration: 360, easing: EASE });
    }

    async function confirm() {
      const sel = checked();
      if (busy || !sel.length) return;
      busy = true;
      update();
      const my = epoch;
      const n = sel.length;
      const pr = pill.getBoundingClientRect();
      const px = pr.left + pr.width / 2, py = pr.top + pr.height / 2;

      if (RM()) {
        sel.forEach((r) => r.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }));
        await wait(170); if (my !== epoch) return;
        sel.forEach((r) => r.remove());
        count += n;
        odo.set(count);
        pill.classList.add('is-ok');
        done();
        return;
      }

      sel.forEach((r, i) => {
        const delay = i * 50;
        r.animate([
          { opacity: 1, transform: 'none' },
          { opacity: 0, transform: 'translateY(-12px) scale(.97)' }
        ], { duration: 260, delay, easing: EASE, fill: 'forwards' });
        const amtEl = $('.dr-amt', r);
        const ar = amtEl.getBoundingClientRect();
        const chip = document.createElement('div');
        chip.className = 'fly-chip num';
        chip.setAttribute('aria-hidden', 'true');
        chip.textContent = amtEl.textContent;
        document.body.append(chip);
        const cw = chip.offsetWidth, ch = chip.offsetHeight;
        const x0 = ar.right - cw, y0 = ar.top + ar.height / 2 - ch / 2;
        const x1 = px - cw / 2, y1 = py - ch / 2;
        const mx = (x0 + x1) / 2, my2 = Math.min(y0, y1) - 60;
        const fly = chip.animate([
          { transform: `translate(${x0}px, ${y0}px) scale(1)`, opacity: 0 },
          { transform: `translate(${x0}px, ${y0 - 8}px) scale(1)`, opacity: 1, offset: 0.12 },
          { transform: `translate(${mx}px, ${my2}px) scale(.85)`, opacity: 1, offset: 0.55 },
          { transform: `translate(${x1}px, ${y1}px) scale(.45)`, opacity: 0.2 }
        ], { duration: 620, delay, easing: 'cubic-bezier(.45,0,.25,1)', fill: 'both' });
        fly.finished.then(() => {
          chip.remove();
          if (my !== epoch) return;
          count++;
          odo.set(count);
          pill.classList.add('is-ok');
          bump(1.06);
        }).catch(() => chip.remove());
      });

      await wait((n - 1) * 50 + 660);
      if (my !== epoch) return;
      // 剩余行平滑上移收拢（FLIP）
      const rest = rows().filter((r) => !sel.includes(r));
      const first = rest.map((r) => r.getBoundingClientRect().top);
      sel.forEach((r) => r.remove());
      rest.forEach((r, i) => {
        const dy = first[i] - r.getBoundingClientRect().top;
        if (dy) r.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: D3, easing: EASE });
      });
      bump(1.14);
      done();
    }
    function done() {
      busy = false;
      live.textContent = `已入账 ${count} 条`;
      update();
      if (document.activeElement === okBtn || document.activeElement === document.body) {
        (okBtn.disabled ? $('#dr-reset') : okBtn).focus({ preventScroll: true });
      }
    }

    list.addEventListener('change', update);
    allBtn.addEventListener('click', () => {
      const rs = rows();
      const all = rs.length > 0 && rs.every((r) => $('.dr-check', r).checked);
      rs.forEach((r) => { $('.dr-check', r).checked = !all; });
      update();
    });
    okBtn.addEventListener('click', confirm);
    $('#dr-reset').addEventListener('click', reset);
    reset();

    replays['s-drafts'] = async () => {
      reset();
      const my = epoch;
      await wait(260);
      for (const r of rows().slice(0, 3)) {
        if (my !== epoch) return;
        $('.dr-check', r).checked = true;
        update();
        await wait(RM() ? 0 : 120);
      }
      await wait(360);
      if (my === epoch) confirm();
    };
  })();

  /* ============ 4 统计图表 ============ */
  (function () {
    const CATS = ['居住', '餐饮', '购物', '交通', '订阅', '娱乐'];
    const DATA = {
      '10': { 居住: 3200, 餐饮: 1420, 交通: 980, 购物: 760, 娱乐: 540, 订阅: 465 },
      '11': { 居住: 3200, 购物: 2180, 餐饮: 1160, 交通: 520, 订阅: 486, 娱乐: 410 },
      '12': { 居住: 3200, 餐饮: 1280, 购物: 1120, 交通: 640, 订阅: 486, 娱乐: 320 }
    };
    const total = (m) => CATS.reduce((a, c) => a + DATA[m][c], 0);
    const COLS = [
      { k: '7', v: 5860 }, { k: '8', v: 6240 }, { k: '9', v: 5410 },
      { k: '10', v: total('10') }, { k: '11', v: total('11') }, { k: '12', v: total('12') }
    ];
    const MAXBAR = 3200, MAXCOL = 9000;
    const OP = [1, 0.7, 0.52, 0.4, 0.32, 0.26];
    const bars = $('#bars');
    const colsEl = $('#cols');
    const totalEl = $('#bars-total');
    const title = $('#bars-title');
    let month = '12', shown = false, reorderTimer = 0;

    const rowEls = {};
    CATS.forEach((c) => {
      const r = document.createElement('div');
      r.className = 'bar-row';
      r.setAttribute('role', 'listitem');
      r.innerHTML = `<span class="bar-name">${c}</span><span class="bar-track"><span class="bar-fill" style="display:block"></span></span><span class="bar-amt num">¥0</span>`;
      bars.append(r);
      rowEls[c] = { r, fill: $('.bar-fill', r), amt: $('.bar-amt', r) };
    });
    const colEls = COLS.map((c, i) => {
      const el = document.createElement('div');
      el.className = 'col';
      el.setAttribute('role', 'listitem');
      el.innerHTML = `<span class="col-track"><span class="col-fill"></span><span class="col-fill hl"></span></span><span class="col-m">${c.k} 月</span><span class="vh">支出 ¥${money(c.v, 0)}</span>`;
      colsEl.append(el);
      const fills = $$('.col-fill', el);
      fills.forEach((f) => { f.style.transitionDelay = `${i * 50}ms, 0ms`; });
      return { el, c, fills };
    });

    function render(m, fromZero) {
      const d = DATA[m];
      const sorted = CATS.slice().sort((a, b) => d[b] - d[a]);
      title.textContent = `${m} 月分类支出`;
      if (fromZero) {
        CATS.forEach((c) => {
          const o = rowEls[c];
          o.fill.style.transition = 'none';
          o.r.style.transition = 'none';
          o.fill.style.transform = 'translateX(-100%)';
          o.amt._v = 0;
          o.amt.textContent = '¥0';
        });
        colEls.forEach((o) => o.fills.forEach((f) => { f.style.transition = 'none'; f.style.transform = 'translateY(100%)'; }));
        totalEl._v = 0;
        sorted.forEach((c, rank) => { rowEls[c].r.style.transform = `translateY(calc(${rank} * var(--rowh)))`; });
        void bars.offsetWidth;
        CATS.forEach((c) => { rowEls[c].fill.style.transition = ''; rowEls[c].r.style.transition = ''; });
        colEls.forEach((o) => o.fills.forEach((f) => { f.style.transition = ''; }));
      }
      sorted.forEach((c, rank) => {
        const o = rowEls[c];
        o.r.style.transform = `translateY(calc(${rank} * var(--rowh)))`;
        o.fill.style.transform = `translateX(${((d[c] / MAXBAR) - 1) * 100}%)`;
        o.fill.style.opacity = OP[rank];
        tween(o.amt, d[c]);
      });
      tween(totalEl, total(m));
      colEls.forEach((o) => {
        o.fills.forEach((f) => { f.style.transform = `translateY(${(1 - o.c.v / MAXCOL) * 100}%)`; });
        o.el.classList.toggle('on', o.c.k === m);
      });
      // 换位动画结束后再按名次调整 DOM 顺序，便于读屏按序读取
      clearTimeout(reorderTimer);
      reorderTimer = setTimeout(() => sorted.forEach((c) => bars.append(rowEls[c].r)), 700);
    }

    // 初始：全部归零，等待进入视口
    render('12', true);
    CATS.forEach((c) => {
      const o = rowEls[c];
      o.fill.style.transition = 'none';
      o.fill.style.transform = 'translateX(-100%)';
      cancelAnimationFrame(o.amt._raf);
      o.amt._v = 0; o.amt.textContent = '¥0';
    });
    colEls.forEach((o) => o.fills.forEach((f) => { f.style.transition = 'none'; f.style.transform = 'translateY(100%)'; }));
    cancelAnimationFrame(totalEl._raf);
    totalEl._v = 0; totalEl.textContent = '¥0';

    const panel = $('#s-charts .panel');
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((es) => {
        es.forEach((e) => {
          if (e.isIntersecting && !shown) { shown = true; render(month, true); io.disconnect(); }
        });
      }, { threshold: 0.3 });
      io.observe(panel);
    } else {
      shown = true; render(month, true);
    }
    bindSeg($('#month-seg'), (v) => {
      month = v;
      render(v, !shown);
      shown = true;
    });
    replays['s-charts'] = () => { shown = true; render(month, true); };
  })();

  /* ============ 5 小票逐行打印 ============ */
  (function () {
    const LINES = [
      ['12/01', '盒马鲜生', 86.4], ['12/02', '美团外卖', 42], ['12/03', '中国移动', 58],
      ['12/04', '星巴克', 36], ['12/05', '12306', 553], ['12/06', '京东', 259], ['12/07', '滴滴出行', 24]
    ];
    const btn = $('#print-btn');
    const led = $('#led');
    const paper = $('#paper');
    const lines = $('#r-lines');
    const emptyEl = $('#receipt-empty');
    const stats = $$('#r-stats .r-stat');
    const odos = stats.map((s) => {
      const el = $('.odo', s);
      const o = Odo(el);
      o.target = +el.dataset.odo;
      o.set(0, { instant: true });
      return o;
    });
    let gen = 0;

    function lineEl(l) {
      const li = document.createElement('li');
      li.className = 'r-line';
      li.innerHTML = `<span class="r-date num">${l[0]}</span><span class="od-truncate">${l[1]}</span><span class="r-amt num od-nowrap">¥${money(l[2])}</span>`;
      return li;
    }
    function doneEl() {
      const li = document.createElement('li');
      li.className = 'r-done';
      li.textContent = `解析完成 · 共 ${LINES.length} 条`;
      return li;
    }
    function dimStats() {
      stats.forEach((s) => { s.getAnimations().forEach((a) => a.cancel()); s.style.opacity = '.35'; });
      odos.forEach((o) => o.set(0, { instant: true }));
    }
    function end() {
      btn.disabled = false;
      btn.textContent = '重新解析';
      led.classList.remove('on');
    }
    dimStats();

    async function print() {
      const my = ++gen;
      const alive = () => my === gen;
      btn.disabled = true;
      btn.textContent = '解析中…';
      led.classList.add('on');
      emptyEl.hidden = true;
      paper.hidden = false;
      paper.getAnimations().forEach((a) => a.cancel());
      lines.textContent = '';
      dimStats();

      if (RM()) {
        LINES.forEach((l) => lines.prepend(lineEl(l)));
        lines.prepend(doneEl());
        paper.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
        await wait(220); if (!alive()) return;
        stats.forEach((s) => { s.style.opacity = ''; });
        odos.forEach((o) => o.set(o.target));
        end();
        return;
      }

      // 纸条从出票口吐出；新打印的行出现在出票口下方，整条纸向下推出
      paper.animate([{ transform: 'translateY(-100%)' }, { transform: 'none' }], { duration: 420, easing: EASE });
      await wait(460); if (!alive()) return;
      for (const l of [...LINES, null]) {
        const li = l ? lineEl(l) : doneEl();
        lines.prepend(li);
        const h = li.offsetHeight;
        paper.animate([{ transform: `translateY(${-h}px)` }, { transform: 'none' }], { duration: 280, easing: EASE });
        li.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 60, easing: 'ease-out', fill: 'backwards' });
        await wait(l ? 300 : 360); if (!alive()) return;
      }
      for (let i = 0; i < stats.length; i++) {
        stats[i].style.opacity = '';
        stats[i].animate([{ opacity: 0.35, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: D3, easing: EASE });
        odos[i].set(odos[i].target);
        await wait(180); if (!alive()) return;
      }
      end();
    }
    btn.addEventListener('click', print);
    replays['s-receipt'] = print;
  })();

  /* ============ 6 订阅期次时间线 ============ */
  (function () {
    const P = [
      { n: 1, date: '09/15', st: 'done' }, { n: 2, date: '10/15', st: 'done' }, { n: 3, date: '11/15', st: 'skipped' },
      { n: 4, date: '12/15', st: 'today' }, { n: 5, date: '01/15', st: 'future' }, { n: 6, date: '02/15', st: 'future' }
    ];
    const LABEL = { done: ['已记账', ICON.checkCircle], skipped: ['已跳过', ICON.skip], today: ['今天扣费', ICON.clock], future: ['未到期', ICON.calendar] };
    const tl = $('#tl');
    tl.innerHTML = P.map((p) => {
      const [lab, ic] = LABEL[p.st];
      const inner = `<span class="pc-n">第 ${p.n} 期</span><span class="pc-date num">${p.date}</span><span class="pc-amt num">$20.00</span><span class="pc-st">${ic}<span>${lab}</span></span>`;
      const front = p.st === 'future'
        ? `<button type="button" class="pc-front" aria-label="第 ${p.n} 期 ${p.date}，未到期，按下跳过本期">${inner}</button>`
        : `<div class="pc-front">${inner}</div>`;
      const back = p.st === 'future'
        ? `<div class="pc-back" hidden><div class="stamp">已跳过</div><button type="button" class="btn btn-plain pc-undo" aria-label="撤销跳过第 ${p.n} 期">撤销</button></div>`
        : '';
      const ring = p.st === 'today' ? '<span class="pc-ring"></span>' : '';
      return `<li class="pc" data-st="${p.st}"><div class="pc-node" aria-hidden="true"><span class="pc-line"></span><span class="pc-dot">${ring}</span></div><div class="pc-card">${front}${back}</div></li>`;
    }).join('');
    const cells = $$('.pc', tl);
    const ring = $('.pc-ring', tl);
    const todayIdx = P.findIndex((p) => p.st === 'today');
    cells.forEach((c) => { c.style.opacity = '.3'; });

    function light() {
      cells.forEach((c) => { c.getAnimations().forEach((a) => a.cancel()); c.style.opacity = ''; });
      if (RM()) {
        cells.forEach((c) => c.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 200 }));
        return;
      }
      cells.forEach((c, i) => c.animate([
        { opacity: 0.25, transform: 'translateY(6px) scale(.97)' },
        { opacity: 1, transform: 'none' }
      ], { duration: 400, delay: i * 90, easing: EASE, fill: 'backwards' }));
      if (ring) ring.animate([{ opacity: 0.9, transform: 'scale(.6)' }, { opacity: 0, transform: 'scale(1.7)' }],
        { duration: 900, delay: todayIdx * 90 + 280, easing: EASE, iterations: 2 });
    }

    function swap(li, toBack) {
      $('.pc-front', li).hidden = toBack;
      $('.pc-back', li).hidden = !toBack;
      if (toBack) li.dataset.user = 'skipped'; else delete li.dataset.user;
    }
    async function flipCell(li, toBack) {
      if (li._busy) return;
      li._busy = true;
      const card = $('.pc-card', li);
      const stamp = $('.stamp', li);
      if (RM()) {
        swap(li, toBack);
        card.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 180 });
      } else {
        const s = toBack ? 1 : -1;
        const a = card.animate([
          { transform: 'perspective(700px) rotateY(0deg)' },
          { transform: `perspective(700px) rotateY(${90 * s}deg)` }
        ], { duration: 160, easing: EASE_IN, fill: 'forwards' });
        await quiet(a.finished);
        swap(li, toBack);
        const b = card.animate([
          { transform: `perspective(700px) rotateY(${-90 * s}deg)` },
          { transform: 'perspective(700px) rotateY(0deg)' }
        ], { duration: 300, easing: EASE });
        a.cancel();
        if (toBack) {
          // 印章略带旋转、弹性落下
          stamp.animate([
            { opacity: 0, transform: 'scale(1.9) rotate(-34deg)' },
            { opacity: 1, transform: 'scale(1) rotate(-12deg)' }
          ], { duration: 460, delay: 160, easing: SPRING, fill: 'backwards' });
        }
        await quiet(b.finished);
      }
      (toBack ? $('.pc-undo', li) : $('.pc-front', li)).focus({ preventScroll: true });
      li._busy = false;
    }
    tl.addEventListener('click', (e) => {
      const f = e.target.closest('button.pc-front');
      if (f) { flipCell(f.closest('.pc'), true); return; }
      const u = e.target.closest('.pc-undo');
      if (u) flipCell(u.closest('.pc'), false);
    });

    let shown = false;
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((es) => {
        es.forEach((e) => { if (e.isIntersecting && !shown) { shown = true; light(); io.disconnect(); } });
      }, { threshold: 0.35 });
      io.observe(tl);
    } else {
      shown = true; light();
    }
    replays['s-periods'] = () => {
      shown = true;
      cells.forEach((li) => { if (li.dataset.user) swap(li, false); });
      light();
    };
  })();

  /* ============ 7 记一笔 ============ */
  (function () {
    const card = createGlass($('#mini-slot'), { name: '招商银行信用卡', en: '来源账户' });
    makeGlass(card, { scale: 40, blur: 1.5 });
    const nameEl = $('.gc-name', card);
    const sweep = $('.gc-sweep', card);
    const amt = $('#qa-amount');
    const wrap = $('#amt-wrap');
    const err = $('#qa-err');
    const errText = $('#qa-err-text');
    const save = $('#qa-save');
    const src = $('#qa-src');
    const toast = $('#qa-toast');
    const recent = $('#recent');
    const recentEmpty = $('#recent-empty');
    let cat = '餐饮', toastTimer = 0, swipeAnims = [];
    bindSeg($('#cat-seg'), (v) => { cat = v; });

    src.addEventListener('change', () => {
      nameEl.getAnimations().forEach((a) => a.cancel());
      if (RM()) { nameEl.textContent = src.value; return; }
      const a = nameEl.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' });
      a.finished.then(() => {
        nameEl.textContent = src.value;
        a.cancel();
        nameEl.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: D2, easing: EASE });
      }).catch(() => { nameEl.textContent = src.value; });
    });

    const parse = () => {
      const v = amt.value.trim().replace(/[,，\s¥]/g, '');
      if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
      const n = parseFloat(v);
      return n > 0 ? n : null;
    };
    const errMsg = () => amt.value.trim()
      ? '金额格式不对：只填数字，最多两位小数，例如 36.50'
      : '请先填写金额，例如 36.50';
    function showErr(msg) { errText.textContent = msg; err.hidden = false; wrap.classList.add('err'); amt.setAttribute('aria-invalid', 'true'); }
    function clearErr() { err.hidden = true; wrap.classList.remove('err'); amt.removeAttribute('aria-invalid'); }

    function swipe() {
      swipeAnims.forEach((a) => a.cancel());
      if (RM()) {
        swipeAnims = [card.animate([{ opacity: 0.6 }, { opacity: 1 }], { duration: 160 })];
        return;
      }
      swipeAnims = [
        card.animate([
          { transform: 'none' },
          { transform: 'translateX(72px) rotate(1.5deg)', offset: 0.42 },
          { transform: 'none' }
        ], { duration: 300, easing: EASE }),
        sweep.animate([
          { transform: 'translateX(-160%) skewX(-18deg)', opacity: 0 },
          { opacity: 1, offset: 0.25 },
          { transform: 'translateX(330%) skewX(-18deg)', opacity: 0 }
        ], { duration: 300, easing: 'ease-out' })
      ];
    }
    function showToast(text) {
      clearTimeout(toastTimer);
      toast.getAnimations().forEach((a) => a.cancel());
      toast.innerHTML = ICON.checkCircle + '<span></span>';
      toast.lastChild.textContent = text;
      if (!RM()) toast.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: D2, easing: EASE });
      toastTimer = setTimeout(() => {
        const a = toast.animate([{ opacity: 1 }, { opacity: 0 }], { duration: RM() ? 120 : D2, fill: 'forwards' });
        a.finished.then(() => { toast.textContent = ''; a.cancel(); }).catch(() => {});
      }, 2400);
    }
    function addRecent(n) {
      recentEmpty.hidden = true;
      const now = new Date();
      const hm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
      const li = document.createElement('li');
      li.innerHTML = '<span class="od-field od-fill"><span class="r-amt2 num"></span><span class="r-meta od-truncate"></span></span><span class="r-meta num"></span>';
      $('.r-amt2', li).textContent = '¥' + money(n);
      $('.od-field .r-meta', li).textContent = `${cat} · ${src.value}`;
      li.lastChild.textContent = hm;
      recent.prepend(li);
      while (recent.children.length > 3) recent.lastElementChild.remove();
      if (!RM()) li.animate([{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: D2, easing: EASE });
    }
    function doSave() {
      const n = parse();
      if (n === null) { showErr(errMsg()); amt.focus(); return; }
      clearErr();
      swipe();
      showToast(`已记一笔 ¥${money(n)} · ${cat}`);
      addRecent(n);
      amt.value = '';
      amt.focus({ preventScroll: true });
    }

    amt.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSave(); } });
    amt.addEventListener('blur', (e) => {
      if (e.relatedTarget === save) return;
      if (amt.value.trim() && parse() === null) showErr(errMsg());
    });
    amt.addEventListener('input', () => { if (!err.hidden && parse() !== null) clearErr(); });
    save.addEventListener('click', doSave);
    replays['s-quick'] = swipe;
  })();

  spy();
})();
