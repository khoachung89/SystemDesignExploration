FROM rust:1.97-slim AS build
WORKDIR /src
# Build dependencies first so code edits don't rebuild them.
COPY Cargo.toml Cargo.lock ./
RUN mkdir src && echo 'fn main(){}' > src/main.rs && cargo build --release && rm -rf src
COPY . .
RUN touch src/main.rs && cargo build --release

FROM debian:trixie-slim
RUN useradd --system --uid 10001 app
COPY --from=build /src/target/release/tuigon /usr/local/bin/tuigon
USER app
# Same image, two roles: "tuigon shard" or "tuigon gateway".
CMD ["tuigon", "gateway"]
