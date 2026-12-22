// WebSocket part of the smoke test (needs Node 22+, which has WebSocket built in).
// Two demo users who are friends connect, possibly to different gateways.
// A moves next to B; B must hear about it. A moves far away; B must hear "gone".
const base = process.argv[2] ?? "http://localhost:3000";
const wsBase = base.replace(/^http/, "ws") + "/ws";
const post = (p, body, token) =>
  fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body ?? {}) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok) => { console.log(`${ok ? "ok  " : "BAD "} ${name}`); if (!ok) failed++; };

function connect(token, inbox) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}?token=${token}`);
    ws.onmessage = (e) => { const m = JSON.parse(e.data); inbox.push(m); if (m.t === "hello") resolve(ws); };
    ws.onerror = () => reject(new Error("ws error"));
    setTimeout(() => reject(new Error("no hello")), 5000);
  });
}

const A = 7, B = 8;
const ta = (await (await post("/api/login", { user_id: A })).json()).token;
const tb = (await (await post("/api/login", { user_id: B })).json()).token;
// Make sure they are friends (idempotent).
await post(`/api/me/friends/${B}`, {}, ta);
await sleep(300);

const ia = [], ib = [];
const wa = await connect(ta, ia);
const wb = await connect(tb, ib);
check("both connected", true);
console.log(`     A on ${ia[0].replica}, B on ${ib[0].replica}`);

wb.send(JSON.stringify({ t: "loc", lat: 21.03, lng: 105.85 }));
await sleep(1200);
wa.send(JSON.stringify({ t: "loc", lat: 21.031, lng: 105.851 }));
let seen = null;
for (let i = 0; i < 30 && !seen; i++) { await sleep(100); seen = ib.find((m) => m.t === "friend" && m.id === A); }
check("B hears A move within range", !!seen);
check("distance looks right (~140 m)", seen && seen.d > 100 && seen.d < 200);

// The gateway keeps at most one update per second per connection, timed from
// when it handled the last one, so leave a margin for network and queue delay.
await sleep(1600);
wa.send(JSON.stringify({ t: "loc", lat: 10.77, lng: 106.70 })); // Sài Gòn
let gone = null;
for (let i = 0; i < 30 && !gone; i++) { await sleep(100); gone = ib.find((m) => m.t === "gone" && m.id === A); }
check("B hears A leave the range", !!gone);

const bad = await new Promise((res) => { const w = new WebSocket(`${wsBase}?token=1.9999999999.nope`); w.onopen = () => res("open"); w.onerror = () => res("refused"); });
check("bad token refused", bad === "refused");

wa.close(); wb.close();
process.exit(failed ? 1 : 0);
