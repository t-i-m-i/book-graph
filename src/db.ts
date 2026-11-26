// SQLite through Node's built-in `node:sqlite`: no native module to install.
// The data source is deliberately plain SQL. GraphQL is the topic here, not ORMs.
import { DatabaseSync } from "node:sqlite";

export type Db = {
  sql: DatabaseSync;
  // Every query goes through this counter so we can SEE the N+1 problem
  // (and DataLoader fixing it) in the tests and the server log.
  queryCount: number;
  all<T>(query: string, ...params: (string | number)[]): T[];
  get<T>(query: string, ...params: (string | number)[]): T | undefined;
  run(query: string, ...params: (string | number)[]): { lastInsertRowid: number | bigint; changes: number | bigint };
};

export function createDb(path = ":memory:"): Db {
  const sql = new DatabaseSync(path);
  sql.exec("PRAGMA foreign_keys = ON");
  const db: Db = {
    sql,
    queryCount: 0,
    all: (q, ...p) => (db.queryCount++, sql.prepare(q).all(...p) as any),
    get: (q, ...p) => (db.queryCount++, sql.prepare(q).get(...p) as any),
    run: (q, ...p) => (db.queryCount++, sql.prepare(q).run(...p)),
  };
  migrate(db);
  return db;
}

function migrate(db: Db) {
  db.sql.exec(`
    CREATE TABLE IF NOT EXISTS authors (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      born INTEGER
    );
    CREATE TABLE IF NOT EXISTS books (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      year INTEGER,
      genre TEXT NOT NULL DEFAULT 'OTHER',
      author_id INTEGER NOT NULL REFERENCES authors(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY,
      book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      comment TEXT
    );
  `);
}

export function seed(db: Db) {
  if (db.get<{ n: number }>("SELECT COUNT(*) AS n FROM authors")!.n > 0) return;
  const authors = [
    ["Ursula K. Le Guin", 1929],
    ["Stanisław Lem", 1921],
    ["Terry Pratchett", 1948],
  ] as const;
  for (const [name, born] of authors) db.run("INSERT INTO authors (name, born) VALUES (?, ?)", name, born);

  const books = [
    ["A Wizard of Earthsea", 1968, "FANTASY", 1],
    ["The Dispossessed", 1974, "SCIFI", 1],
    ["Solaris", 1961, "SCIFI", 2],
    ["The Cyberiad", 1965, "SCIFI", 2],
    ["Guards! Guards!", 1989, "FANTASY", 3],
    ["Small Gods", 1992, "FANTASY", 3],
  ] as const;
  for (const [t, y, g, a] of books)
    db.run("INSERT INTO books (title, year, genre, author_id) VALUES (?, ?, ?, ?)", t, y, g, a);

  db.run("INSERT INTO reviews (book_id, rating, comment) VALUES (1, 5, 'A classic.')");
  db.run("INSERT INTO reviews (book_id, rating, comment) VALUES (1, 4, 'Slow start, great end.')");
  db.run("INSERT INTO reviews (book_id, rating, comment) VALUES (3, 5, 'Strange and wonderful.')");
  db.run("INSERT INTO reviews (book_id, rating) VALUES (6, 5)");
  db.queryCount = 0;
}
