// Retry delay: exponential, capped, with "full jitter" so that a thousand
// messages that failed together do not all retry in the same millisecond.
export const MAX_ATTEMPTS = 5;

export function backoffMs(attempt: number, baseMs = 500, capMs = 30_000, rand = Math.random): number {
  const ceiling = Math.min(capMs, baseMs * 2 ** (attempt - 1));
  return Math.round(ceiling / 2 + rand() * (ceiling / 2));
}

/** What a provider answer means for the message. */
export type Verdict = "sent" | "retry" | "failed" | "invalid_token";

export function classify(status: number): Verdict {
  if (status >= 200 && status < 300) return "sent";
  if (status === 410) return "invalid_token";        // device uninstalled the app
  if (status === 429 || status >= 500) return "retry"; // provider busy or down
  return "failed";                                    // 4xx: our request is wrong, retrying won't help
}
