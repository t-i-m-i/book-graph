# book-graph

A small library API built to learn GraphQL: queries, mutations, variables, errors and the N+1
problem. Stack: Express 5 + `graphql-http` + `graphql-js` + SQLite (`node:sqlite`, plain SQL).

## Run

```sh
npm install
npm start        # http://localhost:4000 (GraphiQL playground), POST /graphql
npm test         # runs queries against the schema, no server needed
npm run typecheck
```

Open http://localhost:4000 and paste the examples below. The database file `book-graph.db`
is created and seeded on first start (3 authors, 6 books, a few reviews).

## Where to read

| File                | What it teaches                                                              |
| ------------------- | ---------------------------------------------------------------------------- |
| `src/schema.ts`     | SDL types, resolvers, DataLoader, errors. The core of the project            |
| `src/server.ts`     | Express: one `/graphql` route, a `/health` route, the GraphiQL page          |
| `src/db.ts`         | SQLite with a query counter, so you can see N+1 happen                       |
| `src/schema.test.ts`| Queries, mutations and the DataLoader effect as executable examples          |

## Queries (reads)

The client lists the fields it wants and gets exactly those back. There is no over-fetching.

```graphql
{
  books(genre: SCIFI) {
    title
    year
    author { name }
  }
}
```

Nested: one request walks the relations (HTTP REST would need several).

```graphql
{
  author(id: 2) {
    name
    books { title averageRating reviews { rating comment } }
  }
}
```

**Variables** keep the query text constant and send values separately (never string-concatenate
values into a query). Put this in the Variables pane: `{ "genre": "FANTASY", "limit": 2 }`.

```graphql
query Fantasy($genre: Genre, $limit: Int) {
  books(genre: $genre, limit: $limit) { title }
}
```

**Aliases and fragments** let you ask for the same field twice and reuse selections:

```graphql
{
  first: book(id: 1) { ...basics }
  second: book(id: 3) { ...basics }
}
fragment basics on Book { title year author { name } }
```

## Mutations (writes)

A mutation is a query that is allowed to change data. It returns an object, so you can read
back whatever you need in the same request.

```graphql
mutation {
  addBook(input: { title: "The Left Hand of Darkness", year: 1969, genre: SCIFI, authorId: 1 }) {
    id
    title
    author { name }
  }
}
```

```graphql
mutation { updateBook(id: 1, input: { year: 1969 }) { id year } }
mutation { addReview(bookId: 2, rating: 5, comment: "Great.") { id rating } }
mutation { deleteBook(id: 6) }
```

## Errors

GraphQL answers HTTP 200 even when something failed. Look at the `errors` array:

```graphql
mutation { addReview(bookId: 1, rating: 9) { id } }          # BAD_USER_INPUT (our resolver)
mutation { addBook(input: { title: "x", authorId: 99 }) { id } }  # NOT_FOUND (our resolver)
{ books { nope } }                                            # rejected by validation, no resolver runs
```

A query can return partial `data` plus `errors`.

## The N+1 problem

`{ books { title author { name } } }` runs the `Book.author` resolver once per book. Done naively,
that is 1 query for the books plus 6 for authors. `src/schema.ts` uses DataLoader, which collects
all `author.load(id)` calls of one request into a single `WHERE id IN (...)` query. The test
"DataLoader batches the N+1" asserts the count is 2. Replace the loader with a direct
`db.get(...)` and watch it become 7.

## GraphQL vs REST in one paragraph

REST has many URLs and the server decides each response shape. GraphQL has one URL and the client
decides the shape, from a typed schema that doubles as documentation. The cost: caching is harder
(everything is a POST), and the server must defend against expensive nested queries.

## curl

```sh
curl localhost:4000/graphql -H 'content-type: application/json' \
  -d '{"query":"query($id: ID!){ book(id: $id){ title } }","variables":{"id":"1"}}'
```
