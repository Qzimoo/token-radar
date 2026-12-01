// Token Radar's page: plain HTML, CSS and this script, no framework and no network.
//
// main.ts writes data.js beside this directory from the same board as board.json, and the page reads
// it as window.RADAR. Four views: the launch board (sortable, filterable, a farm plan a click away),
// the tokens that already trade (the comparison set, never ranked), the protocols set aside with their
// reasons, and the method. A protocol's detail view shows how its value is built and how to farm it.
//
// The page also recomputes every row with the model's own arithmetic (recompute, below), so the number
// on screen can be seen to follow from its inputs and to equal the value board.json carries.
(function () {
  'use strict';

  const DATA = window.RADAR;
  const app = document.getElementById('app');
  if (!DATA) {
    // Nothing to show until main.ts has written data.js beside this directory.
    app.textContent = 'data.js is missing. Run `node main.ts` first, then open the dashboard it writes.';
    app.removeAttribute('aria-busy');
    return;
  }

  // ---------------------------------------------------------------- one element
  // h(tag, attrs, ...children). Data from the snapshot only ever becomes text, never markup.
  function h(tag, attrs, ...children) {
    const n = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled') n[k] = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat(4)) {
      if (c === null || c === undefined || c === false) continue;
      n.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return n;
  }

  // ---------------------------------------------------------------- formatting
  const thousands = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const usd = (n) => {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(n >= 1e10 ? 1 : 2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M';
    if (n >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  };
  const usdFull = (n) => '$' + thousands(n);
  const dollars = (n) => '$' + (n < 1 ? n.toFixed(2) : thousands(n));
  const pct = (n) => (n === null ? 'n/a' : (n > 0 ? '+' : '') + n.toFixed(2) + '%');
  const age = (d) => (d === null ? 'undated' : d >= 365 ? (d / 365).toFixed(1) + 'y' : d + 'd');
  const mult = (m) => (m < 0.001 ? '<0.001' : m >= 100 ? m.toFixed(0) : m >= 10 ? m.toFixed(1) : m >= 1 ? m.toFixed(2) : m.toFixed(3)) + '×';
  const factor = (f) => '× ' + f.toFixed(3);
  const tone = (n) => (n === null ? 'flat' : n > 0.05 ? 'up' : n < -0.05 ? 'down' : 'flat');
  const chainsShort = (list) => (list.length > 2 ? list[0] + ' +' + (list.length - 1) : list.join(' + ') || 'no chain named');
  const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const low = (x) => x ?? -Infinity;

  // ---------------------------------------------------------------- the model, again
  // The same arithmetic lib/model.ts runs, on the rounded values the board carries.
  const recompute = (r, m) => Math.max(1, Math.round(r.tvl_usd * m * r.growth_multiplier * r.maturity_multiplier));
  const checked = DATA.rows.filter((r) => recompute(r, r.multiple.median) === r.implied_value_usd).length;

  const LEVEL = { category: 'category', sector: 'sector', all: 'all peers' };
  // A row's scope: the house's watchlist, the protocols above its floor which the list leaves out,
  // or the early ones below it.
  const SCOPE = { all: 'All', watchlist: 'Watchlist', offlist: 'Off list', early: 'Early' };

  // ---------------------------------------------------------------- bars
  // Values are placed on a log scale, since they span four orders of magnitude.
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const scaler = (values) => {
    const lo = Math.log10(Math.min(...values));
    const hi = Math.log10(Math.max(...values));
    return (v) => clamp(((Math.log10(Math.max(v, 1)) - lo) / (hi - lo)) * 100, 0, 100);
  };
  const placeValue = scaler(DATA.rows.flatMap((r) => [r.implied_low_usd, r.implied_high_usd]));
  const placeMultiple = scaler(DATA.live.filter((p) => p.multiple !== null).map((p) => p.multiple));
  // A track with an optional lighter span (low to high) and a solid marker at the value.
  function bar(place, lowValue, highValue, value, live) {
    const track = h('span', { class: 'range' + (live ? ' live' : '') });
    if (lowValue !== null) {
      const span = h('i');
      span.style.left = place(lowValue) + '%';
      span.style.width = Math.max(2, place(highValue) - place(lowValue)) + '%';
      track.append(span);
    }
    const mark = h('b');
    mark.style.left = place(value) + '%';
    track.append(mark);
    return track;
  }

  // ---------------------------------------------------------------- state and routes
  const state = {
    q: '',
    category: '',
    chain: '',
    scope: 'all',
    min_tvl: 0,
    brands: false,
    sort: 'rank',
    dir: 1,
    liveQ: '',
    liveCategory: '',
    livePriced: false,
    liveSort: 'mcap_usd',
    liveDir: -1,
  };

  function route() {
    const hash = location.hash.replace(/^#\/?/, '');
    if (hash.startsWith('p/')) return { view: 'detail', slug: decodeURIComponent(hash.slice(2)) };
    return { view: ['board', 'live', 'aside', 'method'].includes(hash) ? hash : 'board' };
  }
  const go = (view) => (location.hash === '#' + view ? render() : (location.hash = view));
  const openRow = (slug) => (location.hash = 'p/' + encodeURIComponent(slug));

  // ---------------------------------------------------------------- the board
  const byRank = (a, b) => a.rank - b.rank;
  const SORTS = {
    rank: byRank,
    tvl_usd: (a, b) => a.tvl_usd - b.tvl_usd,
    change_7d: (a, b) => low(a.change_7d) - low(b.change_7d),
    age_days: (a, b) => low(a.age_days) - low(b.age_days),
    multiple: (a, b) => a.multiple.median - b.multiple.median,
    implied_value_usd: (a, b) => a.implied_value_usd - b.implied_value_usd,
    farm: (a, b) => a.farm.fee_usd - b.farm.fee_usd,
  };
  const COLUMNS = [
    ['rank', '#', false],
    ['protocol', 'Protocol', false],
    ['tvl_usd', 'TVL', true],
    ['change_7d', '7-day TVL', true],
    ['age_days', 'No token', true],
    ['multiple', 'Peer multiple', true],
    ['implied_value_usd', 'Implied value', true],
    ['farm', 'Farm plan', true],
  ];

  function visibleRows() {
    const q = state.q.trim().toLowerCase();
    let rows = DATA.rows.filter((r) => {
      if (state.scope !== 'all' && r.scope !== state.scope) return false;
      if (state.category && (r.category || 'Uncategorised') !== state.category) return false;
      if (state.chain && !r.chains.includes(state.chain)) return false;
      if (r.tvl_usd < state.min_tvl) return false;
      return !q || [r.name, r.slug, r.category || '', r.sector || '', r.chains.join(' ')].join(' ').toLowerCase().includes(q);
    });
    if (state.brands) {
      const seen = new Set();
      rows = rows.filter((r) => (seen.has(r.brand.toLowerCase()) ? false : Boolean(seen.add(r.brand.toLowerCase()))));
    }
    return rows.sort((a, b) => SORTS[state.sort](a, b) * state.dir || byRank(a, b));
  }

  // Clicking a heading sorts by it, largest first; a second click reverses; rank starts from 1.
  function sortBy(key) {
    if (state.sort === key) state.dir = -state.dir;
    else Object.assign(state, { sort: key, dir: key === 'rank' ? 1 : -1 });
    repaint();
  }

  function rowNode(r) {
    return h(
      'div',
      { class: 'tr', role: 'row', tabindex: '0', onclick: () => openRow(r.slug), onkeydown: (e) => e.key === 'Enter' && openRow(r.slug) },
      h('span', { class: 'num', role: 'cell', text: String(r.rank) }),
      h(
        'div',
        { class: 'proto', role: 'cell' },
        h(
          'div',
          { class: 'proto-name' },
          r.name,
          h('span', { class: 'badge ' + r.scope, title: r.scope === 'offlist' ? 'Above the watchlist’s floor, yet not on the list: DefiLlama records a parent protocol' : null, text: SCOPE[r.scope] }),
          r.brand_token ? h('span', { class: 'badge brandtok', title: r.brand_token + ' records a token for this brand', text: 'Brand token' }) : null,
        ),
        h('div', { class: 'proto-meta', text: (r.category || 'Uncategorised') + ' · ' + chainsShort(r.chains) }),
      ),
      h('span', { class: 'num', role: 'cell', text: usd(r.tvl_usd) }),
      h('span', { class: 'delta num ' + tone(r.change_7d), role: 'cell' }, pct(r.change_7d)),
      h('span', { class: 'num', role: 'cell', text: age(r.age_days) }),
      h('div', { class: 'mult', role: 'cell' }, h('span', { class: 'num', text: mult(r.multiple.median) }), h('small', { text: LEVEL[r.multiple.level] + ' · ' + r.multiple.peers + ' peers' })),
      h('div', { class: 'implied', role: 'cell' }, h('span', { class: 'num', text: usd(r.implied_value_usd) }), bar(placeValue, r.implied_low_usd, r.implied_high_usd, r.implied_value_usd, false), h('small', { text: usd(r.implied_low_usd) + ' – ' + usd(r.implied_high_usd) })),
      h('div', { class: 'farm', role: 'cell' }, h('span', { class: 'num', text: dollars(r.farm.capital_usd) + ' · ' + r.farm.weeks + ' wk' }), h('small', { text: dollars(r.farm.fee_usd) + ' in fees · ' + r.farm.steps.length + ' steps' })),
    );
  }

  // A heading row from [key, label, sortable]; `sortState` says which column is sorted and which way.
  function heading(columns, layout, sortState) {
    return h(
      'div',
      { class: 'thead ' + layout, role: 'row' },
      columns.map(([key, label, sortable]) => {
        const active = sortable && sortState.sort === key;
        return h('div', { class: 'th', role: 'columnheader', 'aria-sort': active ? (sortState.dir === 1 ? 'ascending' : 'descending') : 'none' }, [
          sortable ? h('button', { type: 'button', class: 'th sortable', onclick: () => sortState.click(key) }, label, active ? h('span', { class: 'arrow', 'aria-hidden': 'true', text: sortState.dir === 1 ? '▲' : '▼' }) : null) : label,
        ]);
      }),
    );
  }

  function tableNode(rows) {
    const table = h('div', { class: 'table', role: 'table', 'aria-label': 'Protocols with no token, ranked by implied value' }, heading(COLUMNS, 'board', { sort: state.sort, dir: state.dir, click: sortBy }));
    if (rows.length === 0) table.append(h('div', { class: 'empty', text: 'No protocol matches these filters.' }));
    for (const r of rows) table.append(rowNode(r));
    return table;
  }

  // The filters in force, each with a cross that clears it; none, and the list is empty.
  function chips() {
    const on = [
      state.q.trim() ? ['Search', '“' + state.q.trim() + '”', () => setFilter('q', '')] : null,
      state.category ? ['Category', state.category, () => setFilter('category', '')] : null,
      state.chain ? ['Chain', state.chain, () => setFilter('chain', '')] : null,
      state.scope !== 'all' ? ['Scope', SCOPE[state.scope], () => setFilter('scope', 'all')] : null,
      state.min_tvl ? ['TVL at least', usd(state.min_tvl), () => setFilter('min_tvl', 0)] : null,
      state.brands ? ['Brands', 'one row each', () => setFilter('brands', false)] : null,
    ];
    return on.map((c) => c && h('span', { class: 'chip' }, h('i', { text: c[0] + ' ' }), c[1], h('button', { type: 'button', 'aria-label': 'Clear ' + c[0], onclick: c[2], text: '×' })));
  }
  // How many rows the filters leave, with the chips: the end of the filter bar. It opens with the
  // page's own check of the model: every row, recomputed from its inputs, equals its board value.
  function statusNode(shown) {
    return h(
      'div',
      { class: 'status', 'aria-live': 'polite' },
      h('span', { class: 'seal', title: 'Every row is recomputed in this page from TVL, multiple, growth and track record, and compared with board.json' }, '✓ model check ', checked + ' / ' + DATA.rows.length),
      h('span', null, h('b', null, String(shown)), ' of ', h('b', null, String(DATA.rows.length)), ' rows'),
      chips(),
    );
  }

  // A filter changes: the other controls on screen follow it, then the table and status are repainted.
  // The control that caused the change is left alone, so typing keeps its place.
  function setFilter(key, value) {
    state[key] = value;
    const control = document.querySelector('[data-filter="' + key + '"]');
    if (control && control !== document.activeElement) {
      if (control.type === 'checkbox') control.checked = value;
      else control.value = String(value);
    }
    for (const b of document.querySelectorAll('[data-scope]')) b.setAttribute('aria-pressed', String(b.dataset.scope === state.scope));
    repaint();
  }
  // Reset clears every filter and puts the board back in rank order.
  const resetFilters = () => {
    Object.assign(state, { q: '', category: '', chain: '', scope: 'all', min_tvl: 0, brands: false, sort: 'rank', dir: 1 });
    render();
  };

  function field(label, control) {
    return h('div', { class: 'field' }, h('span', null, label), control);
  }
  // A select of [value, text] pairs; `key` names the filter it drives.
  function options(key, pairs, current) {
    const s = h('select', { 'data-filter': key, onchange: (e) => setFilter(key, key === 'min_tvl' ? Number(e.target.value) : e.target.value) });
    for (const [value, text] of pairs) s.append(h('option', { value, text, selected: String(value) === String(current) }));
    return s;
  }
  const filterInput = (key, props) => h('input', Object.assign({ type: 'search', 'data-filter': key, onInput: (e) => setFilter(key, e.target.value) }, props));

  // The filter controls, and at their end how many rows the filters leave.
  function filterBar(shown) {
    const categories = [...new Set(DATA.rows.map((r) => r.category || 'Uncategorised'))].sort(byText);
    const chains = [...new Set(DATA.rows.flatMap((r) => r.chains))].sort(byText);
    return h(
      'div',
      { class: 'bar', role: 'search', 'aria-label': 'Filter the board' },
      field('Search', filterInput('q', { placeholder: 'Name, slug, category or chain', value: state.q })),
      field('Category', options('category', [['', 'All categories'], ...categories.map((c) => [c, c])], state.category)),
      field('Chain', options('chain', [['', 'All chains'], ...chains.map((c) => [c, c])], state.chain)),
      h('div', { class: 'field' }, h('span', null, 'Scope'), h('div', { class: 'seg', role: 'group', 'aria-label': 'Scope' }, Object.keys(SCOPE).map((s) => h('button', { type: 'button', 'data-scope': s, 'aria-pressed': state.scope === s, onclick: () => setFilter('scope', s) }, SCOPE[s])))),
      field('TVL at least', options('min_tvl', [['0', 'Any size'], ['50000000', '$50M'], ['100000000', '$100M'], ['250000000', '$250M'], ['1000000000', '$1B']], state.min_tvl)),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-filter': 'brands', checked: state.brands, onchange: (e) => setFilter('brands', e.target.checked) }), 'One row per brand'),
      h('button', { type: 'button', class: 'btn', onclick: resetFilters }, 'Reset'),
      statusNode(shown),
    );
  }

  function kpi(label, value, note, on) {
    return h('div', { class: 'kpi' + (on ? ' on' : '') }, h('div', { class: 'kpi-label', text: label }), h('div', { class: 'kpi-value', text: value }), h('div', { class: 'kpi-note', text: note }));
  }
  // The heading of a view: a claim on its own line, the reading of it under that, and four figures beside.
  function hero(title, emphasis, lede, kpis) {
    return h('section', { class: 'hero' }, h('h1', null, title, ' ', h('em', null, emphasis)), h('p', { class: 'lede' }, ...lede), h('div', { class: 'kpis' }, ...kpis));
  }
  const code = (text) => h('code', null, String(text));

  function foot() {
    return h(
      'footer',
      { class: 'foot' },
      h('span', null, h('b', null, checked + ' of ' + DATA.rows.length), ' rows recompute in this page to the value board.json carries'),
      h('span', null, 'Snapshot ' + DATA.as_of + ' · ' + DATA.source),
      h('span', null, 'An implied value is a claim about a market cap, not a prediction that a token is issued.'),
    );
  }

  // What a list view repaints when its filters change: its table and its status line.
  let slot = null;
  function repaint() {
    if (!slot) return;
    const rows = slot.rows();
    slot.table.replaceWith((slot.table = slot.make(rows)));
    if (slot.status) slot.status.replaceWith((slot.status = statusNode(rows.length)));
  }
  function boardView(c) {
    const rows = visibleRows();
    const view = h('section', null, hero(
      c.board + ' protocols with no token,',
      'ranked by what one would be worth.',
      ['Implied value = TVL × peer multiple × growth × track record, and the peers are the ', code(c.priced_peers), ' token-bearing protocols of the same snapshot. The ', code(c.watchlist), ' on the house’s watchlist are the floor. Beside them the board ranks ', code(c.offlist), ' above that floor which the list leaves out and ', code(c.early), ' below it; ', code(c.aside), ' more that record no token are set aside with their reasons.'],
      [kpi('Watchlist', c.watchlist + ' / ' + c.watchlist, 'on the house’s list', true), kpi('On the board', String(c.board), (c.offlist + c.early) + ' beyond the list'), kpi('Priced peers', String(c.priced_peers), 'of ' + c.token_trading + ' tokens trading'), kpi('Median peer', mult(DATA.peers_all.median), 'market cap per $1 of TVL')],
    ), filterBar(rows.length), tableNode(rows), foot());
    slot = { rows: visibleRows, make: tableNode, table: view.querySelector('.table'), status: view.querySelector('.status') };
    return view;
  }
  // ---------------------------------------------------------------- tokens already trading
  const LIVE_COLUMNS = [
    ['rank', '#', false],
    ['protocol', 'Protocol', false],
    ['category', 'Category', false],
    ['tvl_usd', 'TVL', true],
    ['mcap_usd', 'Market cap', true],
    ['multiple', 'Market cap ÷ TVL', true],
    ['chains', 'Chains', false],
  ];
  function liveRows() {
    const q = state.liveQ.trim().toLowerCase();
    return DATA.live
      .filter((r) => (!state.liveCategory || (r.category || 'Uncategorised') === state.liveCategory) && (!q || [r.name, r.slug, r.category || ''].join(' ').toLowerCase().includes(q)) && (!state.livePriced || r.multiple !== null))
      .sort((a, b) => (low(a[state.liveSort]) - low(b[state.liveSort])) * state.liveDir || byText(a.slug, b.slug));
  }
  function liveTable(rows) {
    const sortState = { sort: state.liveSort, dir: state.liveDir, click: liveSort };
    const table = h('div', { class: 'table', role: 'table', 'aria-label': 'Protocols whose token already trades' }, heading(LIVE_COLUMNS, 'live', sortState));
    if (rows.length === 0) table.append(h('div', { class: 'empty', text: 'No protocol matches this filter.' }));
    rows.forEach((r, i) => {
      const priced = r.multiple !== null;
      table.append(
        h(
          'div',
          { class: 'tr static live', role: 'row' },
          h('span', { class: 'num', role: 'cell', text: String(i + 1) }),
          h('div', { class: 'proto', role: 'cell' }, h('div', { class: 'proto-name' }, r.name, h('span', { class: 'badge live', text: r.symbol || 'token' })), h('div', { class: 'proto-meta', text: r.slug })),
          h('span', { class: 'proto-meta', role: 'cell', text: r.category || 'Uncategorised' }),
          h('span', { class: 'num', role: 'cell', text: usd(r.tvl_usd) }),
          h('span', { class: 'num', role: 'cell', text: priced ? usd(r.mcap_usd) : '—' }),
          h('div', { class: 'implied', role: 'cell' }, h('span', { class: 'num', text: priced ? mult(r.multiple) : '—' }), priced ? bar(placeMultiple, null, null, r.multiple, true) : null, h('small', { text: priced ? '' : 'no market cap on record' })),
          h('span', { class: 'proto-meta', role: 'cell', text: chainsShort(r.chains) }),
        ),
      );
    });
    return table;
  }
  function liveSort(key) {
    if (state.liveSort === key) state.liveDir = -state.liveDir;
    else Object.assign(state, { liveSort: key, liveDir: -1 });
    repaint();
  }
  function liveView(c) {
    const categories = [...new Set(DATA.live.map((r) => r.category || 'Uncategorised'))].sort(byText);
    const abovePar = DATA.live.filter((p) => p.multiple !== null && p.multiple >= 1).length;
    const view = h(
      'section',
      null,
      hero(
        'Tokens that already trade:',
        'the comparison set, never ranked.',
        ['These protocols record a token, so their value is the market’s own. ', code(c.priced_peers), ' of them have a market cap on record and are the peers every multiple on the board is taken from; the other ', code(c.token_trading - c.priced_peers), ' record a token DefiLlama gives no market cap.'],
        [kpi('Tokens trading', String(c.token_trading), 'record a token'), kpi('Priced peers', String(c.priced_peers), 'with a market cap', true), kpi('Median peer', mult(DATA.peers_all.median), 'over every priced peer'), kpi('Worth above 1× TVL', String(abovePar), 'of ' + c.priced_peers + ' priced peers')],
      ),
      // The same controls as the board's, each driving a filter of its own.
      h(
        'div',
        { class: 'bar', role: 'search', 'aria-label': 'Filter the comparison set' },
        field('Search', filterInput('liveQ', { placeholder: 'Name, slug or category', value: state.liveQ })),
        field('Category', options('liveCategory', [['', 'All categories'], ...categories.map((x) => [x, x])], state.liveCategory)),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-filter': 'livePriced', checked: state.livePriced, onchange: (e) => setFilter('livePriced', e.target.checked) }), 'Priced peers only'),
      ),
      liveTable(liveRows()),
      foot(),
    );
    slot = { rows: liveRows, make: liveTable, table: view.querySelector('.table') };
    return view;
  }

  // ---------------------------------------------------------------- set aside
  const ASIDE = [
    ['house_rule', 'Wrapped, staked, bridged or exchange products', 'A product of a token that already trades is not a token waiting to launch. The house’s rule leaves these out, and so does the board.'],
    ['brand_token', 'Brands whose token already trades', 'No token on the product’s own record, but another protocol of the same brand has one: a deployment or a product line of a token that exists.'],
  ];
  function asideView(c) {
    const view = h('section', null, hero(
      'Set aside, with the reason:',
      'what the board leaves out, and why.',
      ['A radar is judged by what it leaves out as much as by what it ranks. Every protocol that records no token and is not on the board is listed below with the rule that set it aside.'],
      [kpi('Record no token', String(c.no_token), 'of ' + c.protocols + ' protocols'), kpi('On the board', String(c.board), 'ranked'), kpi('Set aside', String(c.aside), 'not ranked', true), kpi('Tokens trading', String(c.token_trading), 'the comparison set')],
    ));
    for (const [reason, title, why] of ASIDE) {
      const rows = DATA.aside.filter((r) => r.reason === reason).sort((a, b) => b.tvl_usd - a.tvl_usd || byText(a.slug, b.slug));
      const table = h('div', { class: 'table', role: 'table', 'aria-label': title }, heading([['name', 'Protocol', false], ['category', 'Category', false], ['tvl_usd', 'TVL', false], ['detail', 'Why it is not on the board', false]], 'aside', { sort: '', dir: 1, click: () => {} }));
      for (const r of rows) {
        table.append(
          h(
            'div',
            { class: 'tr static aside', role: 'row' },
            h('div', { class: 'proto', role: 'cell' }, h('div', { class: 'proto-name', text: r.name }), h('div', { class: 'proto-meta', text: r.slug })),
            h('span', { class: 'proto-meta', role: 'cell', text: r.category || 'Uncategorised' }),
            h('span', { class: 'num', role: 'cell', text: usd(r.tvl_usd) }),
            h('span', { class: 'reason', role: 'cell', text: r.detail }),
          ),
        );
      }
      view.append(h('h2', { class: 'group', text: title }), h('p', { class: 'lede group', text: why }), table);
    }
    return view;
  }

  // ---------------------------------------------------------------- method
  function methodView() {
    const view = document.getElementById('method-copy').cloneNode(true);
    const figures = Object.assign({ aside: DATA.aside.length, check: checked + ' of ' + DATA.rows.length }, DATA.counts);
    for (const el of view.querySelectorAll('[data-n]')) el.textContent = String(figures[el.dataset.n] ?? '');
    const numeric = new Set(['Token-bearing peers', 'Group size', 'Median', 'Middle half']);
    const head = ['Category', 'Sector', 'Token-bearing peers', 'Multiple taken from', 'Group size', 'Median', 'Middle half'].map((t) => [t, numeric.has(t) ? 'num' : '']);
    const body = h('tbody');
    for (const c of DATA.categories) {
      body.append(
        h(
          'tr',
          null,
          h('td', null, c.category || 'Uncategorised'),
          h('td', null, c.sector_label),
          h('td', { class: 'num', text: String(c.peers) }),
          h('td', null, h('span', { class: 'group-tag ' + c.level, text: c.level === 'category' ? 'category' : c.level === 'sector' ? 'sector' : 'all peers' }), c.level === 'sector' ? ' ' + c.group : ''),
          h('td', { class: 'num', text: String(c.group_peers) }),
          h('td', { class: 'num', text: mult(c.median) }),
          h('td', { class: 'num', text: mult(c.q1) + ' – ' + mult(c.q3) }),
        ),
      );
    }
    view.querySelector('#group-table').append(h('table', { class: 'tbl' }, h('thead', null, h('tr', null, head.map(([t, cls]) => h('th', { class: cls, text: t })))), body));
    view.hidden = false;
    return view;
  }

  // ---------------------------------------------------------------- a protocol's detail view
  // The priced tokens a protocol is compared with: its category's, its sector's, or every one.
  const peersOf = (r) => DATA.live.filter((p) => p.multiple !== null && (r.multiple.level === 'category' ? p.category === r.category : r.multiple.level === 'sector' ? p.sector === r.sector : true));

  // Every peer's multiple on one line, the median marked, this protocol's on top of it.
  function peerStrip(r) {
    const peers = peersOf(r);
    const xs = peers.map((p) => p.multiple);
    const at = scaler(xs);
    const track = h('div', { class: 'strip-track', role: 'img', 'aria-label': 'The multiples of the ' + peers.length + ' comparison peers, with the median and this protocol marked' });
    for (const p of peers) {
      const dot = h('i', { title: p.name + ' ' + mult(p.multiple) });
      dot.style.left = at(p.multiple) + '%';
      track.append(dot);
    }
    for (const kind of ['tick', 'you']) {
      const mark = h('span', { class: kind });
      mark.style.left = at(r.multiple.median) + '%';
      track.append(mark);
    }
    return h(
      'div',
      { class: 'strip' },
      h('div', { class: 'big-label', text: 'Where the multiple sits among its ' + peers.length + ' comparison peers (log scale)' }),
      track,
      h('div', { class: 'strip-axis' }, h('span', null, 'lowest ', h('b', null, mult(Math.min(...xs)))), h('span', null, 'median ', h('b', null, mult(r.multiple.median))), h('span', null, 'highest ', h('b', null, mult(Math.max(...xs))))),
      h('div', { class: 'legend' }, h('span', null, h('i'), 'each peer’s market cap ÷ TVL'), h('span', null, h('i', { class: 'bar' }), 'the median the model uses'), h('span', null, h('i', { class: 'sig' }), 'this protocol'), h('span', null, 'middle half ', mult(r.multiple.q1), ' – ', mult(r.multiple.q3))),
    );
  }

  // The value as a sum of its parts: each input on its own line, the product last.
  function buildUp(r) {
    const g = r.multiple;
    const group = g.level === 'category' ? 'the median of ' + g.peers + ' tokens in ' + g.group : g.level === 'sector' ? g.group + ': too few tokens in ' + (r.category || 'its category') + ', so its sector of ' + g.peers + ' priced peers' : 'every priced peer, ' + g.peers + ' tokens';
    const line = (name, note, value, total) => h('div', { class: 'b-row' + (total ? ' total' : '') }, h('div', { class: 'b-l' }, h('b', null, name), h('span', null, note)), h('div', { class: 'b-v num', text: value }));
    return h(
      'div',
      { class: 'build' },
      line('TVL', 'total value locked, snapshot ' + DATA.as_of, usdFull(r.tvl_usd)),
      line('× peer multiple ' + mult(g.median), group, factor(g.median)),
      line('× growth', '7-day TVL ' + pct(r.change_7d) + ', counted at half its size and capped at ±25%', factor(r.growth_multiplier)),
      line(r.age_days === null ? '× track record' : '× track record, ' + thousands(r.age_days) + ' days', r.age_days === null ? 'listing date not on record, so no change' : 'days tracked with no token: 0.80 on day one, 1.20 after three years', factor(r.maturity_multiplier)),
      line('= implied value', 'TVL × multiple × growth × track record, in whole US dollars', usdFull(r.implied_value_usd), true),
    );
  }

  function detailView(r) {
    const i = DATA.rows.indexOf(r);
    const prev = DATA.rows[i - 1];
    const next = DATA.rows[i + 1];
    const siblings = DATA.rows.filter((s) => s !== r && s.brand.toLowerCase() === r.brand.toLowerCase());
    const jump = (s, text) => (s ? h('button', { type: 'button', class: 'btn', onclick: () => openRow(s.slug) }, text) : null);
    const facts = [
      ['TVL', usdFull(r.tvl_usd)],
      ['7-day change', pct(r.change_7d)],
      ['First tracked', r.listed_at || 'not on record'],
      ['Days with no token', r.age_days === null ? 'not on record' : thousands(r.age_days)],
      ['Comparison group', LEVEL[r.multiple.level] + ' median · ' + r.multiple.peers + ' peers'],
      ['Brand on the board', siblings.length ? r.brand + ' · ' + siblings.length + ' more row' + (siblings.length === 1 ? '' : 's') : r.brand + ' · alone'],
    ];
    return h(
      'section',
      null,
      h('div', { class: 'crumbs' }, h('button', { type: 'button', class: 'btn', onclick: () => go('board') }, '← Launch board'), h('span', null, 'Rank ', h('b', { class: 'num', text: String(r.rank) }), ' of ', DATA.rows.length), h('span', { class: 'badge ' + r.scope, text: SCOPE[r.scope] }), h('div', { class: 'pager' }, jump(prev, '‹ ' + (prev && prev.name)), jump(next, (next && next.name) + ' ›'))),
      h(
        'div',
        { class: 'detail-head' },
        h('div', null, h('h1', null, r.name), h('div', { class: 'sub' }, h('span', { class: 'tag', text: r.category || 'Uncategorised' }), h('span', { class: 'tag', text: r.sector || 'Other' }), h('span', null, 'on ' + chainsShort(r.chains)))),
        h('div', { class: 'big' }, h('div', { class: 'big-label', text: 'What a token would be worth' }), h('div', { class: 'big-value', text: usd(r.implied_value_usd) }), h('div', { class: 'big-range', text: 'middle half ' + usd(r.implied_low_usd) + ' – ' + usd(r.implied_high_usd) + ' · recomputed here: ' + usd(recompute(r, r.multiple.median)) })),
      ),
      r.brand_token
        ? h('div', { class: 'callout warn' }, h('b', null, 'Brand token'), h('span', null, r.brand_token + ' records a token for this brand in the same snapshot. The house’s watchlist keeps ' + r.name + ', so the board ranks it, but a token for the brand may already trade.'))
        : null,
      r.scope === 'offlist'
        ? h('div', { class: 'callout warn' }, h('b', null, 'Off list'), h('span', null, 'Above the watchlist’s floor and on no exclusion the snapshot can show, yet not on the list: DefiLlama records a parent protocol for ' + r.name + '. It is ranked here on its own record; a token, if one comes, may belong to the parent.'))
        : null,
      // Two columns: on the left how the value is built and what the record says; on the right the farm.
      h(
        'div',
        { class: 'cards' },
        h(
          'div',
          { class: 'stack' },
          h('div', { class: 'card' }, h('h2', null, 'How the value is built'), h('p', { class: 'hint' }, 'Model ', h('b', null, DATA.model_version), ': the market cap a token would command if the protocol’s record stayed as it is. It is not a prediction.'), buildUp(r), peerStrip(r)),
          h('div', { class: 'card' }, h('h2', null, 'The record'), h('dl', { class: 'facts' }, facts.map(([t, d]) => h('div', null, h('dt', null, t), h('dd', null, d)))), h('p', { class: 'hint chains' }, 'Chains DefiLlama counts: ', r.chains.join(', ')), siblings.length ? h('div', { class: 'pills' }, siblings.map((s) => h('button', { type: 'button', class: 'pill link', onclick: () => openRow(s.slug) }, h('b', null, '#' + s.rank), ' ' + s.name + ' · ' + usd(s.implied_value_usd)))) : null),
        ),
        h(
          'div',
          { class: 'card' },
          h('h2', null, 'Farm plan'),
          h('p', { class: 'hint' }, 'Five steps of real interaction, sized by the protocol’s TVL and run on its first chain. The capital comes back on exit.'),
          r.farm.steps.map((s, k) => h('div', { class: 'step' }, h('div', { class: 'step-n', text: String(k + 1) }), h('div', null, h('p', null, s.text), h('span', { class: 'pills' }, h('span', { class: 'pill' }, h('i', null, 'Cost'), s.cost), h('span', { class: 'pill' }, h('i', null, 'Time'), s.time))))),
          h('div', { class: 'plan-total' }, h('div', null, 'Capital', h('b', null, dollars(r.farm.capital_usd))), h('div', null, 'Fees, assumed', h('b', null, '≈ ' + dollars(r.farm.fee_usd))), h('div', null, 'Runs for', h('b', null, r.farm.weeks + ' weeks')), h('div', null, 'Steps', h('b', null, String(r.farm.steps.length)))),
        ),
      ),
      foot(),
    );
  }

  // ---------------------------------------------------------------- tabs and the render loop
  const tabs = [['board', 'Launch board', DATA.counts.board], ['live', 'Tokens trading', DATA.counts.token_trading], ['aside', 'Set aside', DATA.aside.length], ['method', 'Method', null]].map(([view, label, count]) =>
    h('button', { type: 'button', class: 'tab', 'data-view': view, onclick: () => go(view) }, label, count === null ? null : h('b', null, String(count))),
  );
  document.getElementById('tabs').append(...tabs);
  document.getElementById('top-meta').textContent = 'Snapshot ' + DATA.as_of + ' · DefiLlama protocol index';
  document.getElementById('model-tag').textContent = DATA.model_version;

  function render() {
    const view = route();
    const c = DATA.counts;
    const shown = view.view === 'detail' ? DATA.rows.find((r) => r.slug === view.slug) : null;
    slot = null;
    let page;
    if (shown) page = detailView(shown);
    else if (view.view === 'detail') page = h('section', { class: 'empty' }, h('p', null, 'No protocol of that name is on the board.'), h('button', { type: 'button', class: 'btn solid', onclick: () => go('board') }, 'Back to the board'));
    else if (view.view === 'live') page = liveView(c);
    else if (view.view === 'aside') page = asideView(c);
    else if (view.view === 'method') page = methodView();
    else page = boardView(c);
    app.replaceChildren(page);
    for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.view === view.view || (view.view === 'detail' && t.dataset.view === 'board')));
    document.title = (shown ? shown.name + ' · ' : '') + 'Token Radar';
    window.scrollTo(0, 0);
    app.removeAttribute('aria-busy');
  }

  window.addEventListener('hashchange', render);
  document.addEventListener('keydown', (e) => e.key === 'Escape' && route().view === 'detail' && go('board'));
  render();
})();
