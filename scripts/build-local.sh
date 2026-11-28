#!/usr/bin/env bash
set -euo pipefail

# Build with a dedicated local-only bootstrap authority. Never use this key for
# production deployments.
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SOLANA_DIR="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
source "${SCRIPT_DIR}/localnet-common.sh"
cd "${SOLANA_DIR}"

if ! command -v solana-keygen >/dev/null 2>&1; then
  echo "solana-keygen was not found on PATH. Install the Solana CLI first." >&2
  exit 1
fi
if ! command -v anchor >/dev/null 2>&1; then
  echo "anchor was not found on PATH. Install the required Anchor CLI first." >&2
  exit 1
fi
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo was not found on PATH. Install Rust/Cargo first." >&2
  exit 1
fi

PROGRAM_ID="$(verify_program_identity)"
[[ -s "${BOOTSTRAP_KEYPAIR}" ]] || { echo "Missing preserved bootstrap authority: ${BOOTSTRAP_KEYPAIR}. Restore it from backup; no replacement will be generated." >&2; exit 1; }
mkdir -p "${SOLANA_DIR}/target/deploy"
if [[ -e "${DEPLOY_KEYPAIR}" ]]; then
  deploy_id="$(solana-keygen pubkey "${DEPLOY_KEYPAIR}")"
  [[ "${deploy_id}" == "${PROGRAM_ID}" ]] || { echo "Existing deploy keypair ${DEPLOY_KEYPAIR} has a different public address; refusing to overwrite it." >&2; exit 1; }
else
  install -m 600 "${PROGRAM_KEYPAIR}" "${DEPLOY_KEYPAIR}"
fi

if ! ECHOOLOOM_BOOTSTRAP_AUTHORITY="$(solana-keygen pubkey "${BOOTSTRAP_KEYPAIR}")"; then
  echo "Could not read the local bootstrap-authority keypair." >&2
  exit 1
fi
export ECHOOLOOM_BOOTSTRAP_AUTHORITY

# Build and run Rust tests in this same process so build.rs and cargo test
# receive the required ECHOOLOOM_BOOTSTRAP_AUTHORITY environment variable.
echo "Building Anchor program with local bootstrap authority ${ECHOOLOOM_BOOTSTRAP_AUTHORITY}..."
anchor build "$@"

IDL_SOURCE="${SOLANA_DIR}/target/idl/echoloom_marketplace.json"
IDL_DEST="${SOLANA_DIR}/idl/echoloom_marketplace.json"
if [[ ! -s "${IDL_SOURCE}" ]]; then
  echo "Anchor build completed, but the generated IDL was not found at ${IDL_SOURCE}." >&2
  exit 1
fi
GENERATED_ID="$(node -e 'const idl=require(process.argv[1]); process.stdout.write(idl.address || "")' "${IDL_SOURCE}")"
if [[ "${GENERATED_ID}" != "${PROGRAM_ID}" ]]; then
  echo "Generated IDL address ${GENERATED_ID:-missing} does not match canonical Program ID ${PROGRAM_ID}; refusing to copy it." >&2
  exit 1
fi
install -m 644 "${IDL_SOURCE}" "${IDL_DEST}"
echo "Updated ${IDL_DEST} from the successful Anchor build."

echo "Running Rust tests with the local bootstrap authority..."
cargo test -- --nocapture
