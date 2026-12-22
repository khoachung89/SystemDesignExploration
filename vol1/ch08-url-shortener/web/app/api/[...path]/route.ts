// Backend-for-frontend proxy: the browser only talks to this Next.js server,
// which forwards /api/* to the API. API_URL is read at request time,
// so the same image works in every environment and the browser needs no CORS.
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const API_URL = () => process.env.API_URL ?? "http://localhost:8080";

async function forward(req: NextRequest, path: string[]) {
  const url = `${API_URL()}/api/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`;
  // Forward a body only when there is one: an empty body sent as JSON (e.g. on
  // DELETE) is rejected by Fastify with 400.
  const body = ["GET", "HEAD"].includes(req.method) ? "" : await req.text();
  const init: RequestInit = {
    method: req.method,
    headers: body ? { "content-type": req.headers.get("content-type") ?? "application/json" } : {},
    body: body || undefined,
    cache: "no-store",
  };
  try {
    const res = await fetch(url, init);
    return new Response(res.status === 204 ? null : await res.arrayBuffer(), {
      status: res.status,
      headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
    });
  } catch {
    return Response.json({ detail: "API không phản hồi" }, { status: 502 });
  }
}

type Ctx = { params: Promise<{ path: string[] }> };
export async function GET(req: NextRequest, ctx: Ctx) { return forward(req, (await ctx.params).path); }
export async function POST(req: NextRequest, ctx: Ctx) { return forward(req, (await ctx.params).path); }
export async function DELETE(req: NextRequest, ctx: Ctx) { return forward(req, (await ctx.params).path); }
