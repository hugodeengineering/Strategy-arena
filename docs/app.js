/* Strategy Arena dashboard. Reads data/state.json (written by the engine) and refreshes itself. */
(() => {
  'use strict';
  const DATA_URL = 'data/state.json';
  const REFRESH_MS = 60_000;
  // 8 categorical hues; a 9th series uses a neutral ink with a dashed line (secondary encoding), never a generated hue.
  const COLORS = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7', '--s8', '--s9'];

  let state = null;
  let route = (location.hash || '#overview').slice(1);
  const ui = { range: {}, tradeLimit: {} };

  // ---------- helpers ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const svg = (tag, attrs) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    return el;
  };
  const cssVar = (name) => getComputedStyle(document.querySelector('.viz-root')).getPropertyValue(name).trim();
  // Series 9 and 10 share the neutral ink: one dashed, one solid.
  const colorVar = (id) => COLORS[Math.min(state.meta.order.indexOf(id), 8)];
  const colorOf = (id) => `var(${colorVar(id)})`;
  const isDashed = (id) => state.meta.order.indexOf(id) === 8;
  const money = (x, cents = Math.abs(x) < 1000) =>
    (x < 0 ? '-' : '') + '$' + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
  const signedMoney = (x) => (x > 0 ? '+' : x < 0 ? '−' : '') + money(Math.abs(x), true);
  const pct = (x, d = 2) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x * 100).toFixed(d) + '%';
  const tone = (x) => (x > 0.005 ? 'up' : x < -0.005 ? 'down' : '');
  const arrow = (x) => (x > 0.005 ? '▲ ' : x < -0.005 ? '▼ ' : '');
  const delta = (x, text) => h('span', { class: tone(x) }, arrow(x), text);
  const ago = (iso) => {
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const hr = Math.round(m / 60);
    return hr < 48 ? `${hr} hr ago` : `${Math.round(hr / 24)} days ago`;
  };
  const when = (iso) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  const shortDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const profiles = () => state.meta.order.map((id) => state.profiles[id]);

  // ---------- tooltip ----------
  const tip = document.getElementById('tooltip');
  function showTip(evt, title, rows) {
    tip.replaceChildren(h('div', { class: 'tt-title' }, title),
      ...rows.map((r) => h('div', { class: 'tt-row' },
        h('span', null, h('i', { style: `border-top-color:${r.color};${r.dashed ? 'border-top-style:dashed' : ''}` }), r.name),
        h('b', null, r.value))));
    tip.hidden = false;
    const { innerWidth: W } = window;
    const r = tip.getBoundingClientRect();
    let x = evt.clientX + 16;
    if (x + r.width > W - 8) x = evt.clientX - r.width - 16;
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${Math.max(8, evt.clientY - r.height / 2)}px`;
  }
  const hideTip = () => { tip.hidden = true; };

  // ---------- line chart ----------
  function niceTicks(min, max, count = 5) {
    const span = max - min || Math.abs(max) || 1;
    const raw = span / count;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || raw;
    const lo = Math.floor(min / step) * step;
    const hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
    return ticks;
  }

  function lineChart({ labels, series, format, height = 260, includeZero = false, endLabels = false, tipTitle = (l) => l }) {
    const wrap = h('div', { class: 'chart' });
    requestAnimationFrame(() => draw());
    function draw() {
      const W = Math.max(320, wrap.clientWidth || 700);
      const H = height;
      const m = { l: 56, r: endLabels ? 120 : 14, t: 10, b: 26 };
      const pw = W - m.l - m.r;
      const ph = H - m.t - m.b;
      const vals = series.flatMap((s) => s.values).filter((v) => v !== null && Number.isFinite(v));
      if (!vals.length) { wrap.replaceChildren(h('div', { class: 'empty' }, 'Not enough data yet.')); return; }
      let lo = Math.min(...vals), hi = Math.max(...vals);
      if (includeZero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
      const pad = (hi - lo || Math.abs(hi) || 1) * 0.08;
      const ticks = niceTicks(lo - pad, hi + pad);
      const y0 = ticks[0], y1 = ticks[ticks.length - 1];
      const n = labels.length;
      const X = (i) => m.l + (n === 1 ? pw / 2 : (i * pw) / (n - 1));
      const Y = (v) => m.t + ph - ((v - y0) / (y1 - y0)) * ph;

      const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': series.map((s) => s.name).join(', ') + ' chart' });
      for (const t of ticks) {
        root.append(svg('line', { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t), stroke: t === 0 && includeZero ? cssVar('--axis') : cssVar('--grid'), 'stroke-width': 1 }));
        const tx = svg('text', { x: m.l - 8, y: Y(t) + 4, 'text-anchor': 'end' });
        tx.textContent = format(t, true);
        root.append(tx);
      }
      const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(pw / 90))));
      labels.forEach((l, i) => {
        if (i % every !== 0 && i !== n - 1) return;
        if (i !== n - 1 && n - 1 - i < every * 0.6) return;
        const tx = svg('text', { x: X(i), y: H - 6, 'text-anchor': n === 1 ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle' });
        tx.textContent = l;
        root.append(tx);
      });

      for (const s of series) {
        let d = '';
        let pen = false;
        s.values.forEach((v, i) => {
          if (v === null || !Number.isFinite(v)) { pen = false; return; }
          d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`;
          pen = true;
        });
        const color = s.colorValue;
        root.append(svg('path', { d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-dasharray': s.dashed ? '5 4' : 'none' }));
        const lastI = s.values.map((v, i) => (v !== null ? i : -1)).filter((i) => i >= 0).pop();
        if (lastI !== undefined && (n === 1 || !s.dashed)) {
          root.append(svg('circle', { cx: X(lastI), cy: Y(s.values[lastI]), r: 4, fill: color, stroke: cssVar('--surface-1'), 'stroke-width': 2 }));
        }
      }

      if (endLabels) {
        const items = series.map((s) => {
          const i = s.values.map((v, k) => (v !== null ? k : -1)).filter((k) => k >= 0).pop();
          return i === undefined ? null : { s, y: Y(s.values[i]) + 4, x: X(i) };
        }).filter(Boolean).sort((a, b) => a.y - b.y);
        for (let k = 1; k < items.length; k++) if (items[k].y - items[k - 1].y < 14) items[k].y = items[k - 1].y + 14;
        for (const it of items) {
          const tx = svg('text', { x: W - m.r + 10, y: it.y, style: 'fill:var(--text-primary)' });
          tx.textContent = `${it.s.name} ${format(it.s.values[it.s.values.length - 1] ?? 0)}`;
          root.append(tx);
        }
      }

      // crosshair + tooltip
      const hair = svg('line', { y1: m.t, y2: m.t + ph, stroke: cssVar('--axis'), 'stroke-width': 1, visibility: 'hidden' });
      const dots = series.map((s) => svg('circle', { r: 4, fill: s.colorValue, stroke: cssVar('--surface-1'), 'stroke-width': 2, visibility: 'hidden' }));
      root.append(hair, ...dots);
      const hit = svg('rect', { x: m.l - 10, y: 0, width: pw + 20, height: H, fill: 'transparent', tabindex: 0 });
      let cur = n - 1;
      const at = (i, evt) => {
        cur = Math.max(0, Math.min(n - 1, i));
        hair.setAttribute('x1', X(cur)); hair.setAttribute('x2', X(cur)); hair.setAttribute('visibility', 'visible');
        const rows = [];
        series.forEach((s, k) => {
          const v = s.values[cur];
          if (v === null || v === undefined) { dots[k].setAttribute('visibility', 'hidden'); return; }
          dots[k].setAttribute('cx', X(cur)); dots[k].setAttribute('cy', Y(v)); dots[k].setAttribute('visibility', 'visible');
          rows.push({ name: s.name, color: s.colorValue, dashed: s.dashed, value: format(v), v });
        });
        rows.sort((a, b) => b.v - a.v);
        const box = hit.getBoundingClientRect();
        const e = evt || { clientX: box.left + ((X(cur) - m.l + 10) / (pw + 20)) * box.width, clientY: box.top + box.height / 2 };
        showTip(e, tipTitle(labels[cur]), rows);
      };
      const clear = () => { hair.setAttribute('visibility', 'hidden'); dots.forEach((d) => d.setAttribute('visibility', 'hidden')); hideTip(); };
      hit.addEventListener('pointermove', (evt) => {
        const box = root.getBoundingClientRect();
        const x = ((evt.clientX - box.left) / box.width) * W;
        at(n === 1 ? 0 : Math.round(((x - m.l) / pw) * (n - 1)), evt);
      });
      hit.addEventListener('pointerleave', clear);
      hit.addEventListener('blur', clear);
      hit.addEventListener('focus', () => at(cur));
      hit.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft') { at(cur - 1); e.preventDefault(); }
        if (e.key === 'ArrowRight') { at(cur + 1); e.preventDefault(); }
      });
      root.append(hit);
      wrap.replaceChildren(root);
    }
    wrap._redraw = draw;
    return wrap;
  }
  window.addEventListener('resize', () => document.querySelectorAll('.chart').forEach((c) => c._redraw && c._redraw()));

  // ---------- header + tabs ----------
  function renderStatus() {
    const meta = state.meta;
    const open = meta.market?.isOpen;
    const today = (meta.lastRunET || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    const daysToDeposit = Math.max(0, Math.round((new Date(meta.nextDepositDate + 'T12:00:00') - new Date(today + 'T12:00:00')) / 86400000));
    const day = profiles()[0]?.stats?.daysRunning || 1;
    document.getElementById('subtitle').textContent =
      `${['Zero','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve'][meta.order.length] || meta.order.length} investing personalities. $${meta.depositAmount.toLocaleString()} every ${meta.depositEveryDays} days each. Real market data. Started ${shortDate(meta.startDate)}.`;
    document.getElementById('status').replaceChildren(
      h('span', { class: 'pill' }, h('span', { class: 'dot' + (open ? ' open' : '') }), open ? 'Market open' : 'Market closed'),
      h('span', { class: 'pill', title: meta.lastRun }, `Updated ${ago(meta.lastRun)}`),
      h('span', { class: 'pill' }, `Day ${day}`),
      h('span', { class: 'pill' }, daysToDeposit === 0 ? 'Deposit day' : `Next deposit in ${daysToDeposit} day${daysToDeposit === 1 ? '' : 's'}`),
      meta.mock ? h('span', { class: 'pill', style: 'background:var(--warn-bg)' }, '⚠ Mock data') : null,
    );
  }

  function renderTabs() {
    const mk = (id, label, extra) => h('button', {
      class: 'tab', role: 'tab', 'aria-selected': String(route === id),
      onclick: () => { location.hash = id; },
    }, extra?.key, label, extra?.chg);
    document.getElementById('tabs').replaceChildren(
      mk('overview', 'Overview'),
      ...profiles().map((p) => mk(p.id, p.info?.short || p.id, {
        key: h('span', { class: 'key' + (isDashed(p.id) ? ' dashed' : ''), style: `background:${colorOf(p.id)}` }),
        chg: p.contributed ? h('span', { class: 'chg ' + tone(p.stats.plPct) }, pct(p.stats.plPct, 1)) : null,
      })),
    );
    const sel = document.querySelector('.tab[aria-selected="true"]');
    const bar = document.getElementById('tabs');
    if (sel && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = sel.offsetLeft - bar.clientWidth / 2 + sel.clientWidth / 2;
  }

  // ---------- overview ----------
  function renderOverview() {
    const ps = profiles();
    const ranked = [...ps].sort((a, b) => b.stats.plPct - a.stats.plPct);
    const index = state.profiles.index;
    const beating = ps.filter((p) => p.id !== 'index' && p.stats.plPct > index.stats.plPct).length;
    const leader = ranked[0];
    const last = ranked[ranked.length - 1];

    const tiles = h('div', { class: 'tiles' },
      tile('Each bot has put in', money(index.contributed, false), `${index.deposits.length} deposit${index.deposits.length === 1 ? '' : 's'} so far`),
      tile('Leader', leader.info.short, delta(leader.stats.plPct, `${pct(leader.stats.plPct)} all time`)),
      tile('Last place', last.info.short, delta(last.stats.plPct, `${pct(last.stats.plPct)} all time`)),
      tile('Beating the index', `${beating} of ${ps.length - 1}`, `Index Fund is at ${pct(index.stats.plPct)}`),
    );

    const dates = index.history.map((x) => x.d);
    const chart = lineChart({
      labels: dates.map(shortDate),
      tipTitle: (l) => l,
      series: ps.map((p) => {
        const by = Object.fromEntries(p.history.map((x) => [x.d, x.c ? (x.v - x.c) / x.c : null]));
        return { name: p.info.short, colorValue: cssVar(colorVar(p.id)), dashed: isDashed(p.id), values: dates.map((d) => by[d] ?? null) };
      }),
      format: (v, axis) => (axis ? `${(v * 100).toFixed(1)}%` : pct(v)),
      includeZero: true,
      height: 300,
    });
    const legend = h('div', { class: 'legend' }, ps.map((p) => h('span', null, h('i', { class: isDashed(p.id) ? 'dashed' : null, style: `border-top-color:${colorOf(p.id)}` }), p.info.short)));

    const board = h('table', null,
      h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Bot'), h('th', { class: 'num' }, 'Value'), h('th', { class: 'num' }, 'Put in'),
        h('th', { class: 'num' }, 'All-time P/L'), h('th', { class: 'num', title: 'Time-weighted return: ignores the timing of deposits' }, 'TWR'), h('th', { class: 'num', title: 'Worst drop from a peak' }, 'Max drop'), h('th', { class: 'num' }, 'Last 2 weeks'), h('th', { class: 'num' }, 'Today'), h('th', { class: 'num' }, 'Trades'))),
      h('tbody', null, ranked.map((p, i) => h('tr', { class: 'rowlink', onclick: () => { location.hash = p.id; } },
        h('td', { class: 'num muted' }, i + 1),
        h('td', null, h('span', { class: 'key' + (isDashed(p.id) ? ' dashed' : ''), style: `display:inline-block;width:12px;height:3px;border-radius:2px;margin-right:8px;vertical-align:middle;background:${colorOf(p.id)}` }),
          h('strong', null, p.info.name), h('div', { class: 'muted', style: 'font-size:12px' }, p.info.tagline)),
        h('td', { class: 'num' }, money(p.stats.value, false)),
        h('td', { class: 'num muted' }, money(p.contributed, false)),
        h('td', { class: 'num' }, delta(p.stats.pl, signedMoney(p.stats.pl)), h('div', { class: tone(p.stats.plPct), style: 'font-size:12px' }, pct(p.stats.plPct))),
        h('td', { class: 'num ' + tone(p.stats.twr || 0) }, pct(p.stats.twr || 0)),
        h('td', { class: 'num muted' }, p.stats.maxDrawdown ? pct(p.stats.maxDrawdown, 1) : '0.0%'),
        h('td', { class: 'num' }, delta(p.stats.twoWeekPL, signedMoney(p.stats.twoWeekPL)), h('div', { class: tone(p.stats.twoWeekPct), style: 'font-size:12px' }, pct(p.stats.twoWeekPct))),
        h('td', { class: 'num' }, delta(p.stats.todayPL, signedMoney(p.stats.todayPL))),
        h('td', { class: 'num muted' }, p.tradeCount))))
    );

    return h('div', null, tiles,
      h('div', { class: 'card' },
        h('div', { class: 'chart-head' }, h('h3', { style: 'margin:0' }, 'All-time return on money put in')),
        chart, legend),
      h('div', { class: 'card', style: 'margin-top:16px' }, h('h3', null, 'Leaderboard'), h('div', { class: 'table-wrap' }, board),
        h('p', { class: 'muted', style: 'font-size:13px;margin:10px 0 0' }, 'All-time P/L % = (value − money deposited) ÷ money deposited. TWR (time-weighted return) removes the effect of deposit timing, so it is the fairest skill comparison. Max drop = worst fall from a peak. "Last 2 weeks" excludes new deposits.')),
    );
  }

  function tile(label, value, note, valueClass = '') {
    return h('div', { class: 'tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value ' + valueClass }, value), note ? h('div', { class: 'note' }, note) : null);
  }

  // ---------- profile ----------
  function renderProfile(id) {
    const p = state.profiles[id];
    if (!p) return h('div', { class: 'empty' }, 'Unknown profile.');
    const s = p.stats;
    const color = colorOf(id);
    const d = p.display || {};

    const head = h('div', { class: 'profile-head' },
      h('div', null, h('h2', null, h('span', { class: 'key' + (isDashed(id) ? ' dashed' : ''), style: `background:${color}` }), p.info.name), h('p', { class: 'sub', style: 'margin:0' }, p.info.tagline)),
      headBadge(id, d));

    const tiles = h('div', { class: 'tiles' },
      tile('Portfolio value', money(s.value, false), `${money(p.contributed, false)} put in`),
      tile('All-time', delta(s.pl, signedMoney(s.pl)), h('span', { class: tone(s.plPct) }, pct(s.plPct))),
      tile('Last 2 weeks', delta(s.twoWeekPL, signedMoney(s.twoWeekPL)), h('span', { class: tone(s.twoWeekPct) }, pct(s.twoWeekPct) + ' (excl. deposits)')),
      tile('Today', delta(s.todayPL, signedMoney(s.todayPL)), `Realized ${signedMoney(s.realizedPL)} all time`),
      tile('Cash', money(s.cash, true), s.value ? `${((s.cash / s.value) * 100).toFixed(0)}% of portfolio` : ''),
    );

    const range = ui.range[id] || 'all';
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Chart range' },
      ['today', 'all'].map((r) => h('button', { 'aria-pressed': String(range === r), onclick: () => { ui.range[id] = r; render(); } }, r === 'today' ? 'Today' : 'All time')));
    const seriesColor = cssVar(colorVar(id));
    let chart;
    let dataRows;
    if (range === 'today') {
      const pts = p.intraday?.points || [];
      chart = lineChart({ labels: pts.map((x) => x.t), series: [{ name: 'Value', colorValue: seriesColor, values: pts.map((x) => x.v) }], format: (v) => money(v, false), tipTitle: (l) => `${l} ET` });
      dataRows = pts.map((x) => [x.t + ' ET', money(x.v, true)]);
    } else {
      chart = lineChart({
        labels: p.history.map((x) => shortDate(x.d)),
        series: [
          { name: 'Portfolio value', colorValue: seriesColor, values: p.history.map((x) => x.v) },
          { name: 'Money put in', colorValue: cssVar('--contrib'), dashed: true, values: p.history.map((x) => x.c) },
        ],
        format: (v) => money(v, false), endLabels: true,
      });
      dataRows = p.history.map((x) => [x.d, money(x.v, true), money(x.c, false), pct(x.c ? (x.v - x.c) / x.c : 0)]);
    }
    const chartCard = h('div', { class: 'card' },
      h('div', { class: 'chart-head' }, h('h3', { style: 'margin:0' }, range === 'today' ? 'Value today' : 'Value vs. money put in'), seg),
      chart,
      range === 'all' ? h('div', { class: 'legend' }, h('span', null, h('i', { style: `border-top-color:${color}` }), 'Portfolio value'), h('span', null, h('i', { class: 'dashed', style: 'border-top-color:var(--contrib)' }), 'Money put in')) : null,
      h('details', { class: 'data' }, h('summary', null, 'Show data table'),
        h('div', { class: 'table-wrap' }, h('table', null,
          h('thead', null, h('tr', null, (range === 'today' ? ['Time', 'Value'] : ['Date', 'Value', 'Put in', 'Return']).map((c, i) => h('th', { class: i ? 'num' : '' }, c)))),
          h('tbody', null, [...dataRows].reverse().map((r) => h('tr', null, r.map((c, i) => h('td', { class: i ? 'num' : '' }, c))))))))
    );

    const brain = h('div', { class: 'card' }, h('h3', null, 'How this bot thinks'),
      h('ul', { class: 'plain' }, (p.info.strategy || []).map((x) => h('li', null, x))),
      h('div', { class: 'lesson' }, h('strong', null, 'What to watch for: '), p.info.lesson));

    const errors = p.errors?.length && (Date.now() - new Date(p.errors[0].ts)) < 2 * 86400000
      ? h('div', { class: 'banner' }, h('strong', null, '⚠ Last error: '), p.errors[0].message, h('span', { class: 'muted' }, ` (${ago(p.errors[0].ts)})`)) : null;

    const risk = h('div', { class: 'tiles' },
      tile('Time-weighted return', h('span', { class: tone(s.twr || 0) }, pct(s.twr || 0)), 'Return ignoring deposit timing'),
      tile('Worst drop from peak', pct(s.maxDrawdown || 0, 1), 'How bad the worst stretch felt'),
      tile('Volatility', s.volatility !== null && s.volatility !== undefined ? `${(s.volatility * 100).toFixed(1)}%` : '—', 'Annualized swing size'),
      tile('Trading costs paid', money(s.slippagePaid || 0, true), `${p.tradeCount} trades so far`));
    return h('div', null, head, errors, tiles, risk,
      h('div', { class: 'grid cols-2' }, chartCard, brain),
      extraPanel(id, p, d),
      h('div', { class: 'grid cols-2', style: 'margin-top:16px' }, holdingsCard(p), notesCard(p)),
      tradesCard(p));
  }

  function headBadge(id, d) {
    if (id === 'copycat' && d.credit) {
      return h('div', { class: 'credit' }, 'Congressional trade data: ', h('a', { href: d.credit.url, rel: 'noopener', target: '_blank' }, 'Bargo'), h('span', { class: 'muted' }, ' (STOCK Act disclosures)'));
    }
    if (id === 'emotional' && d.mood) {
      const map = { calm: ['😐', 'Calm'], greedy: ['🤑', 'Greedy (FOMO)'], panicked: ['😱', 'Panicked: sitting in cash'] };
      const [icon, label] = map[d.mood] || ['', d.mood];
      return h('span', { class: 'badge' }, icon, ` Mood: ${label}`, d.panics ? h('span', { class: 'muted' }, ` · ${d.panics} panic sell${d.panics === 1 ? '' : 's'} so far`) : null);
    }
    if (id === 'buffett' && d.filing) {
      return h('span', { class: 'badge' }, `13F filed ${shortDate(d.filing.filingDate)} · quarter ending ${shortDate(d.filing.reportDate)}`);
    }
    if ((id === 'analyst' || id === 'mvp') && d.model) {
      const name = d.model.replace(/^claude-/, 'Claude ').replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/\b(opus|sonnet|haiku)\b/, (m) => m[0].toUpperCase() + m.slice(1));
      return h('span', { class: 'badge' }, `${name} · API spend $${d.spendMonth.toFixed(2)} this month (budget $${d.budget})`);
    }
    if (id === 'daytrader' && d.totals) {
      const n = d.totals.wins + d.totals.losses;
      return h('span', { class: 'badge' }, n ? `Win rate ${(d.winRate * 100).toFixed(0)}% over ${n} round trips` : 'No round trips yet');
    }
    return null;
  }

  function extraPanel(id, p, d) {
    if (id === 'copycat') {
      const sigs = d.signals || [];
      return h('div', { class: 'card', style: 'margin-top:16px' },
        h('h3', null, 'Disclosures it acted on'),
        h('p', { class: 'muted', style: 'margin:-4px 0 10px;font-size:13px' }, 'Following: ', (d.following || []).join(', ') || 'loading…'),
        sigs.length ? h('div', { class: 'table-wrap' }, h('table', null,
          h('thead', null, h('tr', null, ['Seen', 'Member', 'Trade', 'Amount', 'Traded', 'Disclosed', 'What the bot did'].map((c) => h('th', null, c)))),
          h('tbody', null, sigs.map((x) => h('tr', null, h('td', { class: 'muted' }, shortDate(x.date)), h('td', null, x.member),
            h('td', null, `${x.side === 'buy' ? 'Bought' : 'Sold'} ${x.ticker || ''}`), h('td', { class: 'muted' }, x.amount),
            h('td', { class: 'muted' }, x.traded ? shortDate(x.traded) : ''), h('td', { class: 'muted' }, x.disclosed ? shortDate(x.disclosed) : ''), h('td', null, x.action))))))
          : h('div', { class: 'empty' }, 'No disclosures yet. Checks once a day while the market is open.'));
    }
    if (id === 'analyst' || id === 'mvp') return analystPanel(p, d);
    if (id === 'buffett' && d.targets?.length) {
      return h('div', { class: 'card', style: 'margin-top:16px' }, h('h3', null, "Berkshire's portfolio (target weights)"),
        h('div', { class: 'table-wrap' }, h('table', null,
          h('thead', null, h('tr', null, h('th', null, 'Ticker'), h('th', null, 'Company'), h('th', { class: 'num' }, 'Weight'))),
          h('tbody', null, d.targets.map((t) => h('tr', null, h('td', null, h('strong', null, t.ticker)), h('td', { class: 'muted' }, t.name || ''), h('td', { class: 'num' }, (t.weight * 100).toFixed(1) + '%')))))));
    }
    if (id === 'daytrader' && d.today) {
      return h('div', { class: 'tiles', style: 'margin-top:16px' },
        tile('Trades today', d.today.trades, `${d.today.wins} win${d.today.wins === 1 ? '' : 's'} · ${d.today.losses} loss${d.today.losses === 1 ? '' : 'es'}`),
        tile('P/L closed today', delta(d.today.pl, signedMoney(d.today.pl)), 'Realized on today\'s round trips'),
        tile('Slippage paid (est.)', money(p.trades.filter((t) => t.side !== 'DIV').reduce((sum, t) => sum + t.amount, 0) * 0.0005, true), 'All-time cost of trading so much'));
    }
    return null;
  }

  function analystPanel(p, d) {
    const v = d.view;
    const theses = Object.entries(d.theses || {}).filter(([s]) => p.positions[s]);
    const review = Object.fromEntries((d.reviews || []).map((r) => [String(r.symbol).toUpperCase(), r.note]));
    return h('div', { class: 'grid', style: 'margin-top:16px' },
      d.split ? h('div', { class: 'tiles', style: 'margin:0' },
        tile(`Index core (target ${d.split.coreTarget * 100}%)`, money(d.split.core, false), 'VTI + VXUS, managed by the engine'),
        tile(`AI satellite (target ${100 - d.split.coreTarget * 100}%)`, money(d.split.satellite, false), 'Stocks picked by Claude'),
        tile('Cash', money(d.split.cash, false), 'Waiting for the next decision')) : null,
      h('div', { class: 'card' }, h('h3', null, v ? `Market view · ${shortDate(v.date)}` : 'Market view'),
        v ? h('div', null, h('div', { class: 'view-box' }, v.view),
          h('p', { class: 'muted', style: 'font-size:13px;margin:8px 0 0' }, `Decision: ${v.did || 'no trades'} · ${v.searches} web search${v.searches === 1 ? '' : 'es'} · cost ~$${(v.cost || 0).toFixed(2)}`,
            v.skipped?.length ? ` · skipped by rules: ${v.skipped.join('; ')}` : ''))
          : h('div', { class: 'empty' }, `No analysis yet. It decides once a day, about ${p.id === 'mvp' ? 45 : 30} minutes after the market opens.`)),
      theses.length ? h('div', { class: 'card' }, h('h3', null, 'Why it owns what it owns'),
        h('div', { class: 'table-wrap' }, h('table', { class: 'thesis' },
          h('thead', null, h('tr', null, ['Stock', 'Bought', 'Thesis', "What would prove it wrong", 'Latest review'].map((c) => h('th', null, c)))),
          h('tbody', null, theses.map(([s, t]) => h('tr', null,
            h('td', null, h('strong', null, s), h('div', { class: 'conf' }, t.confidence)),
            h('td', { class: 'muted', style: 'white-space:nowrap' }, shortDate(t.date)),
            h('td', { style: 'min-width:220px' }, t.thesis),
            h('td', { class: 'muted', style: 'min-width:160px' }, t.invalidation || '—'),
            h('td', { class: 'muted', style: 'min-width:160px' }, review[s] || '—'))))))) : null,
      (d.journal || []).length > 1 ? h('div', { class: 'card' }, h('h3', null, 'Journal'),
        h('div', { class: 'table-wrap' }, h('table', null,
          h('thead', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'Market view'), h('th', null, 'Did'), h('th', { class: 'num' }, 'Cost'))),
          h('tbody', null, d.journal.map((j) => h('tr', null, h('td', { class: 'muted', style: 'white-space:nowrap' }, shortDate(j.date)),
            h('td', { class: 'reason' }, j.view), h('td', { style: 'font-size:13px' }, j.did || 'nothing'), h('td', { class: 'num muted' }, `$${(j.cost || 0).toFixed(2)}`)))))),
        h('p', { class: 'muted', style: 'font-size:13px;margin:10px 0 0' }, `Total API spend so far: $${(d.spendTotal || 0).toFixed(2)}. That is a real cost the other bots don't have.`)) : null);
  }

  function holdingsCard(p) {
    const rows = Object.entries(p.positions).map(([sym, pos]) => {
      const value = pos.shares * (pos.lastPrice || 0);
      return { sym, pos, value, pl: value - pos.cost, plPct: pos.cost ? value / pos.cost - 1 : 0 };
    }).sort((a, b) => b.value - a.value);
    const total = p.stats.value || 1;
    return h('div', { class: 'card' }, h('h3', null, `Holdings (${rows.length})`),
      rows.length ? h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Stock'), h('th', { class: 'num' }, 'Shares'), h('th', { class: 'num' }, 'Avg cost'), h('th', { class: 'num' }, 'Price'),
          h('th', { class: 'num' }, 'Value'), h('th', { class: 'num' }, 'P/L'), h('th', { class: 'num' }, 'Weight'))),
        h('tbody', null, rows.map((r) => h('tr', null,
          h('td', null, h('strong', null, r.sym)),
          h('td', { class: 'num' }, r.pos.shares.toFixed(r.pos.shares < 10 ? 4 : 2)),
          h('td', { class: 'num muted' }, money(r.pos.cost / r.pos.shares, true)),
          h('td', { class: 'num' }, money(r.pos.lastPrice || 0, true)),
          h('td', { class: 'num' }, money(r.value, true)),
          h('td', { class: 'num' }, delta(r.pl, signedMoney(r.pl)), h('div', { class: tone(r.plPct), style: 'font-size:12px' }, pct(r.plPct))),
          h('td', { class: 'num muted' }, ((r.value / total) * 100).toFixed(1) + '%')))),
        h('tfoot', null, h('tr', null, h('td', { class: 'muted' }, 'Cash'), h('td'), h('td'), h('td'), h('td', { class: 'num' }, money(p.cash, true)), h('td'), h('td', { class: 'num muted' }, ((p.cash / total) * 100).toFixed(1) + '%')))))
        : h('div', { class: 'empty' }, p.contributed ? 'All in cash right now.' : 'Waiting for the first deposit.'));
  }

  function notesCard(p) {
    const notes = (p.notes || []).slice(0, 8);
    return h('div', { class: 'card' }, h('h3', null, "Bot's notes"),
      notes.length ? h('ul', { class: 'plain notes' }, notes.map((n) => h('li', null, h('time', null, when(n.ts)), n.text)))
        : h('div', { class: 'empty' }, 'Nothing to report yet.'));
  }

  function tradesCard(p) {
    const limit = ui.tradeLimit[p.id] || 20;
    const trades = p.trades.slice(0, limit);
    const sideStyle = { BUY: 'color:var(--up)', SELL: 'color:var(--down)', DIV: 'color:var(--s1)' };
    return h('div', { class: 'card', style: 'margin-top:16px' }, h('h3', null, `Trades (${p.tradeCount} total)`),
      trades.length ? h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'Action'), h('th', null, 'Stock'), h('th', { class: 'num' }, 'Shares'),
          h('th', { class: 'num' }, 'Price'), h('th', { class: 'num' }, 'Amount'), h('th', { class: 'num' }, 'P/L'), h('th', null, 'Why'))),
        h('tbody', null, trades.map((t) => h('tr', null,
          h('td', { class: 'muted', style: 'white-space:nowrap' }, when(t.ts)),
          h('td', null, h('span', { class: 'side', style: sideStyle[t.side] }, t.side)),
          h('td', null, h('strong', null, t.symbol)),
          h('td', { class: 'num' }, Number(t.shares).toFixed(4)),
          h('td', { class: 'num' }, money(t.price, true)),
          h('td', { class: 'num' }, money(t.amount, true)),
          h('td', { class: 'num' }, t.side === 'SELL' ? delta(t.pl, signedMoney(t.pl)) : ''),
          h('td', { class: 'reason' }, t.reason))))))
        : h('div', { class: 'empty' }, 'No trades yet. Bots only trade while the US market is open (9:30–4:00 ET, weekdays).'),
      p.trades.length > limit ? h('button', { class: 'more', onclick: () => { ui.tradeLimit[p.id] = limit + 50; render(); } }, 'Show more trades') : null);
  }

  // ---------- main ----------
  function render() {
    if (!state) return;
    if (route !== 'overview' && !state.profiles[route]) route = 'overview';
    renderStatus();
    renderTabs();
    const view = document.getElementById('view');
    const y = window.scrollY;
    view.replaceChildren(route === 'overview' ? renderOverview() : renderProfile(route));
    window.scrollTo(0, y);
    hideTip();
  }

  async function load() {
    document.body.classList.add('refreshing');
    try {
      const res = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      state = await res.json();
      render();
    } catch (e) {
      if (!state) {
        document.getElementById('view').replaceChildren(h('div', { class: 'card empty' },
          h('p', null, h('strong', null, 'No data yet.')),
          h('p', null, location.protocol === 'file:'
            ? 'Open this page through a web server (GitHub Pages, or run "npx serve docs" locally). Browsers block data files on file:// pages.'
            : 'The engine has not written data/state.json yet. Run the "Trade" workflow once from the Actions tab.'),
          h('p', { class: 'muted' }, String(e.message))));
      }
    } finally {
      document.body.classList.remove('refreshing');
    }
  }

  window.addEventListener('hashchange', () => { route = (location.hash || '#overview').slice(1); window.scrollTo(0, 0); render(); });
  load();
  setInterval(load, REFRESH_MS);
  setInterval(() => state && renderStatus(), 30_000);
})();
