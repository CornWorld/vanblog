import type { APIRoute } from "astro";

export const prerender = false;

export const POST: APIRoute = async (context) => {
  // Only allow calls from the internal pb hook (same container).
  // Caddy proxies external requests with X-Forwarded-For; internal calls don't have it.
  const xff = context.request.headers.get("x-forwarded-for");
  if (xff) {
    return new Response("forbidden", { status: 403 });
  }

  const rawBody: unknown = await context.request.json().catch(() => null);
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return new Response(JSON.stringify({ error: "Missing tags or path" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  const body = rawBody as { tags?: unknown; path?: unknown };

  if (Array.isArray(body.tags) && body.tags.length > 0) {
    const tags = body.tags.filter((t): t is string => typeof t === "string" && t.length > 0);
    if (tags.length > 0) {
      if (context.cache.enabled) {
        await context.cache.invalidate({ tags });
      }
      return new Response(
        JSON.stringify({ purged: true, tags, enabled: context.cache.enabled }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
  }

  if (typeof body.path === "string" && body.path) {
    if (context.cache.enabled) {
      await context.cache.invalidate({ path: body.path });
    }
    return new Response(
      JSON.stringify({ purged: true, path: body.path, enabled: context.cache.enabled }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }

  return new Response(JSON.stringify({ error: "Missing tags or path" }), {
    status: 400,
    headers: { "Content-Type": "application/json" },
  });
};
