// Express app. GraphQL needs just ONE route: every query and mutation is a POST to /graphql.
import path from "node:path";
import express from "express";
import { createHandler } from "graphql-http/lib/use/express";
import { createDb, seed } from "./db.ts";
import { buildExecutableSchema, createContext } from "./schema.ts";

const db = createDb(process.env.DB_PATH ?? "book-graph.db");
seed(db);
const schema = buildExecutableSchema();

const app = express();

// Plain Express route next to GraphQL: handy for health checks (Jenkins/Docker use this later).
app.get("/health", (_req, res) => res.json({ ok: true }));

// graphql-http speaks the standard "GraphQL over HTTP" protocol.
// `context` runs per request, so each request gets fresh DataLoaders (their cache must not leak between users).
app.all("/graphql", createHandler({ schema, context: () => createContext(db) }));

// A real client page: a static HTML file whose React code sends its own queries to /graphql.
app.get("/catalog", (_req, res) => res.sendFile(path.join(import.meta.dirname, "catalog.html")));

// GraphiQL: a browser playground for writing queries, loaded from a CDN.
app.get("/", (_req, res) => {
  res.type("html").send(`<!doctype html>
<html><head><title>book-graph</title>
<link rel="stylesheet" href="https://unpkg.com/graphiql@3/graphiql.min.css" />
<style>body{margin:0;height:100vh}#g{height:100vh}</style></head>
<body><div id="g">Loading…</div>
<script crossorigin src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
<script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
<script crossorigin src="https://unpkg.com/graphiql@3/graphiql.min.js"></script>
<script>
  const fetcher = GraphiQL.createFetcher({ url: "/graphql" });
  ReactDOM.createRoot(document.getElementById("g")).render(React.createElement(GraphiQL, { fetcher }));
</script></body></html>`);
});

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => console.log(`GraphiQL: http://localhost:${port}  |  endpoint: POST /graphql`));
