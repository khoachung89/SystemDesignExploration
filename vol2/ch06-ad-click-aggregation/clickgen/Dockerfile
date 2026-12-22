FROM golang:1.24-alpine AS build
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/clickgen .

FROM alpine:3.22
COPY --from=build /out/clickgen /usr/local/bin/clickgen
ENTRYPOINT ["clickgen"]
