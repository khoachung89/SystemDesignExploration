FROM golang:1.24-alpine AS build
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/fleet .

FROM alpine:3.22
COPY --from=build /out/fleet /usr/local/bin/fleet
EXPOSE 9399 9400-9420
ENTRYPOINT ["fleet"]
