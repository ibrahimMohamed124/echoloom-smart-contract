#!/usr/bin/env bash
set -euo pipefail
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/localnet-common.sh"
pidfile="${LOCAL_DIR}/validator.pid"
if [[ ! -s "${pidfile}" ]]; then echo "No project Localnet PID file; nothing stopped."; exit 0; fi
pid="$(cat "${pidfile}")"
if ! kill -0 "${pid}" 2>/dev/null; then rm -f "${pidfile}"; echo "Removed stale Localnet PID file."; exit 0; fi
command_line="$(tr '\0' ' ' <"/proc/${pid}/cmdline" 2>/dev/null || true)"
if [[ "${command_line}" != *solana-test-validator* || "${command_line}" != *"${SOLANA_DIR}/.local/ledger"* && "${command_line}" != *".local/ledger"* ]]; then
  echo "PID ${pid} does not match this project's validator command; refusing to stop it." >&2
  exit 1
fi
kill "${pid}"
for _ in $(seq 1 20); do
  if ! kill -0 "${pid}" 2>/dev/null; then rm -f "${pidfile}"; echo "Stopped project Localnet (PID ${pid}); ledger preserved."; exit 0; fi
  sleep 1
done
echo "Validator PID ${pid} did not stop promptly; see ${LOCAL_DIR}/validator.log." >&2
exit 1
