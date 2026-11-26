// The GraphQL contract. Read this file top to bottom: SDL first (WHAT clients can ask),
// then resolvers (HOW each field is produced).
import { buildSchema, GraphQLError, type GraphQLSchema, type GraphQLObjectType } from "graphql";
import DataLoader from "dataloader";
import type { Db } from "./db.ts";

// ---------------------------------------------------------------------------
// 1. Schema Definition Language
// ---------------------------------------------------------------------------
// `!` means non-null. `[Book!]!` is a non-null list of non-null books.
// Query = reads. Mutation = writes. They are just two special root types.
export const typeDefs = /* GraphQL */ `
  enum Genre {
    FANTASY
    SCIFI
    OTHER
  }

  type Author {
    id: ID!
    name: String!
    born: Int
    books: [Book!]!
  }

  type Book {
    id: ID!
    title: String!
    year: Int
    genre: Genre!
    author: Author!
    reviews: [Review!]!
    averageRating: Float # null when there are no reviews
  }

  type Review {
    id: ID!
    rating: Int!
    comment: String
  }

  type Query {
    books(genre: Genre, limit: Int = 10): [Book!]!
    book(id: ID!): Book
    authors: [Author!]!
    author(id: ID!): Author
  }

  # Inputs are how a mutation receives structured arguments.
  input AddBookInput {
    title: String!
    year: Int
    genre: Genre = OTHER
    authorId: ID!
  }

  input UpdateBookInput {
    title: String
    year: Int
    genre: Genre
  }

  type Mutation {
    addAuthor(name: String!, born: Int): Author!
    addBook(input: AddBookInput!): Book!
    updateBook(id: ID!, input: UpdateBookInput!): Book!
    deleteBook(id: ID!): Boolean!
    addReview(bookId: ID!, rating: Int!, comment: String): Review!
  }
`;

// ---------------------------------------------------------------------------
// 2. Context: created once PER REQUEST and handed to every resolver
// ---------------------------------------------------------------------------
type BookRow = { id: number; title: string; year: number | null; genre: string; author_id: number };
type AuthorRow = { id: number; name: string; born: number | null };
type ReviewRow = { id: number; book_id: number; rating: number; comment: string | null };

export type Context = ReturnType<typeof createContext>;

export function createContext(db: Db) {
  return {
    db,
    // DataLoader collects every `.load(id)` made during one tick of the event loop
    // and turns them into ONE query. This is the standard cure for the N+1 problem.
    loaders: {
      author: new DataLoader<number, AuthorRow>(async (ids) => {
        const rows = db.all<AuthorRow>(`SELECT * FROM authors WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids);
        return ids.map((id) => rows.find((r) => r.id === id)!); // must return in the same order as `ids`
      }),
      booksByAuthor: new DataLoader<number, BookRow[]>(async (ids) => {
        const rows = db.all<BookRow>(`SELECT * FROM books WHERE author_id IN (${ids.map(() => "?").join(",")})`, ...ids);
        return ids.map((id) => rows.filter((r) => r.author_id === id));
      }),
      reviewsByBook: new DataLoader<number, ReviewRow[]>(async (ids) => {
        const rows = db.all<ReviewRow>(`SELECT * FROM reviews WHERE book_id IN (${ids.map(() => "?").join(",")})`, ...ids);
        return ids.map((id) => rows.filter((r) => r.book_id === id));
      }),
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Resolvers: (parent, args, context) => value
// ---------------------------------------------------------------------------
// A resolver runs once per field. A field with no resolver just reads
// `parent[fieldName]`, which is why `Book.title` needs none.
const resolvers = {
  Query: {
    books: (_: unknown, args: { genre?: string; limit: number }, { db }: Context) =>
      args.genre
        ? db.all<BookRow>("SELECT * FROM books WHERE genre = ? LIMIT ?", args.genre, args.limit)
        : db.all<BookRow>("SELECT * FROM books LIMIT ?", args.limit),
    book: (_: unknown, { id }: { id: string }, { db }: Context) => db.get<BookRow>("SELECT * FROM books WHERE id = ?", +id),
    authors: (_: unknown, __: unknown, { db }: Context) => db.all<AuthorRow>("SELECT * FROM authors"),
    author: (_: unknown, { id }: { id: string }, { db }: Context) => db.get<AuthorRow>("SELECT * FROM authors WHERE id = ?", +id),
  },

  // Field resolvers on object types run once per parent object. 10 books asking for
  // their author = 10 calls, which is why we go through DataLoader instead of SQL here.
  Book: {
    author: (book: BookRow, _: unknown, { loaders }: Context) => loaders.author.load(book.author_id),
    reviews: (book: BookRow, _: unknown, { loaders }: Context) => loaders.reviewsByBook.load(book.id),
    averageRating: async (book: BookRow, _: unknown, { loaders }: Context) => {
      const reviews = await loaders.reviewsByBook.load(book.id);
      return reviews.length ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length : null;
    },
  },
  Author: {
    books: (author: AuthorRow, _: unknown, { loaders }: Context) => loaders.booksByAuthor.load(author.id),
  },

  Mutation: {
    addAuthor: (_: unknown, a: { name: string; born?: number }, { db }: Context) => {
      const { lastInsertRowid } = db.run("INSERT INTO authors (name, born) VALUES (?, ?)", a.name, a.born ?? (null as any));
      return db.get<AuthorRow>("SELECT * FROM authors WHERE id = ?", Number(lastInsertRowid));
    },
    addBook: (_: unknown, { input }: { input: { title: string; year?: number; genre: string; authorId: string } }, { db }: Context) => {
      if (!db.get("SELECT 1 FROM authors WHERE id = ?", +input.authorId))
        // Throwing a GraphQLError puts it in the response's `errors` array.
        // The HTTP status is still 200: GraphQL reports errors in the body.
        throw new GraphQLError(`Author ${input.authorId} does not exist`, { extensions: { code: "NOT_FOUND" } });
      const { lastInsertRowid } = db.run(
        "INSERT INTO books (title, year, genre, author_id) VALUES (?, ?, ?, ?)",
        input.title, input.year ?? (null as any), input.genre, +input.authorId,
      );
      // Mutations return the new object, so the client can pick any fields from it in the same round trip.
      return db.get<BookRow>("SELECT * FROM books WHERE id = ?", Number(lastInsertRowid));
    },
    updateBook: (_: unknown, { id, input }: { id: string; input: Record<string, string | number | undefined> }, { db }: Context) => {
      const book = db.get<BookRow>("SELECT * FROM books WHERE id = ?", +id);
      if (!book) throw new GraphQLError(`Book ${id} does not exist`, { extensions: { code: "NOT_FOUND" } });
      // A field omitted from the input is `undefined`: keep the old value (partial update).
      db.run(
        "UPDATE books SET title = ?, year = ?, genre = ? WHERE id = ?",
        (input.title ?? book.title) as string, (input.year ?? book.year) as number, (input.genre ?? book.genre) as string, +id,
      );
      return db.get<BookRow>("SELECT * FROM books WHERE id = ?", +id);
    },
    deleteBook: (_: unknown, { id }: { id: string }, { db }: Context) => db.run("DELETE FROM books WHERE id = ?", +id).changes > 0,
    addReview: (_: unknown, a: { bookId: string; rating: number; comment?: string }, { db }: Context) => {
      if (a.rating < 1 || a.rating > 5)
        throw new GraphQLError("rating must be between 1 and 5", { extensions: { code: "BAD_USER_INPUT" } });
      if (!db.get("SELECT 1 FROM books WHERE id = ?", +a.bookId))
        throw new GraphQLError(`Book ${a.bookId} does not exist`, { extensions: { code: "NOT_FOUND" } });
      const { lastInsertRowid } = db.run(
        "INSERT INTO reviews (book_id, rating, comment) VALUES (?, ?, ?)", +a.bookId, a.rating, a.comment ?? (null as any),
      );
      return db.get<ReviewRow>("SELECT * FROM reviews WHERE id = ?", Number(lastInsertRowid));
    },
  },
};

// ---------------------------------------------------------------------------
// 4. Glue: attach each resolver function to its field in the parsed schema
// ---------------------------------------------------------------------------
// (graphql-tools' makeExecutableSchema does this for you. Doing it by hand shows there is no magic.)
export function buildExecutableSchema(): GraphQLSchema {
  const schema = buildSchema(typeDefs);
  for (const [typeName, fields] of Object.entries(resolvers)) {
    const type = schema.getType(typeName) as GraphQLObjectType;
    for (const [fieldName, fn] of Object.entries(fields)) type.getFields()[fieldName]!.resolve = fn as any;
  }
  return schema;
}
