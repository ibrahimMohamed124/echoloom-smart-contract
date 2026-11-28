import * as anchor from "@anchor-lang/core";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getMint,
  getAccount,
} from "@solana/spl-token";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const RPC = "https://api.devnet.solana.com";
const EXPECTED_GENESIS =
  "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

const PROGRAM_ID = new PublicKey(
  "DDNC5iENR2hGuqYUWdng2Yru94YugtJLf37QEqutVH4J"
);

const BOOTSTRAP_ADDRESS = new PublicKey(
  "D129heFx1RTeKnFHTJDr1ZWDoeqvgDZmsUUQ5p3LUzx3"
);

const TREASURY = new PublicKey(
  "2Y6iE7Fev4GzfmEtFXBrgy47T82ATxxib9ViRPiuzMC2"
);

const DECIMALS = 6;

const DOMAIN_HASH = createHash("sha256")
  .update("echoloom-devnet-payment-domain-v1")
  .digest();

const ROOT = path.resolve(__dirname, "..");
const DEVNET = path.join(ROOT, ".devnet");

function loadKeypair(name: string): Keypair {
  const filename = path.join(DEVNET, `${name}.json`);

  if (!existsSync(filename)) {
    throw new Error(`Missing keypair: ${filename}`);
  }

  const secret = JSON.parse(
    readFileSync(filename, "utf8")
  ) as number[];

  return Keypair.fromSecretKey(Uint8Array.from(secret));
}

function verifyConfig(state: any, expected: any) {
  const valid =
    state.configAuthority.equals(expected.bootstrap) &&
    state.paymentMint.equals(expected.mint) &&
    state.tokenProgram.equals(TOKEN_PROGRAM_ID) &&
    state.platformTreasuryOwner.equals(TREASURY) &&
    state.authorizationSigner.equals(expected.paymentSigner) &&
    state.pauseAuthority.equals(expected.pauseAuthority) &&
    Buffer.from(state.deploymentDomainHash).equals(DOMAIN_HASH);

  if (!valid) {
    throw new Error(
      "MarketplaceConfig conflicts with expected Devnet configuration. Refusing to modify it."
    );
  }
}

async function main() {
  const connection = new Connection(RPC, "finalized");

  const bootstrap = loadKeypair("bootstrap-authority");
  const mintAuthority = loadKeypair("mint-authority");
  const paymentSigner = loadKeypair("payment-signer");
  const pauseAuthority = loadKeypair("pause-authority");

  const mint = loadKeypair("echotest-mint").publicKey;

  if (!bootstrap.publicKey.equals(BOOTSTRAP_ADDRESS)) {
    throw new Error("Bootstrap Authority mismatch.");
  }

  const genesis = await connection.getGenesisHash();

  if (genesis !== EXPECTED_GENESIS) {
    throw new Error(`Wrong Solana cluster: ${genesis}`);
  }

  const idl = JSON.parse(
    readFileSync(
      path.join(ROOT, "target/idl/echoloom_marketplace.json"),
      "utf8"
    )
  );

  if (idl.address !== PROGRAM_ID.toBase58()) {
    throw new Error("IDL Program ID mismatch.");
  }

  const programInfo = await connection.getAccountInfo(
    PROGRAM_ID,
    "finalized"
  );

  if (!programInfo?.executable) {
    throw new Error("Program is not executable on Devnet.");
  }

  const program = new anchor.Program(
    idl,
    { connection }
  ) as any;

  // Verify the existing Mint. Never create another one here.
  const mintState = await getMint(
    connection,
    mint,
    "finalized",
    TOKEN_PROGRAM_ID
  );

  if (
    mintState.decimals !== DECIMALS ||
    !mintState.mintAuthority?.equals(mintAuthority.publicKey) ||
    mintState.freezeAuthority !== null
  ) {
    throw new Error("ECHOTEST Mint validation failed.");
  }

  // Verify the existing Treasury ATA.
  const treasuryAta = getAssociatedTokenAddressSync(
    mint,
    TREASURY,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const treasuryState = await getAccount(
    connection,
    treasuryAta,
    "finalized",
    TOKEN_PROGRAM_ID
  );

  if (
    !treasuryState.owner.equals(TREASURY) ||
    !treasuryState.mint.equals(mint)
  ) {
    throw new Error("Treasury ATA validation failed.");
  }

  const [config] = PublicKey.findProgramAddressSync(
    [Buffer.from("marketplace_config")],
    PROGRAM_ID
  );

  const expected = {
    bootstrap: bootstrap.publicKey,
    mint,
    paymentSigner: paymentSigner.publicKey,
    pauseAuthority: pauseAuthority.publicKey,
  };

  // Idempotency: if already initialized, verify and exit.
  const existing = await connection.getAccountInfo(
    config,
    "finalized"
  );

  if (existing) {
    if (!existing.owner.equals(PROGRAM_ID)) {
      throw new Error("Config exists but has the wrong owner.");
    }

    const state =
      await program.account.marketplaceConfig.fetch(config);

    verifyConfig(state, expected);

    console.log("CONFIG ALREADY INITIALIZED AND VERIFIED");
    console.log("Config PDA:", config.toBase58());
    return;
  }

  console.log("Building initializeMarketplace instruction...");

  const instruction = await program.methods
    .initializeMarketplace({
      platformTreasuryOwner: TREASURY,
      authorizationSigner: paymentSigner.publicKey,
      pauseAuthority: pauseAuthority.publicKey,
      deploymentDomainHash: [...DOMAIN_HASH],
    })
    .accounts({
      bootstrapAuthority: bootstrap.publicKey,
      config,
      paymentMint: mint,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();

  // Bootstrap is both the config-account payer and instruction signer.
  const latest = await connection.getLatestBlockhashAndContext(
    "finalized"
  );

  const transaction = new Transaction();
  transaction.feePayer = bootstrap.publicKey;
  transaction.recentBlockhash = latest.value.blockhash;
  transaction.add(instruction);

  transaction.partialSign(bootstrap);

  const signature = await connection.sendRawTransaction(
    transaction.serialize(),
    {
      skipPreflight: false,
      preflightCommitment: "finalized",
      maxRetries: 5,
      minContextSlot: latest.context.slot,
    }
  );

  console.log("Initialization signature:", signature);
  console.log("Waiting for finalized confirmation...");

  const confirmation = await connection.confirmTransaction(
    {
      signature,
      blockhash: latest.value.blockhash,
      lastValidBlockHeight: latest.value.lastValidBlockHeight,
    },
    "finalized"
  );

  if (confirmation.value.err) {
    throw new Error(
      `Initialization transaction failed: ${JSON.stringify(confirmation.value.err)}`
    );
  }

  // Read the actual finalized account, not merely the transaction response.
  const account = await connection.getAccountInfo(
    config,
    "finalized"
  );

  if (!account || !account.owner.equals(PROGRAM_ID)) {
    throw new Error("Finalized MarketplaceConfig was not found.");
  }

  const state =
    await program.account.marketplaceConfig.fetch(config);

  verifyConfig(state, expected);

  console.log("\nDEVNET MARKETPLACE CONFIG INITIALIZED");
  console.log("Genesis:", genesis);
  console.log("Program:", PROGRAM_ID.toBase58());
  console.log("Config PDA:", config.toBase58());
  console.log("Mint:", mint.toBase58());
  console.log("Mint decimals:", mintState.decimals);
  console.log("Treasury Owner:", TREASURY.toBase58());
  console.log("Treasury ATA:", treasuryAta.toBase58());
  console.log("Payment Signer:", paymentSigner.publicKey.toBase58());
  console.log("Pause Authority:", pauseAuthority.publicKey.toBase58());
  console.log("Signature:", signature);
  console.log("Config Version:", state.configVersion);
  console.log("Paused:", state.paused);
}

main().catch((error) => {
  console.error("CONFIG INITIALIZATION FAILED:", error);
  process.exitCode = 1;
});
