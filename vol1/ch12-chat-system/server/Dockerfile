FROM rust:1.97-slim AS build
WORKDIR /src
# Build dependencies first so code edits don't rebuild them.
COPY Cargo.toml Cargo.lock ./
RUN mkdir -p src/bin && echo 'fn main(){}' > src/main.rs && echo 'fn main(){}' > src/bin/loadgen.rs \
    && cargo build --release --locked && rm -rf src
COPY src ./src
RUN touch src/main.rs src/bin/loadgen.rs && cargo build --release --locked

FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
# `chat` is the server; `loadgen` is the test client (check / load / failover)
COPY --from=build /src/target/release/chat /src/target/release/loadgen /usr/local/bin/
ENV LISTEN=0.0.0.0:8080
EXPOSE 8080
# On SIGTERM the server leaves discovery and closes sockets with code 1012,
# so clients reconnect elsewhere before the process exits.
CMD ["chat"]
