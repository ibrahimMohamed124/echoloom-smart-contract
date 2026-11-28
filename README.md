# Echoloom — Solana Smart Contract

Echoloom is a creator marketplace for interactive, character-based experiences, built around blockchain-powered payments and creator monetization.

This repository contains the Solana on-chain payment infrastructure for Echoloom, implemented in Rust using the Anchor framework.

## Features

- **Signed Payment Authorization:** Cryptographically verified payment instructions using Ed25519 signatures.
- **SPL Token Payments:** Secure token transfers using the SPL Token Program and `TransferChecked`.
- **Creator Payouts:** Multiple recipient payouts validated against signed payment authorizations.
- **Purchase Receipts:** PDA-based on-chain purchase records.
- **Replay Protection:** Prevents processing the same order reference more than once.
- **Marketplace Administration:** Config management, authority rotation, and marketplace pause/resume functionality.
- **Account Validation:** Checks account ownership, mint addresses, associated token accounts, and program constraints.

## Tech Stack

- Rust
- Solana
- Anchor Framework
- SPL Token
- Ed25519
- Program Derived Addresses (PDAs)
- TypeScript (integration tests)

## Devnet Deployment

The current development deployment uses Solana Devnet.

| Parameter | Address |
|---|---|
| Program ID | `DDNC5iENR2hGuqYUWdng2Yru94YugtJLf37QEqutVH4J` |
| Marketplace Config PDA | `9FcbxfJejy34TDxtQkNPp4R5LsB6q8gfx1dJb2S6PiAa` |
| ECHOTEST Mint | `8APFzFSd3uFnYSojta6j198bTndRoWCfhx6YxXwu7h2V` |
| Platform Treasury | `2Y6iE7Fev4GzfmEtFXBrgy47T82ATxxib9ViRPiuzMC2` |
| Network | Solana Devnet |
| Token Decimals | 6 |

Token Program: Classic SPL Token.

## Payment Architecture

A purchase is authorized through a signed payment message containing the relevant order, buyer, product, mint, amount, recipient, and configuration information.

The on-chain program validates the authorization and account constraints before executing SPL token transfers and creating the purchase receipt.

The payout amounts are supplied through the signed authorization. The program validates the payout entries and their total; fixed marketplace payout percentages are not independently enforced by the current contract implementation.

## Repository Structure

```text
programs/
  echoloom_marketplace/
    src/
      authorization/
      instructions/
      state/
      token/
tests/
  echoloom_marketplace.ts
```

## Development

Requirements:

- Rust toolchain specified by `rust-toolchain.toml`
- Solana CLI
- Anchor CLI
- Node.js and npm

Run Rust checks from the Anchor workspace:

```bash
cargo check --locked
cargo test --locked
cargo clippy --locked --all-targets -- -D warnings
cargo fmt --check
```

Integration tests are configured through Anchor and TypeScript. Run them only with an explicitly configured Localnet environment. The Devnet workspace configuration must not be used for local integration testing without changing the provider configuration to Localnet.

## Project Status

**Development / Devnet Prototype**

The program has been deployed to Devnet and its marketplace configuration has been initialized according to the current project deployment records.

Security review, integration testing, and deployed-binary verification are still ongoing.

This repository should not be considered production-ready or independently security-audited.

## Security

Never commit:

- Private keys or wallet keypair JSON files.
- Seed phrases.
- `.env` files containing secrets.
- `.devnet/` or `.local/` directories.
- Local databases or deployment credentials.

All transaction signing keys must remain outside the public repository.

## License

No open-source license has been selected yet.