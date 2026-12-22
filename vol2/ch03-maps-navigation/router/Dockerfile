FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/router ./cmd/router \
 && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/tiles ./cmd/tiles

FROM alpine:3.22
RUN adduser -D -u 10001 app
COPY --from=build /out/ /usr/local/bin/
USER app
EXPOSE 8080 8081
# The same image runs both services: `router` (default) or `tiles`.
CMD ["router"]
