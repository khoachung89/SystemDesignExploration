// Simulated people walking and riding around, each with its own WebSocket,
// so the map has friends moving on it and the gateways carry real load.
//   SIM_USERS     how many simulated users (default 300)
//   SIM_EVERY_MS  how often each sends a position (default 5000)
//   GATEWAY_URL   ws://host/ws (any gateway, or the load balancer)
//   API_URL       to fetch tokens for the users
const env = (k: string, d: string) => process.env[k] ?? d;
const N = Number(env("SIM_USERS", "300"));
const EVERY = Number(env("SIM_EVERY_MS", "5000"));
const GW = env("GATEWAY_URL", "ws://127.0.0.1:8080/ws");
const API = env("API_URL", "http://127.0.0.1:8000");
const SKIP = Number(env("SIM_SKIP_FIRST", "20")); // leave the best demo users free for humans

type Walker = { uid: number; lat: number; lng: number; heading: number; speed: number; ws?: WebSocket; sent: number };

async function main() {
  const r = await fetch(`${API}/api/sim/tokens?count=${N}&skip=${SKIP}`, { method: "POST" });
  if (!r.ok) throw new Error(`tokens: ${r.status} ${await r.text()}`);
  const users = (await r.json()) as { id: number; token: string; lat: number; lng: number }[];
  const walkers: Walker[] = users.map((u) => ({
    uid: u.id,
    lat: u.lat,
    lng: u.lng,
    heading: Math.random() * 2 * Math.PI,
    speed: Math.random() < 0.3 ? 8 : 1.4, // m/s: some ride motorbikes, most walk
    sent: 0,
  }));
  const tokens = new Map(users.map((u) => [u.id, u.token]));

  const connect = (w: Walker) => {
    const ws = new WebSocket(`${GW}?token=${tokens.get(w.uid)}`);
    ws.onclose = () => setTimeout(() => connect(w), 1000 + Math.random() * 2000); // reconnect, spread out
    ws.onerror = () => {};
    w.ws = ws;
  };
  // Connect gradually so a restart does not hit the gateways all at once.
  for (const [i, w] of walkers.entries()) setTimeout(() => connect(w), (i * 2000) / walkers.length);

  setInterval(() => {
    const dt = EVERY / 1000;
    for (const w of walkers) {
      w.heading += (Math.random() - 0.5) * 0.6;
      const m = w.speed * dt;
      w.lat += (m * Math.cos(w.heading)) / 111_320;
      w.lng += (m * Math.sin(w.heading)) / (111_320 * Math.cos((w.lat * Math.PI) / 180));
      if (w.ws?.readyState === WebSocket.OPEN) {
        w.ws.send(JSON.stringify({ t: "loc", lat: +w.lat.toFixed(6), lng: +w.lng.toFixed(6) }));
        w.sent++;
      }
    }
  }, EVERY);

  setInterval(() => {
    const open = walkers.filter((w) => w.ws?.readyState === WebSocket.OPEN).length;
    console.log(`sim: ${open}/${walkers.length} connected, ${walkers.reduce((n, w) => n + w.sent, 0)} updates sent`);
  }, 30_000);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
