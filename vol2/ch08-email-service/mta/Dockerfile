# Builds both Go programs (standard library only) into one small image.
FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY . .
RUN CGO_ENABLED=0 go build -o /out/smtp-in ./cmd/smtp-in && CGO_ENABLED=0 go build -o /out/xa ./cmd/xa

FROM alpine:3.22
COPY --from=build /out/ /usr/local/bin/
RUN adduser -D -u 10001 mail && mkdir /blobs && chown mail /blobs
USER mail
CMD ["smtp-in"]
