# protobase-changes as the platform runs it, the release binary changes-local.sh fetched into changes/.
FROM debian:bookworm-slim
COPY changes/protobase-changes /usr/local/bin/protobase-changes
USER nobody
ENTRYPOINT ["/usr/local/bin/protobase-changes"]
