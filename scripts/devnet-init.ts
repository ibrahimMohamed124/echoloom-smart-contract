import * as anchor from "@anchor-lang/core";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotent,
  createMint,
  getAccount,
  getMint,
} from "@solana/spl-token";
import {
  Keypair,
  PublicKey,
  SystemProgram,
} from "@solana/web3.js";
import { createHash } from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const DEVNET_DIR = path.join(ROOT, ".devnet");

const RPC = "https://api.devnet.solana.com";

const EXPECTED_PROGRAM_ID =
  "DDNC5iENR2hGuqYUWdng2Yru94YugtJLf37QEqutVH4J";

const EXPECTED_BOOTSTRAP =
  "D129heFx1RTeKnFHTJDr1ZWDoeqvgDZmsUUQ5p3LUzx3";

const TREASURY_OWNER = new PublicKey(
  "2Y6iE7Fev4GzfmEtFXBrgy47T82ATxxib9ViRPiuzMC2"
);

const DECIMALS = 6;
const DOMAIN_HASH = createHash("sha256")
  .update("echoloom-devnet-payment-domain-v1")
  .digest();

function loadKeypair(name: string): Keypair {
  const file = path.join(DEVNET_DIR, `${name}.json`);

  if (!existsSync(file)) {
    throw new Error(`Missing keypair: .devnet/${name}.json`);
  }

  const secret = JSON.parse(
    readFileSync(file, "utf8")
  ) as number[];

  return Keypair.fromSecretKey(Uint8Array.from(secret));
}

async function main() {
  const deployer = loadKeypair("deployer");
  const bootstrap = loadKeypair("bootstrap-authority");
  const mintAuthority = loadKeypair("mint-authority");
  const mintKeypair = loadKeypair("echotest-mint");
  const paymentSigner = loadKeypair("payment-signer");
  const pauseAuthority = loadKeypair("pause-authority");

  if (bootstrap.publicKey.toBase58() !== EXPECTED_BOOTSTRAP) {
    throw new Error("Bootstrap Authority does not match the deployed program.");
  }

  const provider = anchor.AnchorProvider.env();
  const connection = provider.connection;

  if (connection.rpcEndpoint !== RPC) {
    throw new Error(`Unexpected RPC endpoint: ${connection.rpcEndpoint}`);
  }

  if (!provider.wallet.publicKey.equals(deployer.publicKey)) {
    throw new Error("Anchor provider wallet is not the Devnet deployer.");
  }

  const genesis = await connection.getGenesisHash();

  const idl = JSON.parse(
    readFileSync(
      path.join(ROOT, "target/idl/echoloom_marketplace.json"),
      "utf8"
    )
  );

  if (idl.address !== EXPECTED_PROGRAM_ID) {
    throw new Error("IDL Program ID does not match expected Devnet Program ID.");
  }

  const programId = new PublicKey(EXPECTED_PROGRAM_ID);
  const programAccount = await connection.getAccountInfo(
    programId,
    "confirmed"
  );

  if (!programAccount?.executable) {
    throw new Error("Devnet program is not deployed or not executable.");
  }

  const program = new anchor.Program(idl, provider) as any;

  if (!program.programId.equals(programId)) {
    throw new Error("Anchor client Program ID mismatch.");
  }

  const mintAddress = mintKeypair.publicKey;

  // Create the Classic SPL mint only if it does not already exist.
  const existingMintAccount = await connection.getAccountInfo(
    mintAddress,
    "confirmed"
  );

  if (!existingMintAccount) {
    console.log("Creating ECHOTEST Classic SPL Mint...");

    await createMint(
      connection,
      deployer,
      mintAuthority.publicKey,
      null,
      DECIMALS,
      mintKeypair
    );
  }

  const mint = await getMint(
    connection,
    mintAddress,
    "confirmed",
    TOKEN_PROGRAM_ID
  );

  if (
    mint.decimals !== DECIMALS ||
    !mint.mintAuthority?.equals(mintAuthority.publicKey) ||
    mint.freezeAuthority !== null
  ) {
    throw new Error(
      "Existing ECHOTEST Mint conflicts with expected decimals or authorities."
    );
  }

  // Create the canonical Treasury ATA. The Treasury owner does not need to sign.
  console.log("Creating/verifying Treasury ATA...");

  const treasuryAta = await createAssociatedTokenAccountIdempotent(
    connection,
    deployer,
    mintAddress,
    TREASURY_OWNER,
    {},
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const treasuryTokenAccount = await getAccount(
    connection,
    treasuryAta,
    "confirmed",
    TOKEN_PROGRAM_ID
  );

  if (
    !treasuryTokenAccount.mint.equals(mintAddress) ||
    !treasuryTokenAccount.owner.equals(TREASURY_OWNER)
  ) {
    throw new Error("Treasury ATA validation failed.");
  }

  // Derive the singleton MarketplaceConfig PDA.
  const [config] = PublicKey.findProgramAddressSync(
    [Buffer.from("marketplace_config")],
    programId
  );

  const currentConfig = await connection.getAccountInfo(
    config,
    "confirmed"
  );

  let initializeSignature: string | undefined;

  if (!currentConfig) {
    console.log("Initializing MarketplaceConfig...");

    initializeSignature = await program.methods
      .initializeMarketplace({
        platformTreasuryOwner: TREASURY_OWNER,
        authorizationSigner: paymentSigner.publicKey,
        pauseAuthority: pauseAuthority.publicKey,
        deploymentDomainHash: [...DOMAIN_HASH],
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
  } else if (!currentConfig.owner.equals(programId)) {
    throw new Error("Config PDA exists but is not owned by Echoloom program.");
  }

  // Verify the final on-chain configuration. Never overwrite conflicts.
  const configAccount = await connection.getAccountInfo(
    config,
    "confirmed"
  );

  if (!configAccount || !configAccount.owner.equals(programId)) {
    throw new Error("MarketplaceConfig verification failed.");
  }

  const state = await program.account.marketplaceConfig.fetch(config);

  const valid =
    state.configAuthority.equals(bootstrap.publicKey) &&
    state.paymentMint.equals(mintAddress) &&
    state.tokenProgram.equals(TOKEN_PROGRAM_ID) &&
    state.platformTreasuryOwner.equals(TREASURY_OWNER) &&
    state.authorizationSigner.equals(paymentSigner.publicKey) &&
    state.pauseAuthority.equals(pauseAuthority.publicKey) &&
    Buffer.from(state.deploymentDomainHash).equals(DOMAIN_HASH);

  if (!valid) {
    throw new Error(
      "Existing MarketplaceConfig conflicts with requested Devnet configuration."
    );
  }

  const values: Record<string, string> = {
    PAYMENTS_ENABLED: "true",
    PAYMENTS_CLUSTER: "devnet",
    PAYMENTS_RPC_URL: RPC,
    PAYMENTS_EXPECTED_GENESIS_HASH: genesis,
    PAYMENTS_PROGRAM_ID: programId.toBase58(),
    PAYMENTS_MINT: mintAddress.toBase58(),
    PAYMENTS_MINT_DECIMALS: String(DECIMALS),
    PAYMENTS_TOKEN_PROGRAM: TOKEN_PROGRAM_ID.toBase58(),
    PAYMENTS_TREASURY_WALLET: TREASURY_OWNER.toBase58(),
    PAYMENTS_DEPLOYMENT_DOMAIN_HASH: DOMAIN_HASH.toString("hex"),
    PAYMENTS_SIGNER_KEY_VERSION: "1",
    PAYMENTS_SIGNER_KEY_PATH: path.join(
      DEVNET_DIR,
      "payment-signer.json"
    ),
  };

  const envFile = path.join(DEVNET_DIR, "devnet.env");

  if (existsSync(envFile)) {
    const existing = readFileSync(envFile, "utf8");
    const expected = `${Object.entries(values)
      .map(([key, value]) => `${key}=${value}`)
      .join("\n")}\n`;

    if (existing !== expected) {
      throw new Error(
        "Existing devnet.env differs from verified configuration; refusing to overwrite."
      );
    }
  } else {
    writeFileSync(
      envFile,
      `${Object.entries(values)
        .map(([key, value]) => `${key}=${value}`)
        .join("\n")}\n`,
      { mode: 0o600 }
    );
  }

  console.log("\nDEVNET MARKETPLACE INITIALIZATION VERIFIED");
  console.log("Cluster: Devnet");
  console.log("Genesis:", genesis);
  console.log("Program ID:", programId.toBase58());
  console.log("Config PDA:", config.toBase58());
  console.log("Mint:", mintAddress.toBase58());
  console.log("Mint decimals:", mint.decimals);
  console.log("Token Program:", TOKEN_PROGRAM_ID.toBase58());
  console.log("Mint Authority:", mintAuthority.publicKey.toBase58());
  console.log("Freeze Authority: None");
  console.log("Treasury Owner:", TREASURY_OWNER.toBase58());
  console.log("Treasury ATA:", treasuryAta.toBase58());
  console.log("Payment Signer:", paymentSigner.publicKey.toBase58());
  console.log("Pause Authority:", pauseAuthority.publicKey.toBase58());

  if (initializeSignature) {
    console.log("Initialize Signature:", initializeSignature);
  } else {
    console.log("Config was already initialized and verified.");
  }

  console.log("Config Version:", state.configVersion);
  console.log("Config Paused:", state.paused);
  console.log("Environment metadata:", envFile);
}

main().catch((error) => {
  console.error("DEVNET INITIALIZATION FAILED:", error);
  process.exitCode = 1;
});
