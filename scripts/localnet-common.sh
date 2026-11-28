#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SOLANA_DIR="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
LOCAL_DIR="${SOLANA_DIR}/.local"
RPC_URL="http://127.0.0.1:8899"
PROGRAM_KEYPAIR="${LOCAL_DIR}/echoloom_marketplace-keypair.json"
DEPLOY_KEYPAIR="${SOLANA_DIR}/target/deploy/echoloom_marketplace-keypair.json"
BOOTSTRAP_KEYPAIR="${LOCAL_DIR}/bootstrap-authority.json"
TEST_PAYER="${LOCAL_DIR}/test-payer.json"

require_command() {
  command -v "$1" >/dev/null 2>&1 || { echo "Required command not found: $1" >&2; return 1; }
}

verify_program_identity() {
  require_command solana-keygen
  require_command node
  [[ -s "${PROGRAM_KEYPAIR}" ]] || { echo "Canonical Program Keypair is missing at ${PROGRAM_KEYPAIR}; restore it from backup. Refusing to generate a replacement." >&2; return 1; }
  local canonical declared anchor_id idl_id
  canonical="$(solana-keygen pubkey "${PROGRAM_KEYPAIR}")"
  declared="$(sed -n 's/.*declare_id!("\([^"]*\)").*/\1/p' "${SOLANA_DIR}/programs/echoloom_marketplace/src/lib.rs")"
  anchor_id="$(sed -n '/\[programs.localnet\]/,/^\[/s/^echoloom_marketplace = "\([^"]*\)"/\1/p' "${SOLANA_DIR}/Anchor.toml")"
  if [[ -s "${SOLANA_DIR}/idl/echoloom_marketplace.json" ]]; then
    require_command node
    idl_id="$(node -e 'const idl=require(process.argv[1]); process.stdout.write(idl.address || "")' "${SOLANA_DIR}/idl/echoloom_marketplace.json")"
  else
    idl_id="missing"
  fi
  [[ "${canonical}" == "${declared}" && "${canonical}" == "${anchor_id}" && "${canonical}" == "${idl_id}" ]] || {
    echo "Program identity mismatch: canonical keypair=${canonical}, declare_id=${declared}, Anchor.toml=${anchor_id}, IDL address=${idl_id}." >&2
    return 1
  }
  printf '%s\n' "${canonical}"
}

rpc_ready() {
  solana cluster-version --url "${RPC_URL}" >/dev/null 2>&1
}
