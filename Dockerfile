# syntax=docker/dockerfile:1
# ENT-07 (F785): Multi-stage self-hosted Enterprise container (React SPA + Rust Axum server)

FROM node:22-bookworm-slim AS web-builder
WORKDIR /build
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/design/package.json packages/design/package.json
RUN npm ci --ignore-scripts
COPY packages ./packages
COPY apps/web ./apps/web
ENV VITE_SPEKIN_DATA=api
RUN npm run build -w @spekin/web

FROM rust:1.86-bookworm AS rust-builder
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY fixtures ./fixtures
RUN cargo build --release -p spekin-server --bin spekin-server

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git curl && rm -rf /var/lib/apt/lists/*
RUN useradd --create-home --uid 10001 spekin
WORKDIR /app
COPY --from=rust-builder /build/target/release/spekin-server /usr/local/bin/spekin-server
COPY --from=web-builder /build/apps/web/dist /app/dist
RUN mkdir -p /var/lib/spekin && chown -R spekin:spekin /app /var/lib/spekin

USER spekin
ENV SPEKIN_HOST=0.0.0.0
ENV SPEKIN_PORT=8787
ENV SPEKIN_DATA=/var/lib/spekin
ENV SPEKIN_SERVE_DIST=/app/dist
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["curl", "-fsS", "127.0.0.1:8787/api/health/ready"]

CMD ["/usr/local/bin/spekin-server"]
