#!/usr/bin/env bash
set -euo pipefail
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/localnet-common.sh"
umask 077
require_command solana-keygen
verify_program_identity >/dev/null
required_persistent=(bootstrap-authority test-payer test-buyer creator-a creator-b payment-signer pause-authority treasury echotest-mint-authority echotest-mint)
for name in "${required_persistent[@]}"; do
  key="${LOCAL_DIR}/${name}.json"
  if [[ ! -s "${key}" ]]; then
    echo "Persistent Localnet identity is missing: ${key}. Restore it from your backup; it may control existing program, mint, token, or funded accounts." >&2
    exit 1
  fi
done
disposable="${LOCAL_DIR}/cpi-wrapper-keypair.json"
if [[ -s "${disposable}" ]]; then
  echo "All required Localnet identities exist; preserved them."
  exit 0
fi
if [[ -e "${disposable}" || -L "${disposable}" ]]; then
  echo "Refusing to overwrite existing but invalid identity file: ${disposable}" >&2
  exit 1
fi
echo "This explicit command creates only the disposable CPI wrapper test identity under ${LOCAL_DIR}."
read -r -p 'Type CREATE CPI TEST IDENTITY to continue: ' confirmation
[[ "${confirmation}" == "CREATE CPI TEST IDENTITY" ]] || { echo "Identity setup cancelled."; exit 1; }
mkdir -p "${LOCAL_DIR}"
temporary_dir="$(mktemp -d "${LOCAL_DIR}/.cpi-wrapper-keypair.XXXXXX")"
trap 'rm -f -- "${temporary_dir}/keypair.json"; rmdir -- "${temporary_dir}" 2>/dev/null || true' EXIT
temporary_key="${temporary_dir}/keypair.json"
solana-keygen new --no-bip39-passphrase --silent -o "${temporary_key}" >/dev/null
solana-keygen pubkey "${temporary_key}" >/dev/null
if ! ln -- "${temporary_key}" "${disposable}"; then
  echo "Another process created ${disposable}; refusing to replace it." >&2
  exit 1
fi
chmod 600 "${disposable}"
rm -f -- "${temporary_key}"
rmdir -- "${temporary_dir}"
trap - EXIT
echo "Created disposable local test identity: cpi-wrapper-keypair"
