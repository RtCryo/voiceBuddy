FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY widget/package.json widget/
COPY web/package.json web/
RUN npm ci
COPY . .
RUN npm run build

# The files of the speech recognition on the device, from one pinned commit and checked (shared/asr.ts).
FROM node:26-alpine AS asr
WORKDIR /app
COPY shared/asr.ts shared/
COPY scripts/fetch-asr.mjs scripts/asr-NOTICE.md scripts/
RUN node scripts/fetch-asr.mjs

# Claude Code answers for the provider Claude; it needs bash on Alpine.
FROM node:26-alpine AS runtime
ARG CLAUDE_CODE_VERSION=2.1.353
RUN apk add --no-cache bash && npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" && npm cache clean --force

# Node runs the TypeScript sources of the server directly, so there is no server build.
FROM runtime
WORKDIR /app
ENV NODE_ENV=production VOICEBUDDY_DB=/data/voicebuddy.sqlite
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY widget/package.json widget/
COPY web/package.json web/
RUN npm ci --omit=dev --workspace server && npm cache clean --force && mkdir /data && chown node:node /data
COPY server/src server/src
COPY server/migrations server/migrations
COPY shared shared
COPY --from=build /app/web/dist web/dist
COPY --from=build /app/widget/dist widget/dist
COPY --from=asr /app/asr asr
ARG VERSION=dev
ARG REVISION=unknown
LABEL org.opencontainers.image.source="https://github.com/RtCryo/voiceBuddy" \
      org.opencontainers.image.version="$VERSION" \
      org.opencontainers.image.revision="$REVISION"
USER node
EXPOSE 8080 8081
CMD ["node", "server/src/main.ts"]
