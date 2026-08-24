#!/bin/sh
set -e
# Railway volumes mount as root-owned; fix ownership once at start, then
# drop to the unprivileged node user for the actual server process.
if [ "$(id -u)" = "0" ]; then
  mkdir -p "${DATA_DIR:-/data}"
  chown -R node:node "${DATA_DIR:-/data}"
  exec gosu node "$@"
fi
exec "$@"
