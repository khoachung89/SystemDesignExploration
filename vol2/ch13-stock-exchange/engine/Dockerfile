FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY . .
RUN CGO_ENABLED=0 go test ./... && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /phiencho ./cmd/phiencho

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /phiencho /phiencho
ENTRYPOINT ["/phiencho"]
