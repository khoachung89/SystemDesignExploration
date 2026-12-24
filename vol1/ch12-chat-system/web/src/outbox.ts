// Messages we have sent but the server has not acknowledged yet, oldest first.
// A dropped connection says nothing about whether the last ones arrived, so all
// of them are sent again; the cid lets the server store each only once.
export type Frame = { conv: number; cid: string; text: string };

export class Outbox {
  private waiting = new Map<string, Frame>();

  add(f: Frame) {
    this.waiting.set(f.cid, f);
  }
  /** The server has stored this message. */
  done(cid: string) {
    this.waiting.delete(cid);
  }
  all(): Frame[] {
    return [...this.waiting.values()];
  }
}
