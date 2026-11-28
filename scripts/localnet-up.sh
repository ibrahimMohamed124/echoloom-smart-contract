#!/usr/bin/env bash
set -euo pipefail
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/localnet-common.sh"

require_command solana-test-validator
require_command solana
verify_program_identity >/dev/null
mkdir -p "${LOCAL_DIR}/ledger"
chmod 700 "${LOCAL_DIR}"

if [[ -s "${LOCAL_DIR}/validator.pid" ]]; then
  pid="$(cat "${LOCAL_DIR}/validator.pid")"
  if kill -0 "${pid}" 2>/dev/null; then
    if rpc_ready; then echo "Localnet already running at ${RPC_URL} (PID ${pid})."; exit 0; fi
    echo "PID ${pid} is alive but RPC is not healthy. See ${LOCAL_DIR}/validator.log." >&2
    exit 1
  fi
  rm -f "${LOCAL_DIR}/validator.pid"
fi
if rpc_ready; then
  echo "RPC is already serving at ${RPC_URL}, but this project has no live validator PID. Refusing to start a duplicate." >&2
  exit 1
fi

cd "${SOLANA_DIR}"
nohup setsid solana-test-validator --ledger .local/ledger --bind-address 127.0.0.1 --rpc-port 8899 \
  >.local/validator.log 2>&1 </dev/null &
pid=$!
printf '%s\n' "${pid}" >"${LOCAL_DIR}/validator.pid"
chmod 600 "${LOCAL_DIR}/validator.pid" "${LOCAL_DIR}/validator.log"
for _ in $(seq 1 60); do
  if rpc_ready; then echo "Localnet is ready at ${RPC_URL} (PID ${pid}); persistent ledger: ${LOCAL_DIR}/ledger"; exit 0; fi
  if ! kill -0 "${pid}" 2>/dev/null; then break; fi
  sleep 1
done
cat "${LOCAL_DIR}/validator.log" >&2
echo "Localnet failed to become ready. Inspect ${LOCAL_DIR}/validator.log." >&2
exit 1
