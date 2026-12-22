FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/tsdb ./cmd/tsdb

FROM alpine:3.22
COPY --from=build /out/tsdb /usr/local/bin/tsdb
# Write-ahead log and blocks live here; mount a volume so a restart replays the log.
VOLUME /data
EXPOSE 9300
ENTRYPOINT ["tsdb"]
