// Collects games people play at /honeycluster/: POST /api/honeycluster/games {id, rules, tape}.
// A game is its seed and orders, so it can be replayed in the simulator. The page sends the whole
// recording again as the game goes on, and the longest one is kept.
// No cookies, names or IP addresses are stored or looked at. There is no public way to read the
// games: demos/_src/honeycluster/games.sh fetches them with the owner's Cloudflare sign-in.
import { jsonError, noindex } from "./http.js";

const MAX_TAPE = 60_000; // a long game is a few thousand characters
const MAX_GAMES = 50_000;
const MAGIC = "SEMx"; // "HC1" in base64

export async function handleGame(request, env) {
  if (request.headers.get("Origin") !== new URL(request.url).origin) return jsonError(403, "Not from this site.");
  if (Number(request.headers.get("Content-Length") || 0) > MAX_TAPE + 500) return jsonError(413, "Too long.");
  // One limit for everybody together, so nobody has to be told apart
  if (env.GAMES_LIMIT && !(await env.GAMES_LIMIT.limit({ key: "all" })).success) return jsonError(429, "Too many at once.");

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Invalid JSON body.");
  }
  const { id, rules, tape } = body && typeof body === "object" ? body : {};
  if (typeof id !== "string" || !/^[0-9a-f]{32}$/.test(id)) return jsonError(400, "Bad id.");
  if (typeof rules !== "string" || !/^[0-9a-f]{16}$/.test(rules)) return jsonError(400, "Bad rules.");
  if (typeof tape !== "string" || tape.length > MAX_TAPE || !tape.startsWith(MAGIC) || !/^[A-Za-z0-9+/]+={0,2}$/.test(tape)) {
    return jsonError(400, "Bad tape.");
  }

  const now = new Date().toISOString();
  await env.GAMES_DB.prepare(
    `INSERT INTO games (id, rules, tape, first_at, last_at)
     SELECT ?1, ?2, ?3, ?4, ?4
     WHERE (SELECT COALESCE(MAX(n), 0) FROM games) < ${MAX_GAMES} OR EXISTS (SELECT 1 FROM games WHERE id = ?1)
     ON CONFLICT (id) DO UPDATE SET tape = excluded.tape, last_at = excluded.last_at
     WHERE length(excluded.tape) >= length(games.tape) AND excluded.rules = games.rules`,
  ).bind(id, rules, tape, now).run();
  return new Response(null, { status: 204, headers: noindex(new Headers()) });
}
