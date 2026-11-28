#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SOLANA_DIR="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
source "${SCRIPT_DIR}/localnet-common.sh"
[[ -s "${BOOTSTRAP_KEYPAIR}" ]] || { echo "Preserved bootstrap keypair is missing; refusing to generate a replacement." >&2; exit 1; }
[[ -s "${PROGRAM_KEYPAIR}" ]] || { echo "Canonical Program Keypair is missing; refusing to generate a replacement." >&2; exit 1; }
verify_program_identity >/dev/null
for name in test-payer test-buyer cpi-wrapper-keypair; do
  key="${LOCAL_DIR}/${name}.json"
  [[ -s "${key}" ]] || { echo "Missing ${key}; run solana/scripts/localnet-identities.sh explicitly, or restore persistent identities from backup." >&2; exit 1; }
done
mkdir -p "${SOLANA_DIR}/target/deploy"
if [[ -e "${DEPLOY_KEYPAIR}" ]]; then
  [[ "$(solana-keygen pubkey "${DEPLOY_KEYPAIR}")" == "$(verify_program_identity)" ]] || { echo "Existing deploy keypair conflicts with canonical identity; refusing to overwrite it." >&2; exit 1; }
else
  install -m 600 "${PROGRAM_KEYPAIR}" "${DEPLOY_KEYPAIR}"
fi
export ECHOOLOOM_BOOTSTRAP_KEYPAIR_PATH="${BOOTSTRAP_KEYPAIR}"
export ECHOOLOOM_BOOTSTRAP_AUTHORITY="$(solana-keygen pubkey "${BOOTSTRAP_KEYPAIR}")"
export ANCHOR_PROVIDER_URL="${RPC_URL}"
export ANCHOR_WALLET="${TEST_PAYER}"
cd "${SOLANA_DIR}"
"${SCRIPT_DIR}/test-localnet.sh"
