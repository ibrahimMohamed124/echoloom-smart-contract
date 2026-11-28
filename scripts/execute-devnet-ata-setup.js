const fs = require("fs");
const path = require("path");
const { createRequire } = require("module");

async function main() {
    const req = createRequire(
        path.join(process.env.SOLANA, "package.json")
    );

    const web3 = req("@solana/web3.js");
    const spl = req("@solana/spl-token");

    const {
        Connection,
        Keypair,
        PublicKey,
        Transaction,
    } = web3;

    const {
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
        AccountLayout,
        getAccount,
        getAssociatedTokenAddressSync,
        createAssociatedTokenAccountIdempotentInstruction,
    } = spl;

    const RPC = "https://api.devnet.solana.com";
    const EXPECTED_GENESIS =
        "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

    const BUYER =
        "AKB2twztQmd5XxiNevxaLy89mUMdi2wNHFSGJvgyErEj";

    const MINT =
        "8APFzFSd3uFnYSojta6j198bTndRoWCfhx6YxXwu7h2V";

    const BUYER_KEYPAIR_PATH =
        path.join(process.env.WORKSPACE, ".devnet/buyer-v2.json");

    const recipients = [
        {
            name: "Creator B",
            owner: "9gcWe7HEzjyJ6hZSuq7Ft7tK8EtVjjEMU6EujTrM38XF",
            expectedAta: "2SH6N4KER92Vrh2ZNZV9n28StzM4r78shgjxMAjyNTTZ",
        },
        {
            name: "Creator A",
            owner: "FTkj7J5gVF7CPyk27CE3pbqXDS9KA5TegWC8Wm96aJVR",
            expectedAta: "DPVWxWwhGUnqWRiDUtcq4CtupxRUngHsmyk1voFjhxxT",
        },
    ];

    const buyer = new PublicKey(BUYER);
    const mint = new PublicKey(MINT);
    const tokenProgram = new PublicKey(TOKEN_PROGRAM_ID);

    if (!fs.existsSync(BUYER_KEYPAIR_PATH)) {
        throw new Error("Buyer v2 keypair file was not found.");
    }

    const secret = JSON.parse(
        fs.readFileSync(BUYER_KEYPAIR_PATH, "utf8")
    );

    const payer = Keypair.fromSecretKey(
        Uint8Array.from(secret)
    );

    if (!payer.publicKey.equals(buyer)) {
        throw new Error("Buyer keypair does not match the expected Buyer v2.");
    }

    const connection = new Connection(RPC, "confirmed");

    console.log("===== NETWORK CHECK =====");

    const genesis = await connection.getGenesisHash();

    if (genesis !== EXPECTED_GENESIS) {
        throw new Error("RPC is not the expected Solana Devnet cluster.");
    }

    console.log("Cluster: Solana Devnet");
    console.log("Buyer:", payer.publicKey.toBase58());

    const mintInfo = await connection.getAccountInfo(mint, "confirmed");

    if (!mintInfo || !mintInfo.owner.equals(tokenProgram)) {
        throw new Error("ECHOTEST mint is missing or not owned by classic SPL Token.");
    }

    const rentPerAta = await connection.getMinimumBalanceForRentExemption(
        AccountLayout.span
    );

    const receiptRent = await connection.getMinimumBalanceForRentExemption(287);

    const startingBalance = await connection.getBalance(
        payer.publicKey,
        "confirmed"
    );

    const transaction = new Transaction();
    transaction.feePayer = payer.publicKey;

    let missingAccounts = 0;

    console.log("\n===== VALIDATING RECIPIENT ACCOUNTS =====");

    for (const recipient of recipients) {
        const owner = new PublicKey(recipient.owner);

        const ata = getAssociatedTokenAddressSync(
            mint,
            owner,
            false,
            TOKEN_PROGRAM_ID,
            ASSOCIATED_TOKEN_PROGRAM_ID
        );

        if (ata.toBase58() !== recipient.expectedAta) {
            throw new Error(`${recipient.name}: derived ATA does not match expected address.`);
        }

        const existing = await connection.getAccountInfo(ata, "confirmed");

        if (existing) {
            const account = await getAccount(
                connection,
                ata,
                "confirmed",
                TOKEN_PROGRAM_ID
            );

            if (
                !account.owner.equals(owner) ||
                !account.mint.equals(mint)
            ) {
                throw new Error(`${recipient.name}: existing ATA has incorrect owner or mint.`);
            }

            console.log(`${recipient.name}: ATA already exists and is valid.`);
        } else {
            missingAccounts++;
            console.log(`${recipient.name}: ATA will be created.`);
        }

        transaction.add(
            createAssociatedTokenAccountIdempotentInstruction(
                payer.publicKey,
                ata,
                owner,
                mint,
                TOKEN_PROGRAM_ID,
                ASSOCIATED_TOKEN_PROGRAM_ID
            )
        );
    }

    const latest = await connection.getLatestBlockhash("confirmed");

    transaction.recentBlockhash = latest.blockhash;

    const feeResult = await connection.getFeeForMessage(
        transaction.compileMessage(),
        "confirmed"
    );

    if (feeResult.value === null) {
        throw new Error("Could not estimate transaction fee.");
    }

    const estimatedRent = rentPerAta * missingAccounts;
    const estimatedFee = feeResult.value;
    const immediateCost = estimatedRent + estimatedFee;

    // Keep enough SOL for the later Purchase Receipt rent and another network fee.
    const futureReserve = receiptRent + 5_000;
    const requiredBalance = immediateCost + futureReserve;

    console.log("\n===== COST REVIEW =====");
    console.log("Starting balance:", startingBalance, "lamports");
    console.log("Missing ATAs:", missingAccounts);
    console.log("Estimated ATA rent:", estimatedRent, "lamports");
    console.log("Estimated network fee:", estimatedFee, "lamports");
    console.log("Estimated immediate cost:", immediateCost, "lamports");
    console.log("Reserved for future receipt + fee:", futureReserve, "lamports");

    if (startingBalance < requiredBalance) {
        throw new Error("Insufficient SOL while preserving the future purchase reserve.");
    }

    transaction.sign(payer);

    console.log("\n===== SIGNED SIMULATION =====");

    const simulation = await connection.simulateTransaction(
        transaction,
        [payer]
    );

    if (simulation.value.err !== null) {
        console.error("Simulation error:", simulation.value.err);
        console.error(simulation.value.logs || []);
        throw new Error("Signed simulation failed. Transaction was NOT submitted.");
    }

    console.log("Simulation: PASS");
    console.log("Compute units:", simulation.value.unitsConsumed);

    console.log("\n===== SUBMITTING ATA SETUP =====");

    const signature = await connection.sendRawTransaction(
        transaction.serialize(),
        {
            skipPreflight: false,
            preflightCommitment: "confirmed",
            maxRetries: 3,
        }
    );

    console.log("Transaction signature:", signature);
    console.log("Explorer: https://explorer.solana.com/tx/" +
        signature + "?cluster=devnet");

    const confirmation = await connection.confirmTransaction(
        {
            signature,
            blockhash: latest.blockhash,
            lastValidBlockHeight: latest.lastValidBlockHeight,
        },
        "confirmed"
    );

    if (confirmation.value.err !== null) {
        throw new Error(
            "Transaction was submitted but confirmation reported an error: " +
            JSON.stringify(confirmation.value.err)
        );
    }

    console.log("\n===== ON-CHAIN VERIFICATION =====");

    for (const recipient of recipients) {
        const owner = new PublicKey(recipient.owner);

        const ata = getAssociatedTokenAddressSync(
            mint,
            owner,
            false,
            TOKEN_PROGRAM_ID,
            ASSOCIATED_TOKEN_PROGRAM_ID
        );

        const account = await getAccount(
            connection,
            ata,
            "confirmed",
            TOKEN_PROGRAM_ID
        );

        if (
            !account.owner.equals(owner) ||
            !account.mint.equals(mint)
        ) {
            throw new Error(`${recipient.name}: post-transaction ATA verification failed.`);
        }

        console.log(`${recipient.name}: VERIFIED`);
        console.log("  ATA:", ata.toBase58());
        console.log("  Mint:", account.mint.toBase58());
    }

    const endingBalance = await connection.getBalance(
        payer.publicKey,
        "confirmed"
    );

    console.log("\n===== RESULT =====");
    console.log("ATA SETUP: CONFIRMED ON DEVNET");
    console.log("Buyer balance after:", endingBalance, "lamports");
    console.log("Balance change:", startingBalance - endingBalance, "lamports");
    console.log("ECHOTEST transferred: 0");
}

main().catch((error) => {
    console.error("\nATA SETUP FAILED:", error.message);
    process.exitCode = 1;
});
