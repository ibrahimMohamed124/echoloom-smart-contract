import * as anchor from "@anchor-lang/core";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotent,
  createMint,
  getAccount,
  getMint,
  mintTo,
} from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "..");
const local = path.join(root, ".local");
const rpc = "http://127.0.0.1:8899";
const keypair = (name: string) =>
  Keypair.fromSecretKey(
    Uint8Array.from(
      JSON.parse(readFileSync(path.join(local, `${name}.json`), "utf8"))
    )
  );
const required = [
  "bootstrap-authority",
  "test-payer",
  "payment-signer",
  "pause-authority",
  "treasury",
  "creator-a",
  "creator-b",
  "test-buyer",
  "echotest-mint-authority",
  "echotest-mint",
];
for (const name of required) {
  if (!existsSync(path.join(local, `${name}.json`))) {
    throw new Error(
      `Missing .local/${name}.json; run localnet-identities.sh explicitly.`
    );
  }
}

async function main() {
  const connection = new Connection(rpc, "confirmed");
  const payer = keypair("test-payer");
  const bootstrap = keypair("bootstrap-authority");
  const mintAuthority = keypair("echotest-mint-authority");
  const mintKeypair = keypair("echotest-mint");
  const authSigner = keypair("payment-signer");
  const pauseAuthority = keypair("pause-authority");
  const treasury = keypair("treasury");
  const genesis = await connection.getGenesisHash();
  const expectedProgramId = process.env.ECHOOLOOM_PROGRAM_ID;
  if (!expectedProgramId)
    throw new Error("ECHOOLOOM_PROGRAM_ID must be derived from the canonical Program Keypair by localnet-init.sh.");
  const provider = anchor.AnchorProvider.env();
  const idl = JSON.parse(
    readFileSync(path.join(root, "idl/echoloom_marketplace.json"), "utf8")
  );
  if (idl.address !== expectedProgramId)
    throw new Error(`IDL address ${idl.address ?? "missing"} does not match canonical Program ID ${expectedProgramId}.`);
  const programId = new PublicKey(expectedProgramId);
  const program = new anchor.Program(idl, provider) as any;
  if (!program.programId.equals(programId))
    throw new Error("IDL program ID does not match the canonical Program ID.");

  const mintAddress = mintKeypair.publicKey;
  const mintInfo = await connection.getAccountInfo(mintAddress);
  if (!mintInfo) {
    await createMint(
      connection,
      payer,
      mintAuthority.publicKey,
      null,
      6,
      mintKeypair
    );
  }
  const mint = await getMint(connection, mintAddress);
  if (
    mint.decimals !== 6 ||
    !mint.mintAuthority?.equals(mintAuthority.publicKey)
  ) {
    throw new Error(
      "Existing ECHOTEST mint does not match its configured authority or 6 decimals."
    );
  }

  const tokenOwners = [
    treasury,
    keypair("creator-a"),
    keypair("creator-b"),
    keypair("test-buyer"),
  ];
  const tokenAccounts = new Map<string, PublicKey>();
  for (const owner of tokenOwners) {
    const ata = await createAssociatedTokenAccountIdempotent(
      connection,
      payer,
      mintAddress,
      owner.publicKey,
      {},
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    const tokenAccount = await getAccount(connection, ata);
    if (
      !tokenAccount.mint.equals(mintAddress) ||
      !tokenAccount.owner.equals(owner.publicKey)
    ) {
      throw new Error(
        `Token account ${ata.toBase58()} does not match the configured owner and mint.`
      );
    }
    tokenAccounts.set(owner.publicKey.toBase58(), ata);
  }
  const buyer = keypair("test-buyer");
  const buyerAta = tokenAccounts.get(buyer.publicKey.toBase58())!;
  const existingBuyerBalance = (await getAccount(connection, buyerAta)).amount;
  const desired =
    BigInt(process.env.LOCALNET_INITIAL_BUYER_TOKENS ?? "10000") *
    BigInt(1_000_000);
  if (existingBuyerBalance < desired) {
    await mintTo(
      connection,
      payer,
      mintAddress,
      buyerAta,
      mintAuthority,
      desired - existingBuyerBalance
    );
  }

  const [config] = PublicKey.findProgramAddressSync(
    [Buffer.from("marketplace_config")],
    programId
  );
  const domainHash = createHash("sha256")
    .update("echoloom-localnet-payment-domain-v1")
    .digest();
  const current = await connection.getAccountInfo(config);
  if (!current) {
    await program.methods
      .initializeMarketplace({
        platformTreasuryOwner: treasury.publicKey,
        authorizationSigner: authSigner.publicKey,
        pauseAuthority: pauseAuthority.publicKey,
        deploymentDomainHash: [...domainHash],
      })
      .accounts({
        bootstrapAuthority: bootstrap.publicKey,
        config,
        paymentMint: mintAddress,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([bootstrap])
      .rpc({ commitment: "confirmed" });
  }
  const state = await connection.getAccountInfo(config, "confirmed");
  if (!state || !state.owner.equals(programId))
    throw new Error("MarketplaceConfig is absent or owned by another program.");
  const configState = await program.account.marketplaceConfig.fetch(config);
  const matches =
    configState.paymentMint.equals(mintAddress) &&
    configState.platformTreasuryOwner.equals(treasury.publicKey) &&
    configState.authorizationSigner.equals(authSigner.publicKey) &&
    configState.pauseAuthority.equals(pauseAuthority.publicKey) &&
    Buffer.from(configState.deploymentDomainHash).equals(domainHash);
  if (!matches)
    throw new Error(
      "Existing MarketplaceConfig conflicts with requested Localnet setup; refusing to overwrite it."
    );

  const values = {
    PAYMENTS_ENABLED: "true",
    PAYMENTS_CLUSTER: "localnet",
    PAYMENTS_RPC_URL: rpc,
    PAYMENTS_EXPECTED_GENESIS_HASH: genesis,
    PAYMENTS_PROGRAM_ID: programId.toBase58(),
    PAYMENTS_MINT: mintAddress.toBase58(),
    PAYMENTS_MINT_DECIMALS: "6",
    PAYMENTS_TOKEN_PROGRAM: TOKEN_PROGRAM_ID.toBase58(),
    PAYMENTS_TREASURY_WALLET: treasury.publicKey.toBase58(),
    PAYMENTS_DEPLOYMENT_DOMAIN_HASH: domainHash.toString("hex"),
    PAYMENTS_SIGNER_KEY_VERSION: "1",
    PAYMENTS_SIGNER_KEY_PATH: path.join(local, "payment-signer.json"),
    LOCALNET_CREATOR_A_WALLET: keypair("creator-a").publicKey.toBase58(),
    LOCALNET_CREATOR_B_WALLET: keypair("creator-b").publicKey.toBase58(),
    LOCALNET_BUYER_WALLET: buyer.publicKey.toBase58(),
    LOCALNET_TREASURY_WALLET: treasury.publicKey.toBase58(),
    LOCALNET_TEST_TOKEN_MINT: mintAddress.toBase58(),
    LOCALNET_TEST_TOKEN_SYMBOL: "ECHOTEST",
  };
  writeFileSync(
    path.join(local, "localnet.env"),
    `${Object.entries(values)
      .map(([key, value]) => `${key}=${value}`)
      .join("\n")}\n`,
    { mode: 0o600 }
  );
  console.log(
    `Localnet initialized: program=${programId.toBase58()} mint=${mintAddress.toBase58()} genesis=${genesis}`
  );
  console.log(
    `MarketplaceConfig=${config.toBase58()} buyer test-token base units=${
      (await getAccount(connection, buyerAta)).amount
    }`
  );
  console.log(
    `Payment signer key file: ${path.join(
      local,
      "payment-signer.json"
    )} (secret; never copy to frontend)`
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
