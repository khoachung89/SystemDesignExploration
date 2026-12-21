// Backend-for-frontend proxy: the browser only talks to this Next.js server,
// which forwards /api/* to the Python API. API_URL is read at request time,
// so the same image works in every environment and the browser needs no CORS.
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const API_URL = () => process.env.API_URL ?? "http://localhost:8000";

async function forward(req: NextRequest, path: string[]) {
  const url = `${API_URL()}/api/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`;
  const init: RequestInit = {
    method: req.method,
    headers: { "content-type": req.headers.get("content-type") ?? "application/json" },
    body: ["GET", "HEAD"].includes(req.method) ? undefined : await req.text(),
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
