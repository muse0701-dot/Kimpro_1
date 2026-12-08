// Multi-player test: N browser contexts share a fake `room` capability relayed through Node.
const { chromium } = require('playwright');
const N = +process.argv[2] || 3, HANDS = +process.argv[3] || 8, DAWN = process.argv[4] === 'dawn';
const rooms = new Map(); // name -> Map(peer -> presence)
const pages = new Map(); // peer -> page
let seq = 0;
const snapshot = name => [...(rooms.get(name) || new Map()).entries()].map(([peer, presence]) => ({ peer, presence }));
async function deliver(peer, payload) { const pg = pages.get(peer); if (pg) await pg.evaluate(p => window.__deliver && window.__deliver(p), payload).catch(() => {}); }
async function fanout(name, payload) { for (const peer of (rooms.get(name) || new Map()).keys()) await deliver(peer, payload); }
async function hub(peer, m) {
  if (m.op === 'join') { if (!rooms.has(m.room)) rooms.set(m.room, new Map()); rooms.get(m.room).set(peer, {}); await fanout(m.room, { kind: 'peers', room: m.room, peers: snapshot(m.room), joined: [peer], left: [] }); }
  if (m.op === 'leave') { const r = rooms.get(m.room); if (r) { r.delete(peer); await fanout(m.room, { kind: 'peers', room: m.room, peers: snapshot(m.room), joined: [], left: [peer] }); await deliver(peer, { kind: 'peers', room: m.room, peers: [], joined: [], left: [] }); } }
  if (m.op === 'presence') { const r = rooms.get(m.room); if (!r) return; r.set(peer, Object.assign({}, r.get(peer), m.patch)); await fanout(m.room, { kind: 'peers', room: m.room, peers: snapshot(m.room), joined: [], left: [] }); }
  if (m.op === 'emit') { if (JSON.stringify(m.data).length > 4096) console.log('OVERSIZE', m.topic, JSON.stringify(m.data).length); await fanout(m.room, { kind: 'msg', room: m.room, topic: m.topic, data: m.data, peer }); }
}
const MOCK = (myPeer) => {
  const st = {}; // room -> {peers, peerL, topics}
  const mk = name => {
    if (st[name]) return st[name].api;
    const R = st[name] = { peers: Object.freeze([]), peerL: [], topics: {} };
    const toPeer = x => Object.freeze({ peer: x.peer, by: null, isMe: x.peer === myPeer, sameTab: x.peer === myPeer, kind: 'viewer', guest: false, presence: Object.freeze(x.presence || {}), updatedAt: Date.now() });
    R.apply = p => { R.peers = Object.freeze(p.peers.map(toPeer)); const ch = { peers: R.peers, joined: R.peers.filter(x => p.joined.includes(x.peer)), left: p.left.map(peer => toPeer({ peer })), updated: [] }; R.peerL.forEach(f => f(ch)); };
    R.msg = p => (R.topics[p.topic] || []).forEach(f => f({ topic: p.topic, data: p.data, peer: p.peer, by: null, isMe: p.peer === myPeer, sameTab: p.peer === myPeer, kind: 'viewer', guest: false }));
    R.api = {
      name, emit: (topic, data) => window.__hub({ op: 'emit', room: name, topic, data }),
      on: (topic, fn) => { (R.topics[topic] = R.topics[topic] || []).push(fn); return () => {}; },
      presence: patch => window.__hub({ op: 'presence', room: name, patch }),
      peers: () => R.peers, onPeers: fn => { R.peerL.push(fn); setTimeout(() => fn({ peers: R.peers, joined: R.peers, left: [], updated: [] }), 0); return () => {}; },
      connected: () => true, onConnection: fn => { setTimeout(() => fn(true), 0); return () => {}; },
      leave: () => window.__hub({ op: 'leave', room: name }),
      join: async n => { await window.__hub({ op: 'join', room: n }); return mk(n); },
    };
    return R.api;
  };
  window.__deliver = p => { const R = st[p.room]; if (!R) return; if (p.kind === 'peers') R.apply(p); else R.msg(p); };
  let lobby = null;
  window.claude = { use: async n => { if (n !== 'room') return null; if (!lobby) { await window.__hub({ op: 'join', room: 'lobby' }); lobby = mk('lobby'); } return lobby; } };
};
(async () => {
  const b = await chromium.launch(); const P = []; const errs = [];
  const HOUR = process.argv[4] === 'dawn' ? 3 : 14;
  for (let k = 0; k < N; k++) {
    const peer = 'peer' + (++seq) + 'x';
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }); const pg = await ctx.newPage(); pg.setDefaultTimeout(8000);
    pg.on('pageerror', e => errs.push(`[${k}] ${e.message} @ ${String(e.stack || '').split('\n')[1]}`)); pg.on('console', m => { if (m.type() === 'error') errs.push(`[${k}] ${m.text()}`); });
    await pg.exposeBinding('__hub', (src, m) => hub(peer, m));
    await pg.addInitScript(`(${MOCK.toString()})(${JSON.stringify(peer)});`);
    await pg.addInitScript(h => { Date.prototype.getHours = function () { return h; }; }, HOUR);
    pages.set(peer, pg);
    await pg.goto('file:///home/user/Kimpro_1/holdem/index.html'); await pg.waitForTimeout(400);
    await pg.evaluate(() => { const b = [...document.querySelectorAll('#mBtns button')].find(x => x.textContent.includes('19세 이상')); if (b) b.click(); }); await pg.waitForTimeout(100);
    await pg.click(`[data-cid=${['rose', 'vito', 'ace', 'ruby', 'jin', 'jack'][k % 6]}]`); await pg.fill('#nickInput', 'P' + k); await pg.click('#csDone'); await pg.waitForTimeout(300);
    await pg.evaluate(() => { window.__salon.store().bank = 50000; window.__salon.store().opt.fast = true; });
    P.push({ pg, peer, k });
  }
  for (const { pg, k } of P) {
    await pg.click('[data-mode=sng]').catch(() => {}); await pg.click('[data-sng=g2]'); await pg.click('#mBtns button.primary'); await pg.waitForTimeout(150); await pg.click('#mBtns button.primary');
    await pg.waitForTimeout(k === 0 ? 3500 : 3200);
  }
  const view = pg => pg.evaluate(() => { const T = window.__salon.state(); if (!T) return null; return { ph: T.phase, on: T.sgOn, h: T.handNo, lv: T.level, me: T.seats[0] && T.seats[0].chips, seats: T.seats.map(p => p ? (p.isHuman ? 'ME' : p.remote ? 'R' : 'AI') + (p.out ? 'x' : '') : '.').join(''), net: document.getElementById('tableView').dataset.net, info: document.getElementById('turnInfo').textContent.slice(0, 44) }; });
  console.log('registered:', JSON.stringify(await Promise.all(P.map(p => view(p.pg)))));
  const banks0 = await Promise.all(P.map(p => p.pg.evaluate(() => window.__salon.store().bank)));
  let over = false;
  for (let guard = 0; guard < 2500 && !over; guard++) {
    for (const { pg } of P) {
      await pg.evaluate(() => {
        if (!document.getElementById('modal').hidden) { const c = [...document.querySelectorAll('#mBtns button')].find(x => x.textContent === '관전하기'); if (c) c.click(); }
        const T = window.__salon.state(); if (!T || T.toAct !== 0 || T.phase !== 'bet') return;
        const c = document.getElementById('callBtn'), r = document.getElementById('raiseBtn');
        if (Math.random() < .25 && !r.disabled) { r.click(); const q = document.querySelector('#betRow [data-q=all]'); if (q) q.click(); document.getElementById('bpOk').click(); } else c.click();
      }).catch(() => {});
    }
    await P[0].pg.waitForTimeout(100);
    if (guard % 10 === 0) { const v = await Promise.all(P.map(p => p.pg.evaluate(() => window.__salon.state() && window.__salon.state().phase))); over = v.filter(Boolean).some(x => x === 'over'); }
  }
  await P[0].pg.waitForTimeout(1500);
  console.log('end:', JSON.stringify(await Promise.all(P.map(p => view(p.pg)))));
  const places = await P[0].pg.evaluate(() => window.__salon.state() && window.__salon.state().places);
  console.log('places:', JSON.stringify(places));
  const banks1 = await Promise.all(P.map(p => p.pg.evaluate(() => window.__salon.store().bank)));
  console.log('prize gained per player:', JSON.stringify(banks1.map((v, i) => v - banks0[i])));
  console.log('ERRS', JSON.stringify([...new Set(errs)].slice(0, 10)));
  process.exit(0);
})();
