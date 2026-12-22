# syntax=docker/dockerfile:1
# Multi-stage production build for DiscipleOS live cohort WebSocket server.
# Build from repository root:
#   docker build -f crates/cohort-server/Dockerfile -t discipleos-cohort-server .

FROM rust:1-slim-bookworm AS builder
WORKDIR /app

COPY Cargo.toml Cargo.lock ./
COPY crates ./crates

RUN cargo build --release -p cohort-server --locked

FROM debian:bookworm-slim AS runtime
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --system --uid 10001 --create-home appuser

COPY --from=builder /app/target/release/cohort-server /usr/local/bin/cohort-server

USER appuser
ENV PORT=8080
ENV RUST_LOG=info,cohort_server=info
EXPOSE 8080

CMD ["/usr/local/bin/cohort-server"]
