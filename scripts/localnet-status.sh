#!/usr/bin/env bash
set -euo pipefail
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/localnet-common.sh"
if rpc_ready; then
  pid="unknown"
  [[ -s "${LOCAL_DIR}/validator.pid" ]] && pid="$(cat "${LOCAL_DIR}/validator.pid")"
  genesis="$(solana genesis-hash --url "${RPC_URL}")"
  echo "Localnet: healthy at ${RPC_URL}; PID ${pid}; genesis ${genesis}"
else
  echo "Localnet: stopped or unhealthy at ${RPC_URL}"
  exit 1
fi
if [[ -s "${LOCAL_DIR}/localnet.env" ]]; then
  echo "Local setup metadata: ${LOCAL_DIR}/localnet.env"
else
  echo "Local setup metadata: not initialized"
fi
