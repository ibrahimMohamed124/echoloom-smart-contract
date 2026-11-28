#!/usr/bin/env bash
set -euo pipefail
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/localnet-common.sh"
require_command anchor
require_command solana
require_command solana-keygen
"${SCRIPT_DIR}/localnet-status.sh"
program_id="$(verify_program_identity)"
[[ -s "${BOOTSTRAP_KEYPAIR}" ]] || { echo "Bootstrap keypair is missing; refusing to build with a replacement authority." >&2; exit 1; }
[[ -s "${TEST_PAYER}" ]] || { echo "Persistent deploy payer is missing at ${TEST_PAYER}; restore it from backup. It is never regenerated." >&2; exit 1; }
export ECHOOLOOM_BOOTSTRAP_AUTHORITY="$(solana-keygen pubkey "${BOOTSTRAP_KEYPAIR}")"
export ECHOOLOOM_BOOTSTRAP_KEYPAIR_PATH="${BOOTSTRAP_KEYPAIR}"
export ANCHOR_PROVIDER_URL="${RPC_URL}"
export ANCHOR_WALLET="${TEST_PAYER}"
fund_if_below() {
  local key="$1" threshold="$2" amount="$3" balance
  balance="$(solana balance --lamports "$(solana-keygen pubkey "${key}")" --url "${RPC_URL}" | awk '{print $1}')"
  if [[ "${balance}" =~ ^[0-9]+$ ]] && (( balance < threshold )); then
    solana airdrop "${amount}" "$(solana-keygen pubkey "${key}")" --url "${RPC_URL}" >/dev/null
  fi
}
fund_if_below "${TEST_PAYER}" 5000000000 100
fund_if_below "${BOOTSTRAP_KEYPAIR}" 1000000000 5
for name in test-buyer creator-a creator-b; do
  key="${LOCAL_DIR}/${name}.json"
  [[ -s "${key}" ]] || { echo "Missing ${key}; run localnet-identities.sh explicitly." >&2; exit 1; }
  fund_if_below "${key}" 1000000000 5
done
"${SCRIPT_DIR}/build-local.sh"
if [[ "$(solana-keygen pubkey "${DEPLOY_KEYPAIR}")" != "${program_id}" ]]; then
  echo "Build output Program ID does not match the canonical keypair." >&2
  exit 1
fi
solana program deploy --program-id "${DEPLOY_KEYPAIR}" --url "${RPC_URL}" --keypair "${TEST_PAYER}" "${SOLANA_DIR}/target/deploy/echoloom_marketplace.so"
solana program show "${program_id}" --url "${RPC_URL}"
solana account "${program_id}" --url "${RPC_URL}" --output json | python3 -c 'import json,sys; value=json.load(sys.stdin)["account"]; assert value["executable"] is True, "deployed program account is not executable"; print("Verified executable program account owned by", value["owner"])'
