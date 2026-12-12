# Ett image med Rust-serveren og den ferdigbygde web-appen.
# Bygges av GitHub Actions og hentes av VM-en (se deploy/).

FROM node:22-slim AS web
RUN corepack enable
WORKDIR /src
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY packages ./packages
COPY web ./web
COPY mobile/package.json ./mobile/package.json
RUN pnpm install --frozen-lockfile --filter "@spjelkdrift/web..." \
 && pnpm --filter @spjelkdrift/web build

FROM rust:1-bookworm AS server
WORKDIR /src
COPY server ./
# Spørringene er sjekket på forhånd (server/.sqlx), så bygget trenger ingen database.
ENV SQLX_OFFLINE=true
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --release --locked && cp target/release/spjelkdrift /spjelkdrift

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 spjelkdrift
COPY --from=server /spjelkdrift /usr/local/bin/spjelkdrift
COPY --from=web /src/web/dist /app/web
ENV WEB_DIST=/app/web BIND=0.0.0.0:8080 RUST_LOG=info
USER spjelkdrift
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD curl -fsS http://127.0.0.1:8080/api/health || exit 1
CMD ["spjelkdrift", "serve"]
