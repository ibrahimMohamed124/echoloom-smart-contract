#!/usr/bin/env bash
set -euo pipefail
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/localnet-common.sh"
if [[ $# -lt 1 || $# -gt 2 ]]; then echo "Usage: $0 <local-keypair-name> [SOL amount]" >&2; exit 2; fi
name="$1"
amount="${2:-5}"
[[ "${name}" =~ ^(test-payer|test-buyer|creator-a|creator-b|payment-signer|pause-authority|treasury)$ ]] || { echo "Only named local test identities can receive faucet SOL." >&2; exit 2; }
[[ "${amount}" =~ ^[0-9]+([.][0-9]+)?$ ]] || { echo "SOL amount must be a positive decimal." >&2; exit 2; }
awk "BEGIN { exit !(${amount} > 0) }" || { echo "SOL amount must be greater than zero." >&2; exit 2; }
key="${LOCAL_DIR}/${name}.json"
[[ -s "${key}" ]] || { echo "Missing ${key}; run the explicit local identity setup." >&2; exit 1; }
"${SCRIPT_DIR}/localnet-status.sh"
solana airdrop "${amount}" "$(solana-keygen pubkey "${key}")" --url "${RPC_URL}"
echo "For test tokens, set LOCALNET_INITIAL_BUYER_TOKENS and run localnet-init.sh; it mints only the configured Localnet ECHOTEST token."
