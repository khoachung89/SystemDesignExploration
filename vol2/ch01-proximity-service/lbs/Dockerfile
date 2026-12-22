FROM rust:1.97-slim AS build
WORKDIR /src
# Build dependencies first so code edits don't rebuild them.
COPY Cargo.toml Cargo.lock ./
RUN mkdir src && echo 'fn main(){}' > src/main.rs && cargo build --release && rm -rf src
COPY . .
RUN touch src/main.rs && cargo build --release

FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 app
COPY --from=build /src/target/release/lbs /usr/local/bin/
# glibc gives each busy thread its own heap; the quadtree rebuild then leaves
# hundreds of MB stranded. Two arenas kept RSS near 300 MB instead of ~750 MB.
ENV LISTEN=0.0.0.0:8080 MALLOC_ARENA_MAX=2
USER app
EXPOSE 8080
CMD ["lbs"]
