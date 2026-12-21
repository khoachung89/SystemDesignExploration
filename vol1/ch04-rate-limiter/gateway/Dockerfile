FROM rust:1.97-slim AS build
WORKDIR /src
# Build dependencies first so code edits don't rebuild them.
COPY Cargo.toml Cargo.lock ./
RUN mkdir -p src/bin && echo 'fn main(){}' > src/main.rs && echo 'fn main(){}' > src/bin/upstream.rs \
    && touch src/lib.rs && cargo build --release && rm -rf src
COPY . .
RUN touch src/main.rs src/lib.rs src/bin/upstream.rs && cargo build --release

FROM debian:trixie-slim
RUN useradd --system --uid 10001 app
COPY --from=build /src/target/release/gateway /src/target/release/upstream /usr/local/bin/
COPY rules.toml /etc/gateway/rules.toml
ENV RULES_FILE=/etc/gateway/rules.toml LISTEN=0.0.0.0:8080
USER app
EXPOSE 8080
CMD ["gateway"]
