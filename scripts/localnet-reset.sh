#!/usr/bin/env bash
set -euo pipefail
source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/localnet-common.sh"
echo "WARNING: this deletes Localnet on-chain state in ${LOCAL_DIR}/ledger. Keypairs and the SQLite database are preserved."
read -r -p 'Type RESET LOCALNET to continue: ' confirmation
[[ "${confirmation}" == "RESET LOCALNET" ]] || { echo "Reset cancelled."; exit 1; }
"${SCRIPT_DIR}/localnet-down.sh"
if [[ -d "${LOCAL_DIR}/ledger" ]]; then rm -rf -- "${LOCAL_DIR}/ledger"; fi
echo "Localnet ledger removed. SQLite payment rows were preserved; old-genesis entitlements fail closed. After reinitialization, optional scoped cleanup is documented in docs/LOCAL_DEVELOPMENT.md."
