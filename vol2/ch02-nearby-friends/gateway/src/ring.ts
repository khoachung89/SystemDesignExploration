// Consistent hashing of pub/sub channels onto Redis nodes. Adding a node moves
// only the channels that land on it, so most subscriptions stay where they are.
import { createHash } from "node:crypto";

const h32 = (s: string) => createHash("md5").update(s).digest().readUInt32BE(0);

export class Ring<T> {
  private points: { at: number; node: T }[] = [];

  constructor(nodes: { key: string; node: T }[], vnodes = 100) {
    for (const { key, node } of nodes) {
      for (let v = 0; v < vnodes; v++) this.points.push({ at: h32(`${key}#${v}`), node });
    }
    this.points.sort((a, b) => a.at - b.at);
  }

  get(key: string): T {
    if (this.points.length === 0) throw new Error("empty ring");
    const x = h32(key);
    let lo = 0;
    let hi = this.points.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.points[mid].at < x) lo = mid + 1;
      else hi = mid;
    }
    return this.points[lo % this.points.length].node;
  }
}
