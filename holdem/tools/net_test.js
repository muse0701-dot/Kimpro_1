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
  for (let k = 0; k < N; k++) {
    const peer = 'peer' + (++seq) + 'x';
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }); const pg = await ctx.newPage(); pg.setDefaultTimeout(8000);
    pg.on('pageerror', e => errs.push(`[${k}] ${e.message}`)); pg.on('console', m => { if (m.type() === 'error') errs.push(`[${k}] ${m.text()}`); });
    await pg.exposeBinding('__hub', (src, m) => hub(peer, m));
    await pg.addInitScript(`(${MOCK.toString()})(${JSON.stringify(peer)});`);
    if (DAWN) await pg.addInitScript(() => { const H = Date.prototype.getHours; Date.prototype.getHours = function () { return 3; }; });
    pages.set(peer, pg);
    await pg.goto('file:///home/user/Kimpro_1/holdem/index.html'); await pg.waitForTimeout(400);
    await pg.evaluate(() => { const b = [...document.querySelectorAll('#mBtns button')].find(x => x.textContent.includes('19세 이상')); if (b) b.click(); }); await pg.waitForTimeout(100);
    await pg.click(`[data-cid=${['rose', 'vito', 'ace', 'ruby'][k % 4]}]`); await pg.fill('#nickInput', 'P' + k); await pg.click('#csDone'); await pg.waitForTimeout(300);
    await pg.evaluate(() => { window.__salon.store().bank = 50000; });
    P.push({ pg, peer, k });
  }
  // everyone sits at the same table, one by one
  for (const { pg, k } of P) { await pg.click('[data-ring=n2]'); await pg.click('#mBtns button.primary'); await pg.waitForTimeout(k === 0 ? 2500 : 900); }
  const view = pg => pg.evaluate(() => { const T = window.__salon.state(); if (!T) return null; return { ph: T.phase, h: T.handNo, ta: T.toAct, me: T.seats[0] && T.seats[0].chips, myHole: T.seats[0] ? T.seats[0].hole.length : 0, seats: T.seats.map(p => p ? (p.isHuman ? 'ME' : p.remote ? 'R' : 'AI') : '.').join(''), net: document.getElementById('tableView').dataset.net, info: document.getElementById('turnInfo').textContent.slice(0, 40) }; });
  console.log('after sit:', JSON.stringify(await Promise.all(P.map(p => view(p.pg)))));
  // play: whoever is to act clicks call/check (sometimes raise / fold)
  let lastH = 0, guard = 0, maxH = 0;
  while (guard++ < 1500) {
    for (const { pg } of P) {
      await pg.evaluate(() => {
        const T = window.__salon.state(); if (!T || T.toAct !== 0 || T.phase !== 'bet') return;
        const f = document.getElementById('foldBtn'), c = document.getElementById('callBtn'), r = document.getElementById('raiseBtn');
        if (f.disabled) return; const x = Math.random();
        if (x < .05) f.click(); else if (x < .07 && !r.disabled) { r.click(); const q = document.querySelector('#betRow [data-q]'); if (q) q.click(); document.getElementById('bpOk').click(); } else c.click();
      }).catch(() => {});
    }
    await P[0].pg.waitForTimeout(120);
    const hs = await Promise.all(P.map(p => p.pg.evaluate(() => window.__salon.state() ? window.__salon.state().handNo : 0)));
    maxH = Math.max(...hs); if (maxH >= HANDS) break;
  }
  const v = await Promise.all(P.map(p => view(p.pg)));
  console.log('after play:', JSON.stringify(v));
  // chip conservation across humans (+AI) using host's table
  const tot = await P[0].pg.evaluate(() => { const T = window.__salon.state(); return { sum: T.seats.reduce((a, p) => a + (p ? p.chips + (p.total || 0) : 0), 0), seats: T.seats.map(p => p && [p.name, p.chips]) }; });
  console.log('host table:', JSON.stringify(tot));
  // host leaves → a client should take over and keep dealing
  if (N >= 3) {
    const h0 = await P[1].pg.evaluate(() => window.__salon.state().handNo);
    await P[0].pg.click('#leaveBtn'); await P[0].pg.click('[data-sm=exit]'); await P[0].pg.waitForTimeout(300); const w = await P[0].pg.$('#mBtns button.warn'); if (w && await w.isVisible()) await w.click();
    for (let i = 0; i < 200; i++) {
      for (const { pg } of P.slice(1)) await pg.evaluate(() => { const T = window.__salon.state(); if (T && T.toAct === 0 && T.phase === 'bet') document.getElementById('callBtn').click(); }).catch(() => {});
      await P[1].pg.waitForTimeout(120);
      const h = await P[1].pg.evaluate(() => window.__salon.state() && window.__salon.state().handNo); if (h >= h0 + 2) break;
    }
    console.log('after host left:', JSON.stringify(await Promise.all(P.slice(1).map(p => view(p.pg)))));
    console.log('wallets:', JSON.stringify(await Promise.all(P.map(p => p.pg.evaluate(() => window.__salon.store().bank)))));
  }
  for (let i = 0; i < 60; i++) { const ok = await P[P.length - 1].pg.evaluate(() => { const T = window.__salon.state(); return T && T.toAct === 0 && T.phase === 'bet'; }); if (ok) break; await P[0].pg.waitForTimeout(150); }
  await P[P.length - 1].pg.waitForTimeout(1200);
  await P[P.length - 1].pg.screenshot({ path: '/tmp/claude-0/s/911357068164/scratchpad/shots/N_client.png' });
  await P[0].pg.screenshot({ path: '/tmp/claude-0/s/911357068164/scratchpad/shots/N_host.png' });
  console.log('ERRS', JSON.stringify([...new Set(errs)].slice(0, 10)));
  process.exit(0);
})();
