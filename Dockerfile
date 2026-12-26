# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS web
WORKDIR /app
COPY liquid-glass-react/package.json liquid-glass-react/package-lock.json ./liquid-glass-react/
RUN npm ci --prefix liquid-glass-react --no-audit --no-fund
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY liquid-glass-react/src ./liquid-glass-react/src
COPY liquid-glass-react/tsconfig.json liquid-glass-react/style.css liquid-glass-react/style.css.d.ts ./liquid-glass-react/
COPY tsconfig.base.json tsconfig.web.json vite.config.ts ./
COPY shared ./shared
COPY web ./web
ENV VITE_BASE_PATH=/ops/
RUN npm run build:web

FROM rust:1.96-slim-bookworm AS rust
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/app/target \
    cargo build --locked --release --bins -j 3 && \
    cp target/release/console target/release/relay target/release/probe /usr/local/bin/

FROM debian:bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=rust /usr/local/bin/console /usr/local/bin/relay /usr/local/bin/probe /usr/local/bin/
COPY --from=web /app/dist/web ./dist/web
COPY THIRD_PARTY_NOTICES.md ./
USER 1000:1000
EXPOSE 8080 8090
CMD ["console"]
