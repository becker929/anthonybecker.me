import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { handleGame } from "../honeycluster.js";

// The real SQL, on a real (empty) SQLite
function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../../d1/honeycluster/0001_games.sql", import.meta.url), "utf8"));
  const GAMES_DB = {
    prepare: (sql) => ({ bind: (...a) => ({ run: async () => db.prepare(sql).run(Object.fromEntries(a.map((v, i) => [`?${i + 1}`, v]))) }) }),
  };
  return { env: { GAMES_DB }, rows: () => db.prepare("SELECT id, rules, tape FROM games ORDER BY n").all().map((r) => ({ ...r })) };
}
const game = (over = {}) => ({ id: "a".repeat(32), rules: "b".repeat(16), tape: "SEMxAAAA", ...over });
const post = (body, headers = {}) =>
  new Request("https://example.com/api/honeycluster/games", {
    method: "POST", headers: { Origin: "https://example.com", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body),
  });

test("a game is stored once, and a longer recording replaces a shorter one", async () => {
  const { env, rows } = setup();
  assert.equal((await handleGame(post(game()), env)).status, 204);
  await handleGame(post(game({ tape: "SEMxAAAABBBB" })), env);
  await handleGame(post(game({ tape: "SEMxCCCC" })), env); // a late, shorter one
  await handleGame(post(game({ id: "c".repeat(32) })), env);
  assert.deepEqual(rows(), [game({ tape: "SEMxAAAABBBB" }), game({ id: "c".repeat(32) })]);
});

test("anything that is not a game is refused", async () => {
  const { env, rows } = setup();
  for (const bad of ["nope", "null", "[]", game({ id: "x" }), game({ rules: 5 }), game({ tape: "" }), game({ tape: "AAAA" }), game({ tape: 'SEMx"' }), game({ tape: "SEMx" + "A".repeat(60_000) })]) {
    assert.equal((await handleGame(post(bad), env)).status, 400);
  }
  assert.equal((await handleGame(post(game(), { Origin: "https://elsewhere.com" }), env)).status, 403);
  assert.deepEqual(rows(), []);
});

test("the shared rate limit is respected", async () => {
  const { env, rows } = setup();
  env.GAMES_LIMIT = { limit: async () => ({ success: false }) };
  assert.equal((await handleGame(post(game()), env)).status, 429);
  assert.deepEqual(rows(), []);
});
