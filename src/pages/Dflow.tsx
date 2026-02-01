import {
    Connection,
    Keypair,
    VersionedTransaction,
} from "@solana/web3.js";
// @ts-ignore - bs58 types not available but package exists
import bs58 from "bs58";
import { useState } from "react";
import { PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { USDC_SOLANA_ADDRESS } from "../constants/tokens";

const API_KEY = import.meta.env.VITE_DFLOW_API_KEY;
const TRADE_API_BASE_URL =
    import.meta.env.VITE_DFLOW_TRADE_API_URL || "https://dev-quote-api.dflow.net";
const SOLANA_RPC_URL =
    import.meta.env.VITE_SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";

const MAX_TRADE_AMOUNT = Number(
    import.meta.env.VITE_DFLOW_MAX_TRADE_AMOUNT ?? "1000000",
); // 1 USDC (6 decimals)
const SLIPPAGE_BPS = Number(import.meta.env.VITE_DFLOW_SLIPPAGE_BPS ?? "50");
const DEFAULT_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SETTLEMENT_MINT = import.meta.env.VITE_DFLOW_SETTLEMENT_MINT || DEFAULT_USDC_MINT;

const OUTCOME_MINT = "HTG9V5gMoFJoN7p42o1npWLX4kQMsyh1t5SrM4kb7swV";

async function fetchOrder(params: {
    userPublicKey: string;
    inputMint: string;
    outputMint: string;
    amount: number;
    slippageBps: number;
}): Promise<{
    transaction?: string;
    inAmount?: string;
    outAmount?: string;
    errorCode?: string;
} | null> {
    const queryParams = new URLSearchParams();
    queryParams.append("inputMint", params.inputMint);
    queryParams.append("outputMint", params.outputMint);
    queryParams.append("amount", params.amount.toString());
    queryParams.append("slippageBps", params.slippageBps.toString());
    queryParams.append("userPublicKey", params.userPublicKey);

    const headers: Record<string, string> = {};
    if (API_KEY) {
        headers["x-api-key"] = API_KEY;
    }

    const response = await fetch(
        `${TRADE_API_BASE_URL}/order?${queryParams.toString()}`,
        { headers },
    );

    if (!response.ok) {
        const errorText = await response.text();
        try {
            const parsed = JSON.parse(errorText) as {
                msg?: string;
                code?: string;
            };
            console.error(
                `Order request failed: ${response.status} ${response.statusText}`,
                parsed.msg ? `| ${parsed.msg}` : "",
            );
            return { errorCode: parsed.code ?? "request_failed" };
        } catch {
            const isZeroOut = errorText
                .toLowerCase()
                .includes("zero out amount");
            console.error(
                `Order request failed: ${response.status} ${response.statusText}`,
                errorText ? `| ${errorText}` : "",
            );
            return {
                errorCode: isZeroOut ? "zero_out_amount" : "request_failed",
            };
        }
    }

    return (await response.json()) as { transaction: string };
}

async function sendTransaction(
    connection: Connection,
    tx: VersionedTransaction,
) {
    const signature = await connection.sendRawTransaction(tx.serialize(), {
        skipPreflight: false,
    });
    // const latestBlockHash = await connection.getLatestBlockhash();
    // const confirmStrategy: BlockheightBasedTransactionConfirmationStrategy = {
    //     blockhash: latestBlockHash.blockhash,
    //     lastValidBlockHeight: latestBlockHash.lastValidBlockHeight,
    //     signature: signature,
    // };
    console.log(`Transaction sent: ${signature}`);
    // const result = await connection.confirmTransaction(confirmStrategy);
    // console.log("Transaction confirmed");
    // console.log(result);
}

async function executeOrderForMarket(
    connection: Connection,
    keypair: Keypair,
): Promise<string | null> {
    const outputMint = OUTCOME_MINT;
    const side = "yes";

    // Demo values: make these configurable and validate in production.
    const maxAmount = MAX_TRADE_AMOUNT;
    const slippageBps = SLIPPAGE_BPS;

    console.log(
        `Requesting order for 1 contract (${side.toUpperCase()} @ best bid)...`,
    );
    console.log(`Outcome mint: ${outputMint}`);
    const estimate = await fetchOrder({
        userPublicKey: keypair.publicKey.toBase58(),
        inputMint: SETTLEMENT_MINT,
        outputMint,
        amount: maxAmount,
        slippageBps,
    });

    const estimateOut = Number(estimate?.outAmount ?? 0);
    const estimateIn = Number(estimate?.inAmount ?? maxAmount);
    if (!estimateOut) {
        return null;
    }

    const scaledAmount = Math.ceil((1_000_000 * estimateIn) / estimateOut);
    if (scaledAmount > maxAmount) {
        console.log("1 contract costs more than 1 USDC. Skipping trade.");
        return null;
    }

    const order = await fetchOrder({
        userPublicKey: keypair.publicKey.toBase58(),
        inputMint: SETTLEMENT_MINT,
        outputMint,
        amount: scaledAmount,
        slippageBps,
    });

    if (!order?.transaction) {
        return null;
    }

    if (Number(order.outAmount) !== 1_000_000) {
        console.log("Order did not return exactly 1 contract. Skipping trade.");
        return null;
    }

    const inAmountUsdc = scaledAmount / 1_000_000;
    console.log(`Estimated cost: ${inAmountUsdc} USDC`);

    console.log("Order received, signing transaction...");
    const transactionBuffer = Buffer.from(order.transaction, "base64");
    const tx = VersionedTransaction.deserialize(transactionBuffer);
    tx.sign([keypair]);

    console.log("Submitting transaction to Solana...");
    await sendTransaction(connection, tx);
    return outputMint;
}

async function sellOutcomeToken(
    outcomeMint: string,
    connection: Connection,
    keypair: Keypair,
) {
    // Demo values: make these configurable and validate in production.
    const amount = 1_000_000; // 1 contract (6 decimals)
    const slippageBps = SLIPPAGE_BPS;

    console.log("Requesting order to sell 1 contract...");
    const order = await fetchOrder({
        userPublicKey: keypair.publicKey.toBase58(),
        inputMint: outcomeMint,
        outputMint: SETTLEMENT_MINT,
        amount,
        slippageBps,
    });

    if (!order?.transaction) {
        return;
    }

    console.log("Order received, signing transaction...");
    const transactionBuffer = Buffer.from(order.transaction, "base64");
    const tx = VersionedTransaction.deserialize(transactionBuffer);
    // Demo only: validate transaction contents before signing in production.
    tx.sign([keypair]);

    console.log("Submitting transaction to Solana...");
    await sendTransaction(connection, tx);
}

// ================================================================================

function createSolanaWallet() {
    const hex = import.meta.env.VITE_SOLANA_PRIVATE_KEY as string;
    const secretKey = Uint8Array.from(
        hex.match(/.{2}/g)!.map((byte) => parseInt(byte, 16)),
    );
    const keypair = Keypair.fromSecretKey(secretKey);
    const connection = new Connection(SOLANA_RPC_URL, "confirmed");
    const walletAddress = keypair.publicKey.toString();
    const privateKey = bs58.encode(keypair.secretKey);

    console.log("walletAddress:", walletAddress);
    console.log("SK:", privateKey);

    return { keypair, connection, walletAddress, privateKey };
}

async function getSolanaBalance(connection: Connection, address: string) {
    const publicKey = new PublicKey(address);
    const balance = await connection.getBalance(publicKey);
    return balance / LAMPORTS_PER_SOL;
}

async function getSolanaUsdcBalance(
    connection: Connection,
    walletAddress: string,
) {
    const walletPubkey = new PublicKey(walletAddress);
    const usdcMint = new PublicKey(USDC_SOLANA_ADDRESS);

    // Get all token accounts for this wallet
    const tokenAccounts = await connection.getParsedTokenAccountsByOwner(
        walletPubkey,
        {
            mint: usdcMint,
        },
    );

    if (tokenAccounts.value.length === 0) {
        return 0;
    }

    // Get the balance from the first (and typically only) token account
    const balance =
        tokenAccounts.value[0].account.data.parsed.info.tokenAmount.uiAmount;
    return balance;
}

// ============ Solana Wallet Component ============

function SolanaWallet() {
    const [walletAddress, setWalletAddress] = useState<string | null>(null);
    const [privateKey, setPrivateKey] = useState<string | null>(null);
    const [connection, setConnection] = useState<Connection | null>(null);
    const [status, setStatus] = useState<string>("disconnected");
    const [balance, setBalance] = useState<number | null>(null);
    const [usdcBalance, setUsdcBalance] = useState<number | null>(null);
    const [keypair, setKeypair] = useState<Keypair | null>(null);

    const handleCreateWallet = () => {
        const { keypair, connection, walletAddress, privateKey } =
            createSolanaWallet();
        setKeypair(keypair);
        setWalletAddress(walletAddress);
        setPrivateKey(privateKey);
        setConnection(connection);
        setStatus("connected");
    };

    const handleDisconnect = () => {
        setWalletAddress(null);
        setPrivateKey(null);
        setConnection(null);
        setBalance(null);
        setUsdcBalance(null);
        setStatus("disconnected");
    };

    const handleGetBalance = async () => {
        if (!connection || !walletAddress) return;
        const bal = await getSolanaBalance(connection, walletAddress);
        setBalance(bal);
    };

    const handleGetUsdcBalance = async () => {
        if (!connection || !walletAddress) return;
        try {
            const bal = await getSolanaUsdcBalance(connection, walletAddress);
            setUsdcBalance(bal);
        } catch (error) {
            console.error("Failed to get USDC balance:", error);
            setUsdcBalance(0);
        }
    };

    const handleBuy = async () => {
        if (!connection || !walletAddress) return;
        try {
            const outcomeMint = await executeOrderForMarket(
                connection,
                keypair!,
            );
            if (!outcomeMint) {
                console.log("No token output");
                return;
            }
        } catch (error) {
            console.error("Failed to execute order:", error);
        }
    };

    const handleSell = async () => {
        if (!connection || !walletAddress) return;
        try {
            await sellOutcomeToken(OUTCOME_MINT, connection, keypair!);
        } catch (error) {
            console.error("Failed to execute order:", error);
        }
    };

    return (
        <div>
            <h2>Solana Wallet</h2>
            <div>
                status: {status}
                <br />
                address: {walletAddress ?? "none"}
                <br />
                privateKey: {privateKey ?? "none"}
                <br />
                network: {connection ? "mainnet-beta" : "none"}
                <br />
                balance: {balance !== null ? balance : "none"} SOL
                <br />
                USDC balance:{" "}
                {usdcBalance !== null ? usdcBalance.toFixed(2) : "none"}
            </div>

            {walletAddress ? (
                <>
                    <button type="button" onClick={handleDisconnect}>
                        Disconnect
                    </button>
                    <button type="button" onClick={handleGetBalance}>
                        Get SOL Balance
                    </button>
                    <button type="button" onClick={handleGetUsdcBalance}>
                        Get USDC Balance
                    </button>
                    <button type="button" onClick={handleBuy}>
                        Buy
                    </button>
                    <button type="button" onClick={handleSell}>
                        Sell
                    </button>
                </>
            ) : (
                <button type="button" onClick={handleCreateWallet}>
                    Connect
                </button>
            )}
        </div>
    );
}

export default function Dflow() {
    return (
        <div>
            <div>
                <a href="/">Wallets</a>
            </div>
            <div>
                <SolanaWallet />
            </div>
        </div>
    );
}
