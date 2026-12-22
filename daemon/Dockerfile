# Multi-stage ultra-tiny static Go daemon image (~7 MB)
FROM golang:1.27-alpine AS builder
WORKDIR /src
COPY go.mod ./
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/linkmedicd ./cmd/linkmedicd

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=builder /out/linkmedicd /usr/local/bin/linkmedicd
EXPOSE 8742
ENTRYPOINT ["/usr/local/bin/linkmedicd"]
CMD ["--sim-mode", "--dry-run", "--listen", "0.0.0.0:8742"]
