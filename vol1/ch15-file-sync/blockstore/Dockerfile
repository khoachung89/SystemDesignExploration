FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /blockstore .

FROM alpine:3.22
RUN apk add --no-cache wget && adduser -D -u 10001 app && mkdir /data && chown app /data
COPY --from=build /blockstore /usr/local/bin/blockstore
USER app
VOLUME /data
EXPOSE 9100
CMD ["blockstore"]
