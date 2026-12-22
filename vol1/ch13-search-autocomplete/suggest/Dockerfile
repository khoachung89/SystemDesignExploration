FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/autocomplete ./cmd/autocomplete

FROM alpine:3.22
RUN apk add --no-cache wget
COPY --from=build /out/autocomplete /usr/local/bin/autocomplete
EXPOSE 8080
# role is given as the first argument: "shard" or "gateway"
ENTRYPOINT ["autocomplete"]
CMD ["shard"]
