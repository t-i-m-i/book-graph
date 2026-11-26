// Tests run queries straight against the schema: no HTTP server needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { graphql } from "graphql";
import { createDb, seed } from "./db.ts";
import { buildExecutableSchema, createContext } from "./schema.ts";

const schema = buildExecutableSchema();

function setup() {
  const db = createDb(); // fresh in-memory database per test
  seed(db);
  const run = (source: string, variableValues?: Record<string, unknown>) =>
    graphql({ schema, source, variableValues, contextValue: createContext(db) });
  return { db, run };
}

test("query: picks exactly the requested fields, across relations", async () => {
  const { run } = setup();
  const res = await run(`{ book(id: 1) { title author { name } averageRating } }`);
  assert.deepEqual(JSON.parse(JSON.stringify(res.data)), {
    book: { title: "A Wizard of Earthsea", author: { name: "Ursula K. Le Guin" }, averageRating: 4.5 },
  });
});

test("query: variables and enum arguments", async () => {
  const { run } = setup();
  const res = await run(`query($g: Genre) { books(genre: $g) { title } }`, { g: "FANTASY" });
  assert.equal((res.data as any).books.length, 3);
});

test("DataLoader batches the N+1: 6 books with authors = 2 queries, not 7", async () => {
  const { db, run } = setup();
  await run(`{ books { title author { name } } }`);
  assert.equal(db.queryCount, 2); // 1 for books + 1 batched for all authors
});

test("mutation: addBook then read it back", async () => {
  const { run } = setup();
  const res = await run(
    `mutation($input: AddBookInput!) { addBook(input: $input) { id title genre author { name } } }`,
    { input: { title: "The Left Hand of Darkness", year: 1969, genre: "SCIFI", authorId: "1" } },
  );
  assert.equal((res.data as any).addBook.title, "The Left Hand of Darkness");
  assert.equal((res.data as any).addBook.author.name, "Ursula K. Le Guin");
});

test("mutation: errors come back in `errors` with a code", async () => {
  const { run } = setup();
  const res = await run(`mutation { addReview(bookId: 1, rating: 9) { id } }`);
  assert.equal(res.errors?.[0]?.extensions?.code, "BAD_USER_INPUT");
});

test("validation: asking for a field that is not in the schema fails before any resolver runs", async () => {
  const { db, run } = setup();
  const res = await run(`{ books { nope } }`);
  assert.ok(res.errors);
  assert.equal(db.queryCount, 0);
});
