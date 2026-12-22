FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /providers .

FROM scratch
COPY --from=build /providers /providers
USER 10001
EXPOSE 8090
ENTRYPOINT ["/providers"]
