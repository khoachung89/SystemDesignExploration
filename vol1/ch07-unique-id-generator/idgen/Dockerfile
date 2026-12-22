FROM rust:1.97-slim AS build
WORKDIR /src
# Build dependencies first so code edits don't rebuild them.
COPY Cargo.toml Cargo.lock ./
RUN mkdir src && echo 'fn main(){}' > src/main.rs && cargo build --release && rm -rf src
COPY . .
RUN touch src/main.rs && cargo build --release

FROM debian:trixie-slim
RUN useradd --system --uid 10001 app
COPY --from=build /src/target/release/idgen /usr/local/bin/idgen
ENV LISTEN=0.0.0.0:8080
USER app
EXPOSE 8080
CMD ["idgen"]
