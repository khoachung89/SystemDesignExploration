FROM golang:1.27-alpine AS build
WORKDIR /src
COPY . .
# Standard library only, so there is nothing to download.
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/kvnode ./cmd/kvnode \
 && mkdir -p /out/data

FROM scratch
COPY --from=build /out/kvnode /bin/kvnode
COPY --from=build --chown=10001:10001 /out/data /data
USER 10001:10001
EXPOSE 7000
VOLUME /data
CMD ["/bin/kvnode"]
