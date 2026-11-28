#!/usr/bin/env bash
set -euo pipefail
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/localnet-common.sh"
require_command node
require_command solana
require_command solana-keygen
program_id="$(verify_program_identity)"
for key in "${BOOTSTRAP_KEYPAIR}" "${TEST_PAYER}" "${LOCAL_DIR}/test-buyer.json" \
  "${LOCAL_DIR}/payment-signer.json" "${LOCAL_DIR}/pause-authority.json" \
  "${LOCAL_DIR}/treasury.json" "${LOCAL_DIR}/creator-a.json" \
  "${LOCAL_DIR}/creator-b.json" "${LOCAL_DIR}/echotest-mint-authority.json" \
  "${LOCAL_DIR}/echotest-mint.json"; do
  [[ -s "${key}" ]] || { echo "Required persistent Localnet identity is missing at ${key}; restore it from backup. No replacement will be generated." >&2; exit 1; }
done
"${SCRIPT_DIR}/localnet-status.sh"
[[ -s "${LOCAL_DIR}/localnet.env" ]] && echo "Existing setup will be verified; conflicting on-chain state is never overwritten."
cd "${SOLANA_DIR}"
export ECHOOLOOM_BOOTSTRAP_AUTHORITY="$(solana-keygen pubkey "${BOOTSTRAP_KEYPAIR}")"
export ECHOOLOOM_PROGRAM_ID="${program_id}"
export ANCHOR_PROVIDER_URL="${RPC_URL}"
export ANCHOR_WALLET="${TEST_PAYER}"
export LOCALNET_INITIAL_BUYER_TOKENS="${LOCALNET_INITIAL_BUYER_TOKENS:-10000}"
TS_NODE_COMPILER_OPTIONS='{"target":"es2020","lib":["es2020"]}' node -r ts-node/register scripts/localnet-init.ts
