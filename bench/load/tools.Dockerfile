# The load benchmark's own tools, apart from the app: the load generator, the sampler and DuckDB's CLI, which loads a
# run's records and summarizes them (summary.sql).
FROM golang:1.27.5-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
RUN CGO_ENABLED=0 go build -o /out/ ./cmd/...

FROM debian:bookworm-slim
ARG TARGETARCH
ADD https://github.com/duckdb/duckdb/releases/download/v1.5.6/duckdb_cli-linux-${TARGETARCH}.gz /tmp/duckdb.gz
RUN gunzip -c /tmp/duckdb.gz > /usr/local/bin/duckdb && chmod +x /usr/local/bin/duckdb && rm /tmp/duckdb.gz
COPY --from=build /out/ /usr/local/bin/
