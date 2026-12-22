// Path rules and the name given to a conflicting copy.

export function cleanPath(p: unknown): string | null {
  if (typeof p !== "string") return null;
  const parts = p.replace(/\\/g, "/").split("/").filter((s) => s !== "" && s !== ".");
  if (parts.length === 0 || parts.some((s) => s === ".." || s.length > 200)) return null;
  const out = "/" + parts.join("/");
  return out.length <= 1000 && !/[\u0000-\u001f]/.test(out) ? out : null;
}

/** "/a/report.docx" + device "laptop" → "/a/report (bản xung đột từ laptop 2026-12-22 0930).docx" */
export function conflictName(path: string, device: string, at = new Date()): string {
  const slash = path.lastIndexOf("/");
  const dir = path.slice(0, slash + 1);
  const name = path.slice(slash + 1);
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${at.getUTCFullYear()}-${p(at.getUTCMonth() + 1)}-${p(at.getUTCDate())} ${p(at.getUTCHours())}${p(at.getUTCMinutes())}${p(at.getUTCSeconds())}`;
  const dev = device.replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 40) || "thiết bị khác";
  return `${dir}${stem} (bản xung đột từ ${dev} ${stamp})${ext}`;
}
