# Runtime image for book-graph. Built by CI, run on localhost by the "Deploy" stage.
FROM node:26-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
# Node runs the TypeScript directly (type stripping), so there is no compile step.
ENV PORT=4000 DB_PATH=/data/book-graph.db
VOLUME /data
EXPOSE 4000
HEALTHCHECK CMD node -e "fetch('http://localhost:4000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.ts"]
