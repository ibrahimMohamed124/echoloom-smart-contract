#!/usr/bin/env bash
set -euo pipefail
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/localnet-common.sh"
for key in "${PROGRAM_KEYPAIR}" "${BOOTSTRAP_KEYPAIR}" "${TEST_PAYER}" \
  "${LOCAL_DIR}/test-buyer.json" "${LOCAL_DIR}/creator-a.json" \
  "${LOCAL_DIR}/creator-b.json" "${LOCAL_DIR}/payment-signer.json" \
  "${LOCAL_DIR}/pause-authority.json" "${LOCAL_DIR}/treasury.json" \
  "${LOCAL_DIR}/echotest-mint-authority.json" "${LOCAL_DIR}/echotest-mint.json"; do
  [[ -s "${key}" ]] || { echo "Missing ${key}; restore persistent keys from backup. Initialize the disposable CPI test identity only by explicitly running localnet-identities.sh." >&2; exit 1; }
done
"${SCRIPT_DIR}/localnet-up.sh"
"${SCRIPT_DIR}/localnet-deploy.sh"
"${SCRIPT_DIR}/localnet-init.sh"
echo "Setup complete. Local public configuration is in ${LOCAL_DIR}/localnet.env."
