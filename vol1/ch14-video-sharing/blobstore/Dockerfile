FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/blobstore ./cmd/blobstore

FROM alpine:3.22
RUN apk add --no-cache wget && adduser -D -u 10001 blob && mkdir /data && chown blob /data
COPY --from=build /out/blobstore /usr/local/bin/blobstore
USER blob
VOLUME /data
EXPOSE 9000
ENTRYPOINT ["blobstore"]
