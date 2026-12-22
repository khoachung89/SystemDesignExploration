# Go standard library only; the image is one static binary.
FROM golang:1.24-alpine AS build
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 go build -o /out/datanode ./cmd/datanode

FROM alpine:3.22
COPY --from=build /out/datanode /usr/local/bin/datanode
RUN adduser -D -u 10001 node && mkdir /data && chown node /data
USER node
ENV DATA_DIR=/data LISTEN=:9000
EXPOSE 9000
HEALTHCHECK --interval=5s --timeout=2s --retries=3 CMD wget -qO- http://127.0.0.1:9000/healthz >/dev/null || exit 1
CMD ["datanode"]
