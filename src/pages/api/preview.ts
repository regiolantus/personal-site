// GET /api/preview?id=<deezer track id>  redirects to that song's 30-second clip.
// deezer's clip urls expire in about 15 minutes, so the page plays this stable url instead.
import type { APIRoute } from "astro";
import { getTrack } from "../../server/deezer";
import { logError } from "../../server/log";

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const id = url.searchParams.get("id");
  if (!id || !/^\d{1,20}$/.test(id)) return text("Invalid id", 400);

  try {
    const track = await getTrack(Number(id));
    if (!track) return text("No preview", 404);
    return new Response(null, {
      status: 302,
      headers: {
        Location: track.preview,
        // well inside the clip url's lifetime.
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (err) {
    logError("preview", err);
    return text("Could not load preview", 502);
  }
};

export const ALL: APIRoute = () => text("Method not allowed", 405, { Allow: "GET" });

function text(body: string, status: number, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}
