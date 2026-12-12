/* Dragonhearth web play page — vanilla JS, no build step.
   Reads: Gno RPC abci_query (vm/qrender, vm/qeval, vm/qpkgmeta_json) + status.
   Writes: Adena window.adena.DoContract with /vm.m_call messages.
   Core logic is exported for node testing when `module` exists. */
'use strict';

/* ---------------- config ---------------- */
const NETWORKS = {
  onyx: {
    key: 'onyx', label: 'Onyx Testnet', chainId: 'onyx-1',
    rpc: 'https://rpc.onyx.testnets.gno.land/',
    pkg: 'gno.land/r/g1cduf2hpkm8tu5gmz8t53u9l980w697m3af4j75/dragonhearth/v3',
    gnoweb: 'https://onyx.testnets.gno.land',
    explorerTx: null, // no verified Onyx tx explorer; link falls back to gnoweb realm
    faucet: 'https://faucet.gno.land',
  },
  mainnet: {
    key: 'mainnet', label: 'Gno.land Mainnet', chainId: 'gnoland-1',
    rpc: 'https://rpc.gno.land/',
    pkg: 'gno.land/r/g1cduf2hpkm8tu5gmz8t53u9l980w697m3af4j75/dragonhearth',
    gnoweb: 'https://gno.land',
    explorerTx: 'https://explorer.gnoland.pathrocknetwork.org/tx/', // verified 200 for a real tx
    faucet: null,
  },
};
const RARITIES = ['Hatchling', 'Drake', 'Wyrm', 'Ancient', 'Mythic'];
const RARITY_CAPS = [50, 70, 90, 110, 130];
const RARITY_MULT = [100, 110, 125, 145, 170];
const EVOLVE_LEVELS = [5, 10, 15, 20];
const EVOLVE_COSTS = [5, 8, 12, 10];
const EVOLVE_SHARDS = ['Ember', 'Frost', 'Storm', 'Mystery'];
const ELEMENTS = ['Ember', 'Frost', 'Storm', 'Stone'];
const ELEMENT_STAT = { Ember: 'Power', Storm: 'Speed', Frost: 'Vitality', Stone: 'Vitality' };
const GEAR = ['Ember Blade', 'Frost Shield', 'Swift Charm'];
const BLOCKS_PER_DAY = 17280, TRAIN_COOLDOWN = 50;
// Chain floor is 1ugnot/1000gas and the full offered fee is charged (verified
// on mainnet 2026-12-12: Train at fee 20,000 landed, fee 2,000 rejected
// InsufficientFeeError). So offer exactly wanted/1000: ~0.02 GNOT per action.
const GAS_WANTED = 20000000;           // ordinary calls (Train/Feed use ~7M)
const GAS_WANTED_ADVENTURE = 30000000; // adventure win/capture path needs ~20.3M
function gasFeeFor(wanted) { return Math.ceil(wanted / 1000); }
const MAX_DEPOSIT = '2000000ugnot';    // fresh-wallet mainnet Hatch needs 1,046,000ugnot (10,460 bytes, Adena sim 2026-12-12); ceiling only — actual charge is usage-based

/* ---------------- RPC layer ---------------- */
function b64encode(str) {
  if (typeof Buffer !== 'undefined') return Buffer.from(str, 'utf8').toString('base64');
  return btoa(unescape(encodeURIComponent(str)));
}
function b64decode(b64) {
  if (typeof Buffer !== 'undefined') return Buffer.from(b64, 'base64').toString('utf8');
  return decodeURIComponent(escape(atob(b64)));
}
let SIGNAL_OK = (() => { try { return typeof AbortController !== 'undefined' && typeof AbortSignal !== 'undefined' && (new AbortController()).signal instanceof AbortSignal; } catch (e) { return false; } })();
async function rpcCall(rpcUrl, method, params) {
  // Hard timeout + one retry: a hung RPC must never freeze the page on "Loading…".
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const opts = {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      };
      let res;
      if (SIGNAL_OK) {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 10000);
        try { res = await fetch(rpcUrl, Object.assign({}, opts, { signal: ctl.signal })); }
        finally { clearTimeout(timer); }
      } else {
        res = await Promise.race([
          fetch(rpcUrl, opts),
          new Promise((_, rej) => setTimeout(() => rej(new Error('RPC timeout (10s)')), 10000)),
        ]);
      }
      if (!res.ok) throw new Error('RPC HTTP ' + res.status);
      const json = await res.json();
      if (json.error) throw new Error('RPC error: ' + (json.error.message || JSON.stringify(json.error)));
      return json.result;
    } catch (e) {
      // Cross-realm signal mismatch (some embedded webviews): disable signals, retry plain.
      if (e && e.name === 'TypeError' && /signal/i.test(e.message || '')) { SIGNAL_OK = false; attempt--; continue; }
      lastErr = (e && e.name === 'AbortError') ? new Error('RPC timeout (10s)') : e;
      if (attempt === 0) await new Promise(r => setTimeout(r, 1000));
    }
  }
  throw lastErr;
}
async function abciQuery(rpcUrl, path, dataStr) {
  const result = await rpcCall(rpcUrl, 'abci_query', { path, data: b64encode(dataStr) });
  const resp = (result && result.response) || {};
  const base = resp.ResponseBase || resp;
  const err = base.Error && (base.Error.value || base.Error.message || '');
  const text = base.Data ? b64decode(base.Data) : '';
  return { err: err || null, log: base.Log || '', text };
}
/* qeval returns typed text like `(17 int64)` or `("..." string)`. */
function parseTypedValue(text) {
  const t = (text || '').trim();
  let m = t.match(/^\(\s*"((?:[^"\\]|\\.)*)"\s+string\s*\)$/s);
  if (m) return { type: 'string', value: m[1].replace(/\\(.)/g, '$1') };
  m = t.match(/^\(\s*(-?\d+)\s+(?:int64|int|uint64)\s*\)$/);
  if (m) return { type: 'int', value: parseInt(m[1], 10) };
  m = t.match(/"((?:[^"\\]|\\.)*)"/s);
  if (m) return { type: 'string', value: m[1].replace(/\\(.)/g, '$1') };
  m = t.match(/(-?\d+)/);
  if (m) return { type: 'int', value: parseInt(m[1], 10) };
  return { type: 'raw', value: t };
}
async function qeval(rpcUrl, pkg, expr) {
  const r = await abciQuery(rpcUrl, 'vm/qeval', pkg + '.' + expr);
  if (r.err) throw new Error(r.err);
  return parseTypedValue(r.text);
}
async function qrender(rpcUrl, pkg, path) {
  const r = await abciQuery(rpcUrl, 'vm/qrender', pkg + ':' + path);
  if (r.err) throw new Error(r.err);
  return r.text;
}
async function qpkgmeta(rpcUrl, pkg) {
  const r = await abciQuery(rpcUrl, 'vm/qpkgmeta_json', pkg);
  if (r.err) throw new Error(r.err);
  return JSON.parse(r.text);
}
async function chainStatus(rpcUrl) {
  const r = await rpcCall(rpcUrl, 'status', {});
  return {
    network: r.node_info.network,
    height: parseInt(r.sync_info.latest_block_height, 10),
    time: r.sync_info.latest_block_time,
  };
}
async function fetchTx(rpcUrl, hash) {
  const r = await rpcCall(rpcUrl, 'tx', { hash, prove: false });
  return r && r.tx_result ? r.tx_result : null;
}

/* ---------------- parsers (formats verified against live renders) ---------------- */
function unescapeMd(s) { return s.replace(/\\([#*_\[\](){}<>`~|])/g, '$1'); }
function parseHome(text) {
  const out = { hatched: 0, alive: 0, hall: [], all: [] };
  let m = text.match(/Dragons hatched \(all time\):\*\*\s*(\d+)\s*\|\s*\*\*Alive now \(DRGN supply\):\*\*\s*(\d+)/);
  if (m) { out.hatched = +m[1]; out.alive = +m[2]; }
  const hallRe = /^(\d+)\.\s+\*\*(.+?)\*\*\s+\(#(\d+),\s+(\w+)\s+(\w+),\s+Lv(\d+)\)\s+—\s+score\s+(\d+),\s+owner\s+(g1\w+)/gm;
  while ((m = hallRe.exec(text))) {
    out.hall.push({ rank: +m[1], name: unescapeMd(m[2]), id: +m[3], rarity: m[4], element: m[5], level: +m[6], score: +m[7], owner: m[8] });
  }
  const allRe = /^- #(\d+)\s+\*\*(.+?)\*\*\s+\((\w+)\s+(\w+),\s+(\w+)\)\s+Lv(\d+)\s+P(\d+)\/S(\d+)\/V(\d+)\s+—\s+:dragon\/(\d+)/gm;
  while ((m = allRe.exec(text))) {
    out.all.push({ id: +m[1], name: unescapeMd(m[2]), rarity: m[3], element: m[4], trait: m[5], level: +m[6], power: +m[7], speed: +m[8], vitality: +m[9] });
  }
  return out;
}
function parseWalletInfo(text) {
  const m = text.match(/Food\s+(\d+)\s*\|\s*Shards\s+Ember\s+(\d+)\s+Frost\s+(\d+)\s+Storm\s+(\d+)\s+Mystery\s+(\d+)\s*\|\s*Gear\s+Blade\s+(\d+)\s+Shield\s+(\d+)\s+Charm\s+(\d+)\s*\|\s*Dragons\s+(\d+)/);
  if (!m) return null;
  return { food: +m[1], shards: { Ember: +m[2], Frost: +m[3], Storm: +m[4], Mystery: +m[5] },
           gear: { 'Ember Blade': +m[6], 'Frost Shield': +m[7], 'Swift Charm': +m[8] }, dragons: +m[9] };
}
function parseDragonInfo(text) {
  const m = text.match(/#(\d+)\s+(.+?)\s+\[(\w+)\s+(\w+),\s+(\w+)\]\s+Lv(\d+)\s+XP(\d+)\s+P(\d+)\/S(\d+)\/V(\d+)\s+Hunger(\d+)\s+Bond(\d+)/);
  if (!m) return null;
  return { id: +m[1], name: unescapeMd(m[2]), rarity: m[3], element: m[4], trait: m[5], level: +m[6], xp: +m[7],
           power: +m[8], speed: +m[9], vitality: +m[10], hunger: +m[11], bond: +m[12] };
}
function parseDragonSheet(text) {
  if (!text || text.trim() === '404') return null;
  const d = {};
  let m = text.match(/^#\s+(.+?)\s+\(#(\d+)\)/m);
  if (!m) return null;
  d.name = unescapeMd(m[1]); d.id = +m[2];
  m = text.match(/\*\*(\w+)\s+(\w+)\*\*\s+—\s+Trait:\s+(\w+)\s*\|\s*Owner:\s+(g1\w+)/);
  if (m) { d.rarity = m[1]; d.element = m[2]; d.trait = m[3]; d.owner = m[4]; }
  d.soulbound = /Soulbound starter dragon/.test(text);
  m = text.match(/\*\*Level\s+(\d+)\*\*\s+\(([^)]+)\)\s*\|\s*\*\*Power\s+(\d+)\s*\/\s*Speed\s+(\d+)\s*\/\s*Vitality\s+(\d+)\*\*\s+\(cap\s+(\d+)\)/);
  if (m) {
    d.level = +m[1]; d.power = +m[3]; d.speed = +m[4]; d.vitality = +m[5]; d.cap = +m[6];
    const xm = m[2].match(/XP\s+(\d+)\s*\/\s*(\d+)\s+to next/);
    d.xp = xm ? +xm[1] : 0; d.xpNext = xm ? +xm[2] : null;
  }
  m = text.match(/\*\*Hunger\s+(\d+)\*\*\s*\|\s*Growth\s+(\d+)\s*\|\s*Bond level\s+(\d+)\s+\(feed streak\s+(\d+)\s+days\)/);
  if (m) { d.hunger = +m[1]; d.growth = +m[2]; d.bond = +m[3]; d.streak = +m[4]; }
  d.inventory = parseWalletInfo(text);
  return d;
}
function parseWalletRender(text) {
  const out = { inventory: parseWalletInfo(text), dragonIds: [] };
  const re = /^- #(\d+)\s+\*\*/gm; let m;
  while ((m = re.exec(text))) out.dragonIds.push(+m[1]);
  return out;
}
function rarityIndex(name) { return RARITIES.indexOf(name); }
function fightScore(d) {
  const ri = Math.max(0, rarityIndex(d.rarity));
  return Math.floor((d.power * 2 + d.speed + d.vitality) * RARITY_MULT[ri] / 100);
}
function evolveInfo(d, inv) {
  const ri = rarityIndex(d.rarity);
  if (ri < 0 || ri >= 4) return { maxed: true };
  const needLevel = EVOLVE_LEVELS[ri], needShards = EVOLVE_COSTS[ri], kind = EVOLVE_SHARDS[ri];
  const haveShards = inv && inv.shards ? (inv.shards[kind] || 0) : 0;
  return { maxed: false, to: RARITIES[ri + 1], needLevel, needShards, kind, haveShards,
           levelOk: d.level >= needLevel, shardsOk: haveShards >= needShards,
           ready: d.level >= needLevel && haveShards >= needShards };
}

/* ---------------- Adena tx construction ---------------- */
function buildCallMessage(caller, pkg, func, args) {
  return {
    type: '/vm.m_call',
    value: {
      caller: caller,
      send: '',
      max_deposit: MAX_DEPOSIT,
      pkg_path: pkg,
      func: func,
      args: args.map(a => String(a)),
    },
  };
}
function buildDoContractParams(caller, net, func, args) {
  const wanted = func === 'Adventure' ? GAS_WANTED_ADVENTURE : GAS_WANTED;
  return {
    messages: [buildCallMessage(caller, net.pkg, func, args)],
    gasFee: gasFeeFor(wanted),
    gasWanted: wanted,
    memo: 'Dragonhearth',
    networkInfo: { chainId: net.chainId, rpcUrl: net.rpc },
  };
}
const KNOWN_PANICS = [
  'invalid name', 'invalid element', 'you already hatched your starter dragon', 'dragon cap reached',
  'not your dragon', 'stat must be Power, Speed or Vitality', 'training cooldown', 'already trained 3 times today',
  'already foraged today', 'no food', 'already dueled 3 times today', 'tier must be Easy, Normal, Hard or Mystery',
  'already adventured 3 times today', 'item must be Ember Blade', 'you do not own that item',
  'already Mythic', 'needs Level', 'needs ', 'merge needs two different dragons', 'both dragons must be yours',
  'merge needs two dragons of the same rarity', 'cannot merge Mythic', 'soulbound starter dragon cannot be merged',
  'starter dragon is soulbound', 'invalid address', 'recipient already has 5 dragons', 'dragon not found',
];
function extractPanic(text) {
  if (!text) return null;
  for (const p of KNOWN_PANICS) {
    const i = text.indexOf(p);
    if (i >= 0) {
      let s = text.slice(i, i + 220).split('\n')[0].replace(/\\n.*$/, '').trim();
      return s;
    }
  }
  const m = text.match(/panic:?\s*([^\n]{4,200})/i);
  return m ? m[1].trim() : null;
}
function parseTxReturn(deliver) {
  if (!deliver) return null;
  // Accept: Adena data.deliver_tx / deliverTx, RPC tx_result (which IS the
  // deliver result), or a bare ResponseBase.
  const inner = deliver.deliver_tx || deliver.deliverTx || deliver;
  const base = inner.ResponseBase || inner;
  if (base.Data) {
    try { return parseTypedValue(b64decode(base.Data)); } catch (e) { /* fall through */ }
  }
  return null;
}
function adenaErrorText(resp) {
  if (!resp) return 'No response from Adena.';
  const data = resp.data || {};
  const raw = [data.log, data.error && (data.error.message || data.error), resp.message].filter(Boolean).join('\n');
  const panic = extractPanic(raw);
  if (panic) return panic;
  switch (resp.type) {
    case 'TRANSACTION_REJECTED': case 'SIGN_REJECTED': return 'You rejected the transaction in Adena.';
    case 'WALLET_LOCKED': return 'Adena is locked — unlock it and try again.';
    case 'NOT_CONNECTED': return 'Wallet not connected — click Connect Adena first.';
    case 'ACCOUNT_MISMATCH': return 'Connected account does not match — reconnect Adena.';
    case 'UNRESOLVED_TRANSACTION_EXISTS': return 'An Adena pop-up is already open — approve or reject it first.';
    case 'UNADDED_NETWORK': return 'This network is not in Adena yet — use the network toggle to add it.';
    default: return resp.message || 'Transaction failed.';
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { NETWORKS, b64encode, b64decode, rpcCall, abciQuery, parseTypedValue, qeval, qrender, qpkgmeta,
    chainStatus, fetchTx, parseHome, parseWalletInfo, parseDragonInfo, parseDragonSheet, parseWalletRender,
    rarityIndex, fightScore, evolveInfo, buildCallMessage, buildDoContractParams, extractPanic, parseTxReturn, adenaErrorText };
}

/* ---------------- browser UI ---------------- */
if (typeof document !== 'undefined') {
  const $ = (s, el) => (el || document).querySelector(s);
  const state = {
    net: NETWORKS.mainnet, meta: {}, height: 0, day: 0, blockSecs: 3.3,
    home: null, connected: null, balance: null, viewAddr: null,
    inventory: null, myDragons: [], allDragons: [], pending: false,
    mergeSel: new Set(), sheetCache: {}, loadError: null,
  };
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('dh:' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('dh:' + k, JSON.stringify(v)); } catch (e) {} },
  };
  // Daily counters live under a STABLE key (net+addr); the game day is stored
  // inside the record. (Day-in-key lost counters whenever state.day was stale
  // at record time.) On day change, counters reset but lastTrain/armed persist
  // (cooldown and armed gear are block/state based, not day based).
  function dailyKey() { return 'daily2:' + state.net.key + ':' + (state.connected || ''); }
  function freshDaily(day) { return { day: day, trains: {}, lastTrain: {}, duels: 0, advs: 0, forage: false, armed: null, duelWins: 0 }; }
  function daily() {
    // Day not loaded yet: never create/migrate/reset a record against day 0 —
    // the real day arriving later would wipe it (wallet can load before status).
    if (!state.day) return LS.get(dailyKey(), null) || freshDaily(0);
    let d = LS.get(dailyKey(), null);
    if (!d) {
      // Migrate any legacy day-keyed records for today/yesterday, merging maxes.
      d = freshDaily(state.day);
      for (const day of [state.day, state.day - 1, 0]) {
        const old = LS.get(state.net.key + ':' + (state.connected || '') + ':' + day, null);
        if (!old) continue;
        for (const id of Object.keys(old.trains || {})) d.trains[id] = Math.max(d.trains[id] || 0, old.trains[id]);
        for (const id of Object.keys(old.lastTrain || {})) d.lastTrain[id] = Math.max(d.lastTrain[id] || 0, old.lastTrain[id]);
        d.duels = Math.max(d.duels, old.duels || 0); d.advs = Math.max(d.advs, old.advs || 0);
        d.forage = d.forage || !!old.forage; d.armed = d.armed || old.armed || null;
        d.duelWins = Math.max(d.duelWins, old.duelWins || 0);
      }
      LS.set(dailyKey(), d);
    }
    if (state.day > 0 && d.day !== state.day) {
      const keep = { lastTrain: d.lastTrain || {}, armed: d.armed || null };
      d = freshDaily(state.day); d.lastTrain = keep.lastTrain; d.armed = keep.armed;
      LS.set(dailyKey(), d);
    }
    return d;
  }
  function saveDaily(d) { if (!state.day) return; d.day = state.day; LS.set(dailyKey(), d); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function shortAddr(a) { return a ? a.slice(0, 8) + '…' + a.slice(-4) : ''; }
  function isMine() { return state.connected && state.viewAddr === state.connected; }
  function toast(msg, opts) {
    opts = opts || {};
    const t = document.createElement('div');
    t.className = 'toast' + (opts.err ? ' err' : '');
    t.innerHTML = esc(msg) + (opts.tx ? '<div class="tx">TX <a target="_blank" rel="noopener" href="' + esc(opts.txUrl || '#') + '">' + esc(opts.tx) + '</a></div>' : '');
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), opts.err ? 12000 : 9000);
  }
  function dragonSvg(el) {
    const colors = { Ember: '#ff7a3c', Frost: '#7dd3fc', Storm: '#c4b5fd', Stone: '#a8a29e' };
    const c = colors[el] || '#ffb03c';
    return '<svg viewBox="0 0 64 64" aria-hidden="true"><path fill="' + c + '" d="M32 6c2 4 6 6 10 6-2 2-3 4-3 7 6 2 10 8 10 15 0 10-8 18-17 18S15 44 15 34c0-7 4-13 10-15 0-3-1-5-3-7 4 0 8-2 10-6z"/><circle cx="26" cy="32" r="2.6" fill="#160e08"/><circle cx="38" cy="32" r="2.6" fill="#160e08"/><path fill="#160e08" d="M28 42c2 1.6 6 1.6 8 0l-1.4 4h-5.2z"/><path fill="' + c + '" opacity=".55" d="M14 26c-4-2-7-6-8-11 4 1 8 4 10 8zM50 26c4-2 7-6 8-11-4 1-8 4-10 8z"/></svg>';
  }

  /* ----- art (assets/ generated 2026-12-13, page-only) ----- */
  const ART_ELEMENTS = ['Ember', 'Frost', 'Storm', 'Stone', 'Mystery'];
  // Art ships as data URIs in assets.js (GitHub MCP push is text-only);
  // relative assets/ paths remain the fallback for local serving.
  function artUrl(path) { return (typeof window !== 'undefined' && window.DH_ART && window.DH_ART[path]) || path; }
  const ART_STAGES = ['Hatchling', 'Drake', 'Wyrm', 'Ancient', 'Mythic'];
  function dragonArt(el, stage) {
    const e = ART_ELEMENTS.indexOf(el) >= 0 ? el.toLowerCase() : 'mystery';
    const st = ART_STAGES.indexOf(stage) >= 0 ? stage.toLowerCase() : 'hatchling';
    const path = 'assets/dragon-' + e + '-' + st + '.webp';
    // Fall back to the element Hatchling art if a stage asset is missing.
    if (typeof window !== 'undefined' && window.DH_ART && !window.DH_ART[path])
      return artUrl('assets/dragon-' + e + '-hatchling.webp');
    return artUrl(path);
  }
  const ITEM_ART = { 'Food': 'item-food', 'Ember': 'item-shard-ember', 'Frost': 'item-shard-frost', 'Storm': 'item-shard-storm',
    'Mystery': 'item-shard-mystery', 'Ember Blade': 'item-blade', 'Frost Shield': 'item-shield', 'Swift Charm': 'item-charm' };
  function itemArt(name) { return artUrl('assets/' + (ITEM_ART[name] || 'item-food') + '.webp'); }
  function invItem(label, art, count) {
    return '<div class="invitem' + (count > 0 ? '' : ' zero') + '"><img loading="lazy" src="' + art + '" alt="' + esc(label) + '">' +
      '<span class="n">' + esc(label) + '</span><b>' + count + '</b></div>';
  }
  /* Result panel: a persistent modal for Duel/Adventure outcomes, so the
     result is readable after Adena closes — not only a transient toast. */
  function showResult(opts) {
    const outcome = opts.outcome || 'neutral';
    $('#modalbox').innerHTML = '<div class="result">' +
      (opts.element ? '<img class="hero" src="' + dragonArt(opts.element, opts.stage) + '" alt="' + esc(opts.element) + ' dragon">' : '') +
      '<div class="outcome ' + outcome + '">' + esc(opts.title) + '</div>' +
      (opts.text ? '<div class="ret">' + esc(opts.text) + '</div>' : '') +
      (opts.note ? '<p class="small muted">' + esc(opts.note) + '</p>' : '') +
      (opts.tx ? '<p class="tx">TX <a target="_blank" rel="noopener" href="' + esc(opts.txUrl || '#') + '">' + esc(opts.tx) + '</a></p>' : '') +
      '<div class="row" style="justify-content:center;margin-top:10px"><button class="btn primary" id="resultclose">Back to hearth</button></div></div>';
    $('#modal').classList.add('open');
    $('#resultclose').onclick = () => $('#modal').classList.remove('open');
  }
  function outcomeOf(retText) {
    if (!retText) return 'neutral';
    if (/^WIN\b|\bWIN\b|won|captured/i.test(retText)) return 'win';
    if (/^LOSS\b|\bLOSS\b|lost|defeated/i.test(retText)) return 'loss';
    return 'neutral';
  }
  function dragonById(id) { return state.myDragons.find(x => String(x.id) === String(id)) || null; }
  function captureBefore(func, args) {
    const dr = (func === 'Duel' || func === 'Adventure') ? dragonById(args[0]) : null;
    return { element: dr ? dr.element : null, stage: dr ? dr.rarity : null, name: dr ? dr.name : null,
      xp: dr ? dr.xp : null, level: dr ? dr.level : null,
      dragons: state.myDragons.length, food: state.inventory ? state.inventory.food : null,
      shards: state.inventory ? JSON.stringify(state.inventory.shards) : null };
  }
  function describeDelta(func, args, before) {
    // Lost-Adena-response path: infer the result from observed chain state.
    const dr = dragonById(args[0]);
    const bits = [];
    let outcome = 'neutral';
    if (dr && before.xp != null) {
      const dxp = (dr.level > before.level) ? null : dr.xp - before.xp;
      if (dxp != null && dxp > 0) bits.push('+' + dxp + ' XP');
      if (dr.level > before.level) bits.push('leveled up to Lv' + dr.level);
      if (func === 'Duel' && dxp != null) outcome = dxp >= 15 ? 'win' : 'loss'; // win +20 XP, loss +5 XP
    }
    if (func === 'Adventure') {
      if (state.myDragons.length > before.dragons) { bits.push('captured a wild dragon — see your hearth'); outcome = 'win'; }
      if (state.inventory && before.food != null && state.inventory.food !== before.food)
        bits.push('Food ' + before.food + ' → ' + state.inventory.food);
    }
    return { outcome, text: bits.length ? bits.join(' · ') : null };
  }
  function resultPanelFor(func, args, before, retText, hash, txUrl, confirmedOnly) {
    if (func !== 'Duel' && func !== 'Adventure') return;
    const label = func === 'Duel' ? 'Duel' : 'Adventure ' + args[1];
    if (!confirmedOnly) {
      const oc = outcomeOf(retText);
      showResult({ element: before.element, stage: before.stage,
        title: oc === 'win' ? '🏆 ' + label + ' — WIN!' : oc === 'loss' ? label + ' — LOSS' : label + ' result',
        outcome: oc, text: retText || null, tx: hash, txUrl });
    } else {
      const d = describeDelta(func, args, before);
      showResult({ element: before.element, stage: before.stage,
        title: d.outcome === 'win' ? '🏆 ' + label + ' — WIN!' : d.outcome === 'loss' ? label + ' — LOSS' : label + ' confirmed on-chain',
        outcome: d.outcome, text: d.text,
        note: 'Adena did not return the result text, so this is read from your dragon’s on-chain state after the transaction. Full detail is on the dragon card.',
        tx: hash, txUrl });
    }
  }

  /* ----- Adena ----- */
  function adena() { return typeof window !== 'undefined' ? window.adena : null; }
  async function waitAdena(ms) {
    const t0 = Date.now();
    while (!adena() && Date.now() - t0 < (ms || 2500)) await new Promise(r => setTimeout(r, 150));
    return adena();
  }
  async function connectWallet() {
    const a = await waitAdena();
    if (!a) { toast('Adena wallet not detected. Install Adena (adena.app) or open this page in the Adena app browser.', { err: true }); return; }
    try {
      let r = await a.AddEstablish('Dragonhearth');
      if (r.status !== 'success' && r.type !== 'ALREADY_CONNECTED') { toast(adenaErrorText(r), { err: true }); return; }
      await ensureNetwork();
      const acc = await a.GetAccount();
      if (acc.status !== 'success') { toast(adenaErrorText(acc), { err: true }); return; }
      state.connected = acc.data.address;
      state.balance = acc.data.coins || null;
      state.viewAddr = state.connected;
      if (a.On) {
        a.On('changedAccount', async () => { const x = await a.GetAccount(); if (x.status === 'success') { state.connected = x.data.address; state.balance = x.data.coins; state.viewAddr = state.connected; refreshAll(); } });
        a.On('changedNetwork', () => { refreshAll(); });
      }
      toast('Connected: ' + shortAddr(state.connected));
      refreshAll();
    } catch (e) { toast('Connect failed: ' + e.message, { err: true }); }
  }
  let verifiedChainId = null; // avoid re-opening Adena UI on every action
  async function ensureNetwork() {
    const a = adena(); if (!a) return;
    if (verifiedChainId === state.net.chainId) return;
    try {
      const net = await a.GetNetwork();
      if (net.status === 'success' && net.data.chainId === state.net.chainId) { verifiedChainId = state.net.chainId; return; }
      let sw = await a.SwitchNetwork(state.net.chainId);
      if (sw.status !== 'success' && sw.type === 'UNADDED_NETWORK') {
        const add = await a.AddNetwork({ chainId: state.net.chainId, chainName: state.net.label, rpcUrl: state.net.rpc });
        if (add.status === 'success') sw = await a.SwitchNetwork(state.net.chainId);
      }
      if (sw.status === 'success' || sw.type === 'REDUNDANT_CHANGE_REQUEST') verifiedChainId = state.net.chainId;
      else toast('Network switch: ' + adenaErrorText(sw), { err: true });
    } catch (e) { /* networkInfo in DoContract also switches */ }
  }
  async function doCall(func, args, label) {
    if (state.pending) { toast('Still working on the last action — one moment…'); return; }
    if (!state.connected) { toast('Connect Adena first.', { err: true }); return; }
    if (state.meta[state.net.key] && state.meta[state.net.key].status !== 'live') { toast('This realm is still enabling on ' + state.net.label + ' — play on Onyx for now.', { err: true }); return; }
    const a = adena(); if (!a) { toast('Adena not detected.', { err: true }); return; }
    if (func === 'Train') {
      const d = daily();
      const cdLeft = Math.max(0, TRAIN_COOLDOWN - (state.height - (d.lastTrain[args[0]] || 0)));
      if ((d.trains[args[0]] || 0) >= 3) { toast('This dragon already trained 3 times today.', { err: true }); return; }
      if (cdLeft > 0 && (d.lastTrain[args[0]] || 0) > 0) { toast('Training cooldown: ~' + cdLeft + ' blocks (~' + Math.ceil(cdLeft * state.blockSecs) + 's) left.', { err: true }); return; }
    }
    state.pending = true; renderActions();
    // Optimistic counters: Adena-in-Kiwi can lose the DoContract response
    // after broadcast (tx lands, page never hears back). Record at click;
    // roll back only on an explicit failure response.
    recordLocalSuccess(func, args, null, state.height);
    renderActions(); // show the optimistic counter immediately
    const beforeSnap = snapshot();
    const beforeState = captureBefore(func, args);
    let settled = false;
    const poller = setInterval(async () => {
      if (settled || !state.pending) { clearInterval(poller); return; }
      await refreshAll();
      if (!settled && state.pending && snapshot() !== beforeSnap) {
        settled = true; clearInterval(poller);
        state.pending = false; renderActions();
        toast(label + ' confirmed on-chain.');
        resultPanelFor(func, args, beforeState, null, '', null, true);
      }
    }, 6000);
    try {
      // No ensureNetwork here: in Kiwi+Adena, GetNetwork opens the wallet home
      // screen as a detour before every approval. DoContract's networkInfo
      // already carries the target chain and prompts a switch if needed.
      const params = buildDoContractParams(state.connected, state.net, func, args);
      const doTimeout = (typeof window !== 'undefined' && window.__DH_DO_TIMEOUT) || 50000;
      const resp = await Promise.race([
        a.DoContract(params),
        new Promise(r => setTimeout(() => r({ __timeout: true }), doTimeout)),
      ]);
      if (resp && resp.__timeout) {
        if (!settled) {
          settled = true;
          toast('No response from Adena — checking the chain for your ' + label + '…');
          refreshUntilChanged().then(() => {
            if (snapshot() !== beforeSnap) { toast(label + ' confirmed on-chain.'); resultPanelFor(func, args, beforeState, null, '', null, true); }
            else toast(label + ': no on-chain change seen yet — tap Refresh in a moment.', { err: true });
          }).catch(() => {});
        }
        return;
      }
      if (resp.status !== 'success') {
        const msg = adenaErrorText(resp);
        // A rejection in Adena usually follows its simulation error sheet
        // (already trained/foraged/capped) — the optimistic counter is then
        // closer to chain truth than rolling back. Other failures roll back.
        if (!/TRANSACTION_REJECTED|rejected|cancel/i.test(String(resp.type || '') + ' ' + msg)) rollbackLocal(func, args);
        syncFromPanic(func, args, msg);
        toast(label + ' failed: ' + msg, { err: true });
        return;
      }
      const data = resp.data || {};
      const hash = data.hash || '';
      const deliver = data.deliver_tx || data.deliverTx;
      const ret = parseTxReturn(deliver);
      if (func === 'Duel' && ret && /^WIN/.test(ret.value)) { const d = daily(); d.duelWins++; saveDaily(d); }
      if (func === 'Train' && data.height) { const d = daily(); d.lastTrain[args[0]] = Math.max(d.lastTrain[args[0]] || 0, parseInt(data.height, 10) || 0); saveDaily(d); }
      let msg = label + ' succeeded.';
      if (ret && ret.type === 'string') msg = ret.value;
      else if (ret && ret.type === 'int') msg = label + ' done (returned ' + ret.value + ').';
      const txUrl = state.net.explorerTx ? state.net.explorerTx + hash : state.net.gnoweb + '/r/' + state.net.pkg.slice(9);
      toast(msg, { tx: hash, txUrl });
      resultPanelFor(func, args, beforeState, ret && ret.type === 'string' ? ret.value : null, hash, txUrl, false);
      // Unlock the UI as soon as the tx commits; state refresh runs in background.
      state.pending = false; renderActions();
      if (func === 'Train') {
        // Anchor the cooldown to a fresh chain height (>= tx height) so the
        // local timer can never run ahead of the realm's.
        chainStatus(state.net.rpc).then(st => {
          state.height = st.height;
          const d = daily();
          d.lastTrain[args[0]] = Math.max(d.lastTrain[args[0]] || 0, st.height);
          saveDaily(d); renderHearth();
        }).catch(() => {});
      }
      refreshUntilChanged().catch(() => {});
    } catch (e) {
      rollbackLocal(func, args);
      toast(label + ' failed: ' + e.message, { err: true });
    } finally {
      settled = true; clearInterval(poller);
      state.pending = false;
      try { renderActions(); } catch (e2) {}
    }
  }
  function rollbackLocal(func, args) {
    const d = daily();
    if (func === 'Train') d.trains[args[0]] = Math.max(0, (d.trains[args[0]] || 0) - 1);
    if (func === 'Duel') d.duels = Math.max(0, d.duels - 1);
    if (func === 'Adventure') d.advs = Math.max(0, d.advs - 1);
    if (func === 'ClaimFood') d.forage = false;
    if (func === 'UseEquipment') d.armed = null;
    saveDaily(d);
  }
  function syncFromPanic(func, args, msg) {
    const d = daily();
    if (/training cooldown/.test(msg)) d.lastTrain[args[0]] = state.height; // restart local cooldown from now
    if (/already trained 3 times/.test(msg)) d.trains[args[0]] = 3;
    if (/already dueled 3 times/.test(msg)) d.duels = 3;
    if (/already adventured 3 times/.test(msg)) d.advs = 3;
    if (/already foraged/.test(msg)) d.forage = true;
    saveDaily(d);
  }
  function recordLocalSuccess(func, args, ret, height) {
    const d = daily();
    const h = Math.max(parseInt(height, 10) || 0, state.height);
    if (func === 'Train') { d.trains[args[0]] = (d.trains[args[0]] || 0) + 1; d.lastTrain[args[0]] = h; }
    if (func === 'Duel') { d.duels++; if (ret && /^WIN/.test(ret.value)) d.duelWins++; }
    if (func === 'Adventure') { d.advs++; if (d.armed && String(d.armed.dragonId) === String(args[0]) && (args[1] === 'Hard' || args[1] === 'Mystery')) d.armed = null; }
    if (func === 'ClaimFood') d.forage = true;
    if (func === 'UseEquipment') d.armed = { item: args[1], dragonId: args[0] };
    saveDaily(d);
  }

  /* ----- data loading ----- */
  async function loadMeta() {
    // Parallel: one dead RPC must not block the other network's meta.
    await Promise.all(Object.keys(NETWORKS).map(async k => {
      try { state.meta[k] = await qpkgmeta(NETWORKS[k].rpc, NETWORKS[k].pkg); } catch (e) { state.meta[k] = null; }
    }));
  }
  async function loadBoards() {
    const text = await qrender(state.net.rpc, state.net.pkg, '');
    state.home = parseHome(text);
    state.allDragons = state.home.all.slice();
    // Home render caps the list at 50; top up via DragonInfo if supply exceeds it.
    if (state.home.alive > state.allDragons.length) {
      const have = new Set(state.allDragons.map(d => d.id));
      const total = (await qeval(state.net.rpc, state.net.pkg, 'TotalDragons()')).value;
      const jobs = [];
      for (let id = 0; id < total && jobs.length < 150; id++) {
        if (!have.has(id)) jobs.push(qeval(state.net.rpc, state.net.pkg, 'DragonInfo(' + id + ')').then(r => { const d = parseDragonInfo(r.value); if (d) state.allDragons.push(d); }).catch(() => {}));
      }
      await Promise.all(jobs);
      state.allDragons.sort((a, b) => a.id - b.id);
    }
  }
  async function loadWallet(addr) {
    state.viewAddr = addr;
    state.sheetCache = {};
    const text = await qrender(state.net.rpc, state.net.pkg, 'wallet/' + addr);
    const w = parseWalletRender(text);
    state.inventory = w.inventory;
    const sheets = await Promise.all(w.dragonIds.map(id => qrender(state.net.rpc, state.net.pkg, 'dragon/' + id).then(parseDragonSheet).catch(() => null)));
    state.myDragons = sheets.filter(Boolean);
    state.myDragons.forEach(d => { state.sheetCache[d.id] = d; });
  }
  let refreshing = false, refreshQueued = false;
  async function refreshAll() {
    // Reentrancy-safe: overlapping refresh requests collapse into one extra pass.
    if (refreshing) { refreshQueued = true; return; }
    refreshing = true;
    const rb = $('#refreshbtn');
    if (rb) { rb.disabled = true; rb.textContent = 'Refreshing…'; }
    try {
      // Each part loads independently and renders as it lands: a slow or dead
      // RPC degrades one section, never the page, and never blocks buttons.
      renderHeader();
      let firstErr = null;
      const jobs = [
        chainStatus(state.net.rpc).then(st => { state.height = st.height; state.day = Math.floor(st.height / BLOCKS_PER_DAY); renderHeader(); }).catch(e => { firstErr = firstErr || e; }),
        loadBoards().then(() => renderBoards()).catch(e => { firstErr = firstErr || e; }),
      ];
      if (state.viewAddr) jobs.push(loadWallet(state.viewAddr).then(() => { renderHearth(); renderHeader(); }).catch(e => { firstErr = firstErr || e; }));
      await Promise.all(jobs);
      state.loadError = firstErr ? firstErr.message : null;
      renderAll();
      if (firstErr && !state.loadErrorShown) {
        state.loadErrorShown = true;
        toast('Could not load chain data: ' + firstErr.message + ' — auto-retrying.', { err: true });
        setTimeout(() => { refreshAll().catch(() => {}); }, 8000);
      }
      if (!firstErr) state.loadErrorShown = false;
    } finally {
      refreshing = false;
      if (rb) { rb.disabled = false; rb.textContent = '↻ Refresh'; }
      if (refreshQueued) { refreshQueued = false; refreshAll().catch(() => {}); }
    }
  }
  function snapshot() { return JSON.stringify([state.home, state.inventory, state.myDragons]); }
  async function refreshUntilChanged() {
    // DoContract resolves on commit, so state normally reflects immediately;
    // poll briefly to absorb RPC lag, then move on. Never blocks the UI.
    const before = snapshot();
    for (let i = 0; i < 3; i++) {
      await refreshAll();
      if (snapshot() !== before) return;
      await new Promise(r => setTimeout(r, 2500));
    }
  }

  /* ----- rendering ----- */
  function fmtBalance(coins) {
    if (!coins) return '';
    const m = String(coins).match(/(\d+)ugnot/);
    if (!m) return esc(coins);
    return (parseInt(m[1], 10) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 3 }) + ' GNOT';
  }
  function renderHeader() {
    $('#net-onyx').classList.toggle('active', state.net.key === 'onyx');
    $('#net-mainnet').classList.toggle('active', state.net.key === 'mainnet');
    const meta = state.meta[state.net.key];
    $('#chainmeta').innerHTML = state.height > 0
      ? '<b>' + esc(state.net.label) + '</b> · block ' + state.height.toLocaleString() +
        ' · game day ' + state.day + (meta ? ' · realm ' + esc(meta.status) : '')
      : '<b>' + esc(state.net.label) + '</b> · ' + (state.loadError ? 'RPC unreachable (' + esc(state.loadError) + ') — auto-retrying, or tap Refresh' : 'connecting…');
    const cb = $('#connectbtn');
    if (state.connected) {
      cb.textContent = 'Connected';
      $('#walletinfo').innerHTML = '<span class="addr">' + esc(shortAddr(state.connected)) + '</span>' +
        (state.balance ? ' · ' + fmtBalance(state.balance) : '');
    } else {
      cb.textContent = 'Connect Adena';
      $('#walletinfo').textContent = adena() ? '' : 'Adena not detected — read-only mode';
    }
    const mb = $('#mainnetbanner');
    const mm = state.meta.mainnet;
    if (mm && mm.status !== 'live') {
      mb.style.display = 'block';
      mb.textContent = 'Mainnet realm is deployed and awaiting GPAS enablement — play on Onyx Testnet meanwhile. This page switches mainnet play on automatically once the realm is live.';
    } else mb.style.display = 'none';
    const fb = $('#faucetbanner');
    if (state.net.key === 'onyx' && state.connected && state.balance && /(\d+)ugnot/.test(state.balance) && parseInt(state.balance.match(/(\d+)ugnot/)[1], 10) < 2000000) {
      fb.style.display = 'block';
      fb.innerHTML = 'Low testnet balance — get free Onyx GNOT from the <a target="_blank" rel="noopener" href="' + state.net.faucet + '">Gno faucet</a> (paste your address), then Hatch.';
    } else fb.style.display = 'none';
  }
  function guidance() {
    const out = [];
    if (!state.connected) return ['Connect Adena to play — or browse the boards below in read-only mode.'];
    if (!isMine()) return ['You are viewing another hearth (read-only). Connect that wallet to play its dragons.'];
    const d = daily();
    const starter = state.myDragons.find(x => x.soulbound);
    if (!starter) out.push('<b>Start here:</b> hatch your free starter dragon below.');
    if (!d.forage) out.push('<b>Daily:</b> ClaimFood is ready — forage 1 Food.');
    for (const dr of state.myDragons) {
      const ev = evolveInfo(dr, state.inventory);
      if (ev.ready) out.push('<b>' + esc(dr.name) + '</b> can evolve into a ' + ev.to + ' now!');
      else if (dr.hunger < 30) out.push('<b>' + esc(dr.name) + '</b> is hungry (' + dr.hunger + ') — feed before training, dueling or adventuring (hunger halves XP and cuts fight score).');
    }
    if (state.inventory && GEAR.some(g => state.inventory.gear[g] > 0) && d.advs < 3 && !d.armed)
      out.push('You own gear — arm it on a dragon before a <b>Hard</b> adventure (gear is consumed on that run).');
    if (d.advs >= 3 && d.duels >= 3) out.push('Daily adventures and duels are done. Come back tomorrow — a new game day starts in about ' + hoursToNextDay() + '.');
    return out;
  }
  function hoursToNextDay() {
    const left = BLOCKS_PER_DAY - (state.height % BLOCKS_PER_DAY);
    const hrs = left * state.blockSecs / 3600;
    return hrs < 1 ? Math.max(1, Math.round(hrs * 60)) + ' min' : hrs.toFixed(1) + ' h';
  }
  function renderHearth() {
    const el = $('#hearth');
    if (!state.viewAddr) { el.innerHTML = '<p class="muted">Connect Adena, or enter any wallet address below to view its hearth.</p>'; return; }
    const inv = state.inventory;
    const d = daily();
    const mine = isMine();
    let h = '<div class="row" style="justify-content:space-between"><div>Hearth of <span class="addr">' + esc(state.viewAddr) + '</span>' +
      (mine ? '' : ' <span class="badge soul">read-only</span>') + '</div>';
    if (mine) h += '<button class="btn ember" id="claimfood" ' + (d.forage || state.pending ? 'disabled' : '') + '>' + (d.forage ? 'Food foraged today ✓' : 'ClaimFood — forage 1 Food') + '</button>';
    h += '</div>';
    if (inv) {
      h += '<div class="invgrid">' +
        invItem('Food', itemArt('Food'), inv.food) +
        invItem('Ember shard', itemArt('Ember'), inv.shards.Ember) +
        invItem('Frost shard', itemArt('Frost'), inv.shards.Frost) +
        invItem('Storm shard', itemArt('Storm'), inv.shards.Storm) +
        invItem('Mystery shard', itemArt('Mystery'), inv.shards.Mystery) +
        invItem('Ember Blade', itemArt('Ember Blade'), inv.gear['Ember Blade']) +
        invItem('Frost Shield', itemArt('Frost Shield'), inv.gear['Frost Shield']) +
        invItem('Swift Charm', itemArt('Swift Charm'), inv.gear['Swift Charm']) +
        '</div>' +
        '<div class="chips" style="margin-top:10px">' +
        '<span class="chip">Duels today <b>' + d.duels + '/3</b></span>' +
        '<span class="chip">Adventures today <b>' + d.advs + '/3</b></span></div>';
    }
    const starter = state.myDragons.find(x => x.soulbound);
    if (mine && !starter) {
      h += '<div class="card" style="margin-top:14px"><h3 style="margin:0 0 8px">🥚 Hatch your free starter dragon</h3>' +
        '<p class="muted small">One soulbound Hatchling per wallet. Element picks your bonus training stat: Ember→Power, Storm→Speed, Frost/Stone→Vitality.</p>' +
        '<div class="row"><input type="text" id="hatchname" class="grow" maxlength="24" placeholder="Dragon name (letters, digits, spaces, - and \')">' +
        '<select id="hatchelement">' + ELEMENTS.map(e => '<option>' + e + '</option>').join('') + '</select>' +
        '<button class="btn primary" id="hatchbtn" ' + (state.pending ? 'disabled' : '') + '>Hatch</button></div></div>';
    }
    if (state.myDragons.length === 0) h += '<p class="muted" style="margin-top:12px">No dragons in this hearth yet.</p>';
    h += '<div class="grid" style="margin-top:14px">' + state.myDragons.map(dr => dragonCard(dr, mine)).join('') + '</div>';
    if (mine && state.myDragons.filter(x => !x.soulbound && rarityIndex(x.rarity) < 4).length >= 2) {
      h += '<div class="mergebar card" id="mergebar"></div>';
    }
    el.innerHTML = h;
    wireHearth();
  }
  function dragonCard(dr, mine) {
    const d = daily();
    const ev = evolveInfo(dr, state.inventory);
    const trains = d.trains[dr.id] || 0;
    const lastTrain = d.lastTrain[dr.id] || 0;
    const cdLeft = Math.max(0, TRAIN_COOLDOWN - (state.height - lastTrain));
    const armed = d.armed && String(d.armed.dragonId) === String(dr.id);
    const xpPct = dr.xpNext ? Math.min(100, dr.xp * 100 / dr.xpNext) : 100;
    let h = '<div class="card dragon r' + Math.max(0, rarityIndex(dr.rarity)) + '" data-id="' + dr.id + '">' +
      '<div class="dragon-art"><img loading="lazy" src="' + dragonArt(dr.element, dr.rarity) + '" alt="' + esc(dr.element) + ' dragon ' + esc(dr.name) + '">' +
      '<span class="stage">' + esc(dr.rarity) + ' · ' + esc(dr.element) + '</span></div><div class="head"><div>' +
      '<p class="dname">' + esc(dr.name) + ' <span class="muted">#' + dr.id + '</span></p>' +
      '<div class="dsub"><span class="badge rarity">' + esc(dr.rarity) + '</span> ' + esc(dr.element) + ' · ' + esc(dr.trait) +
      (dr.soulbound ? ' <span class="badge soul">soulbound</span>' : '') + (armed ? ' <span class="badge armed"><img src="' + itemArt(d.armed.item) + '" alt="">armed: ' + esc(d.armed.item) + '</span>' : '') + '</div>' +
      '<div class="dsub">Lv' + dr.level + ' · score ' + fightScore(dr) + ' · Bond ' + (dr.bond || 0) + ' · streak ' + (dr.streak || 0) + 'd</div></div></div>';
    h += '<div class="bars"><div class="barlabel"><span>XP</span><span>' + (dr.xpNext ? dr.xp + ' / ' + dr.xpNext : 'MAX LEVEL') + '</span></div>' +
      '<div class="bar"><i style="width:' + xpPct + '%"></i></div>' +
      '<div class="barlabel"><span>Hunger</span><span>' + dr.hunger + (dr.hunger < 30 ? ' — feed first!' : '') + '</span></div>' +
      '<div class="bar hunger' + (dr.hunger < 30 ? ' low' : '') + '"><i style="width:' + dr.hunger + '%"></i></div></div>';
    h += '<div class="stats"><div class="stat"><b>' + dr.power + '</b><span>Power</span></div>' +
      '<div class="stat"><b>' + dr.speed + '</b><span>Speed</span></div><div class="stat"><b>' + dr.vitality + '</b><span>Vitality</span></div>' +
      '<div class="stat"><b>' + (dr.cap || RARITY_CAPS[rarityIndex(dr.rarity)]) + '</b><span>Cap</span></div></div>';
    if (!ev.maxed) {
      h += '<div class="evo' + (ev.ready ? ' ready' : '') + '">Next evolve: <b>' + ev.to + '</b> at Lv' + ev.needLevel + ' + ' + ev.needShards + ' ' + ev.kind +
        ' shards — you have Lv' + dr.level + ', ' + ev.haveShards + ' ' + ev.kind + (ev.ready ? ' · <b>READY!</b>' : '') + '</div>';
    } else h += '<div class="evo">Mythic — highest rarity.</div>';
    if (mine) {
      const dis = state.pending ? ' disabled' : '';
      h += '<div class="actions">' +
        '<button class="btn small" data-act="feed" ' + ((state.inventory && state.inventory.food < 1) || state.pending ? 'disabled' : '') + '>Feed (+30 hunger)</button>' +
        ['Power', 'Speed', 'Vitality'].map(s => '<button class="btn small" data-act="train" data-stat="' + s + '" ' +
          (trains >= 3 || cdLeft > 0 || state.pending ? 'disabled' : '') + '>Train ' + s + (s === ELEMENT_STAT[dr.element] ? ' ★' : '') + '</button>').join('') +
        '<button class="btn small" data-act="duel" ' + (d.duels >= 3 || state.pending ? 'disabled' : '') + '>Duel</button>' +
        '<button class="btn small' + (ev.ready ? ' primary glow' : '') + '" data-act="evolve" ' + (!ev.ready || state.pending ? 'disabled' : '') + '>Evolve</button></div>';
      h += '<div class="actions"><span class="small muted" style="align-self:center">Adventure:</span>' +
        ['Easy', 'Normal', 'Hard', 'Mystery'].map(t => '<button class="btn small" data-act="adv" data-tier="' + t + '" ' + (d.advs >= 3 || state.pending ? 'disabled' : '') + '>' + t + '</button>').join('') + '</div>';
      h += '<div class="actions"><span class="small muted" style="align-self:center">Arm gear (Hard):</span>' +
        GEAR.map(g => '<button class="btn small" data-act="arm" data-item="' + g + '" ' +
          ((state.inventory && state.inventory.gear[g] < 1) || state.pending ? 'disabled' : '') + '>' + g + ' (' + (state.inventory ? state.inventory.gear[g] : 0) + ')</button>').join('') + '</div>';
      h += '<div class="hint">Trains today: <b>' + trains + '/3</b>' + (cdLeft > 0 ? ' · cooldown <b>' + cdLeft + ' blocks</b> (~' + Math.ceil(cdLeft * state.blockSecs) + 's)' : '') +
        ' · ★ = element stat (+5 bonus XP)' + (dr.hunger < 30 ? ' · <b>hungry: XP halved</b>' : '') + '</div>';
      if (!dr.soulbound && rarityIndex(dr.rarity) < 4) {
        h += '<div class="actions"><button class="btn small" data-act="mergesel">' + (state.mergeSel.has(dr.id) ? '✓ Selected for merge' : 'Select for merge') + '</button></div>';
      }
      if (!dr.soulbound) {
        h += '<details class="transfer"><summary>Transfer this dragon…</summary><div class="row" style="margin-top:8px">' +
          '<input type="text" class="grow" data-transfer-to placeholder="Recipient g1… address">' +
          '<button class="btn small danger" data-act="transfer">Transfer</button></div>' +
          '<div class="hint">Recipient must have fewer than 5 dragons. This cannot be undone.</div></details>';
      }
    }
    h += '</div>';
    return h;
  }
  function renderMergeBar() {
    const bar = $('#mergebar'); if (!bar) return;
    const sel = state.myDragons.filter(x => state.mergeSel.has(x.id));
    if (sel.length !== 2) { bar.className = 'mergebar card'; bar.innerHTML = ''; return; }
    const [a, b] = sel;
    const ok = a.rarity === b.rarity && !a.soulbound && !b.soulbound && rarityIndex(a.rarity) < 4;
    bar.className = 'mergebar card on';
    bar.innerHTML = '<b>Merge:</b> ' + esc(a.name) + ' (#' + a.id + ') + ' + esc(b.name) + ' (#' + b.id + ')' +
      (ok ? ' → one <b>' + RARITIES[rarityIndex(a.rarity) + 1] + '</b> at Lv1, stats averaged +5. <b>Both dragons are burned.</b>' :
        ' — merge needs two non-soulbound dragons of the same rarity.') +
      ' <button class="btn ember" id="mergebtn" ' + (ok && !state.pending ? '' : 'disabled') + '>Merge</button> <button class="btn" id="mergeclear">Clear</button>';
    const mb = $('#mergebtn'); if (mb) mb.onclick = () => { if (confirm('Merge ' + a.name + ' and ' + b.name + '? Both will be burned and replaced by one ' + RARITIES[rarityIndex(a.rarity) + 1] + '.')) doCall('Merge', [a.id, b.id], 'Merge'); };
    const mc = $('#mergeclear'); if (mc) mc.onclick = () => { state.mergeSel.clear(); renderHearth(); };
  }
  function wireHearth() {
    const cf = $('#claimfood'); if (cf) cf.onclick = () => doCall('ClaimFood', [], 'ClaimFood');
    const hb = $('#hatchbtn');
    if (hb) hb.onclick = () => {
      const name = $('#hatchname').value.trim();
      if (!/^[A-Za-z0-9 '\-]{1,24}$/.test(name)) { toast('Name must be 1–24 chars: letters, digits, spaces, - and \'.', { err: true }); return; }
      doCall('Hatch', [name, $('#hatchelement').value], 'Hatch');
    };
    document.querySelectorAll('.dragon').forEach(card => {
      const id = +card.dataset.id;
      card.querySelectorAll('[data-act]').forEach(btn => {
        btn.onclick = () => {
          const act = btn.dataset.act;
          if (act === 'feed') doCall('Feed', [id], 'Feed');
          else if (act === 'train') doCall('Train', [id, btn.dataset.stat], 'Train ' + btn.dataset.stat);
          else if (act === 'duel') doCall('Duel', [id], 'Duel');
          else if (act === 'evolve') doCall('Evolve', [id], 'Evolve');
          else if (act === 'adv') doCall('Adventure', [id, btn.dataset.tier], 'Adventure ' + btn.dataset.tier);
          else if (act === 'arm') doCall('UseEquipment', [id, btn.dataset.item], 'Arm ' + btn.dataset.item);
          else if (act === 'mergesel') { state.mergeSel.has(id) ? state.mergeSel.delete(id) : state.mergeSel.add(id); renderHearth(); }
          else if (act === 'transfer') {
            const to = card.querySelector('[data-transfer-to]').value.trim();
            if (!/^g1[0-9a-z]{38}$/.test(to)) { toast('Enter a valid g1… recipient address (40 chars).', { err: true }); return; }
            if (confirm('Transfer dragon #' + id + ' to ' + to + '? This cannot be undone.')) doCall('Transfer', [id, to], 'Transfer');
          }
        };
      });
    });
    renderMergeBar();
  }
  function renderBoards() {
    const home = state.home;
    if (!home) {
      const msg = state.loadError
        ? '<p class="muted">Chain data unavailable right now (' + esc(state.loadError) + '). Auto-retrying — or tap Refresh. If this network stays down, try the other one above.</p>'
        : '<p class="muted">Loading…</p>';
      $('#hall').innerHTML = msg; $('#alldragons').innerHTML = msg;
      return;
    }
    $('#boardmeta').textContent = 'Dragons hatched (all time): ' + home.hatched + ' · Alive now (DRGN supply): ' + home.alive;
    $('#hall').innerHTML = home.hall.length ? '<table><tr><th>#</th><th>Dragon</th><th>Rarity</th><th>Lv</th><th>Score</th><th>Owner</th></tr>' +
      home.hall.map(x => '<tr class="clickable" data-dragon="' + x.id + '"><td>' + x.rank + '</td><td><img class="thumb" loading="lazy" src="' + dragonArt(x.element, x.rarity) + '" alt="' + esc(x.element) + ' dragon"><b>' + esc(x.name) + '</b> <span class="muted">#' + x.id + '</span></td><td>' + esc(x.rarity) + ' ' + esc(x.element) + '</td><td>' + x.level + '</td><td class="score">' + x.score + '</td><td class="addr">' + esc(shortAddr(x.owner)) + '</td></tr>').join('') + '</table>'
      : '<p class="muted">No dragons yet — hatch the first one!</p>';
    $('#alldragons').innerHTML = state.allDragons.length ? '<table><tr><th>Dragon</th><th>Rarity</th><th>Trait</th><th>Lv</th><th>P/S/V</th><th>Score</th></tr>' +
      state.allDragons.map(x => '<tr class="clickable" data-dragon="' + x.id + '"><td><img class="thumb" loading="lazy" src="' + dragonArt(x.element, x.rarity) + '" alt="' + esc(x.element) + ' dragon"><b>' + esc(x.name) + '</b> <span class="muted">#' + x.id + '</span></td><td>' + esc(x.rarity) + ' ' + esc(x.element) + '</td><td>' + esc(x.trait) + '</td><td>' + x.level + '</td><td>' + x.power + '/' + x.speed + '/' + x.vitality + '</td><td class="score">' + fightScore(x) + '</td></tr>').join('') + '</table>'
      : '<p class="muted">None yet.</p>';
    document.querySelectorAll('[data-dragon]').forEach(tr => { tr.onclick = () => showDragon(+tr.dataset.dragon); });
  }
  async function showDragon(id) {
    try {
      const sheet = parseDragonSheet(await qrender(state.net.rpc, state.net.pkg, 'dragon/' + id));
      if (!sheet) { toast('Dragon #' + id + ' not found (it may have been merged away).', { err: true }); return; }
      const ev = evolveInfo(sheet, sheet.inventory);
      $('#modalbox').innerHTML = '<div class="dragon-art"><img src="' + dragonArt(sheet.element, sheet.rarity) + '" alt="' + esc(sheet.element) + ' dragon ' + esc(sheet.name) + '">' +
        '<span class="stage">' + esc(sheet.rarity) + ' · ' + esc(sheet.element) + '</span></div>' +
        '<div class="head" style="display:flex;gap:12px;align-items:center">' +
        '<div><p class="dname">' + esc(sheet.name) + ' <span class="muted">#' + sheet.id + '</span></p><div class="dsub">' + esc(sheet.rarity) + ' ' + esc(sheet.element) + ' · ' + esc(sheet.trait) + (sheet.soulbound ? ' · soulbound' : '') + '</div></div></div>' +
        '<p>Lv' + sheet.level + ' · P' + sheet.power + '/S' + sheet.speed + '/V' + sheet.vitality + ' (cap ' + sheet.cap + ') · Hunger ' + sheet.hunger + ' · Growth ' + sheet.growth + ' · Bond ' + sheet.bond + ' · streak ' + sheet.streak + 'd · score ' + fightScore(sheet) + '</p>' +
        (ev.maxed ? '<p>Mythic — highest rarity.</p>' : '<p>Next evolve: ' + ev.to + ' at Lv' + ev.needLevel + ' + ' + ev.needShards + ' ' + ev.kind + ' shards (has Lv' + sheet.level + ', ' + ev.haveShards + ').</p>') +
        '<p class="small muted">Owner <span class="addr">' + esc(sheet.owner) + '</span></p>' +
        '<div class="row"><button class="btn small" id="viewowner">View owner hearth</button>' +
        '<a class="btn small" target="_blank" rel="noopener" href="' + state.net.gnoweb + '/r/' + state.net.pkg.slice(9) + ':dragon/' + sheet.id + '">Open on gnoweb</a>' +
        '<button class="btn small" id="modalclose">Close</button></div>';
      $('#modal').classList.add('open');
      $('#modalclose').onclick = () => $('#modal').classList.remove('open');
      $('#viewowner').onclick = async () => { $('#modal').classList.remove('open'); await loadWallet(sheet.owner); renderAll(); document.getElementById('hearthsec').scrollIntoView({ behavior: 'smooth' }); };
    } catch (e) { toast('Could not load dragon: ' + e.message, { err: true }); }
  }
  function renderActions() { renderHeader(); renderHearth(); }
  function renderAll() {
    renderHeader();
    $('#guidance').innerHTML = guidance().map(g => '<div>🔥 ' + g + '</div>').join('');
    renderHearth();
    renderBoards();
    $('#realm-links').innerHTML =
      '<a target="_blank" rel="noopener" href="' + state.net.gnoweb + '/r/' + state.net.pkg.slice(9) + '">Realm on gnoweb</a> · ' +
      '<a target="_blank" rel="noopener" href="https://github.com/Velt89/dragonhearth">GitHub repo</a> · ' +
      '<a target="_blank" rel="noopener" href="https://dorahacks.io/build/52861">DoraHacks Build 52861</a>' +
      (state.net.faucet ? ' · <a target="_blank" rel="noopener" href="' + state.net.faucet + '">Testnet faucet</a>' : '');
  }
  async function setNetwork(key) {
    state.net = NETWORKS[key];
    state.mergeSel.clear();
    if (state.connected) await ensureNetwork();
    await refreshAll();
  }
  document.addEventListener('DOMContentLoaded', async () => {
    $('#connectbtn').onclick = connectWallet;
    $('#net-onyx').onclick = () => setNetwork('onyx');
    $('#net-mainnet').onclick = () => setNetwork('mainnet');
    $('#refreshbtn').onclick = refreshAll;
    $('#viewbtn').onclick = async () => {
      const a = $('#viewaddr').value.trim();
      if (!/^g1[0-9a-z]{38}$/.test(a)) { toast('Enter a valid g1… address (40 chars).', { err: true }); return; }
      await loadWallet(a); renderAll();
    };
    $('#modal').addEventListener('click', e => { if (e.target.id === 'modal') $('#modal').classList.remove('open'); });
    const bannerEl = document.querySelector('header.bannerart');
    if (bannerEl && window.DH_ART && window.DH_ART['assets/banner.webp'])
      bannerEl.style.backgroundImage = 'linear-gradient(180deg,rgba(22,14,8,.25),rgba(22,14,8,.88)),url("' + window.DH_ART['assets/banner.webp'] + '")';
    // Render the shell immediately; never block first paint on RPC health.
    renderAll();
    refreshAll();
    loadMeta().then(() => {
      // Default stays mainnet (judges review mainnet); only fall back to Onyx
      // if mainnet meta actually loaded and says the realm is not live.
      if (state.meta.mainnet && state.meta.mainnet.status !== 'live' && state.net.key === 'mainnet') {
        state.net = NETWORKS.onyx; refreshAll();
      } else renderHeader();
    });
    // Silent reconnect if Adena already trusts this site.
    const a = await waitAdena(1200);
    if (a) {
      try {
        const acc = await a.GetAccount();
        if (acc.status === 'success' && acc.data && acc.data.address) {
          state.connected = acc.data.address; state.balance = acc.data.coins;
          if (!state.viewAddr) state.viewAddr = state.connected;
          await refreshAll();
        }
      } catch (e) {}
    }
    setInterval(async () => {
      if (document.hidden || refreshing) return;
      try {
        const st = await chainStatus(state.net.rpc);
        const newDay = Math.floor(st.height / BLOCKS_PER_DAY);
        if (newDay !== state.day) { state.height = st.height; state.day = newDay; refreshAll(); }
        else { state.height = st.height; renderHeader(); renderHearth(); } // keeps cooldown countdown live
      } catch (e) {}
    }, 15000);
  });
}
