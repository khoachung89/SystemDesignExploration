import { config } from "./config.js";

export type ChargeStatus = "processing" | "succeeded" | "failed" | "refunded";
export interface Charge {
  idempotency_key: string;
  amount_vnd: number;
  status: ChargeStatus;
  failure_reason: string | null;
}

// "unknown" means we did not hear back in time. The charge may or may not have
// happened; the only safe next step is to ask again with the same key.
export type ChargeOutcome = { kind: "answer"; charge: Charge } | { kind: "unknown"; reason: string };

async function call(path: string, init: RequestInit, timeoutMs = config.payTimeoutMs): Promise<ChargeOutcome> {
  try {
    const res = await fetch(config.paymentUrl + path, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 404) return { kind: "unknown", reason: "not found" };
    if (!res.ok) return { kind: "unknown", reason: `payment service answered ${res.status}` };
    return { kind: "answer", charge: (await res.json()) as Charge };
  } catch (e) {
    return { kind: "unknown", reason: (e as Error).name === "TimeoutError" ? "timeout" : (e as Error).message };
  }
}

export function chargeKey(reservationId: string, attempt: number): string {
  return `${reservationId}#${attempt}`;
}

export function charge(key: string, amountVnd: number, description: string): Promise<ChargeOutcome> {
  return call("/charges", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idempotency_key: key, amount_vnd: amountVnd, description }),
  });
}

export function lookup(key: string): Promise<ChargeOutcome> {
  return call(`/charges/${encodeURIComponent(key)}`, { method: "GET" });
}

export function refund(key: string): Promise<ChargeOutcome> {
  return call(`/charges/${encodeURIComponent(key)}/refund`, { method: "POST" });
}
