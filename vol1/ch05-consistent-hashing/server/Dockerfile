# Both binaries (router and cachenode) in one tiny image; pick one with the command.
FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY . .
# Standard library only, so there is nothing to download.
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/router ./cmd/router \
 && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/cachenode ./cmd/cachenode

FROM scratch
COPY --from=build /out/ /bin/
USER 10001:10001
EXPOSE 8080 8081
CMD ["/bin/router"]
