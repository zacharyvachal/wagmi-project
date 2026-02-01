import { useState } from "react";
import { createWalletClient, createPublicClient, http, Hex, formatEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygon } from 'viem/chains';
import { getClient, getQuote, createClient, MAINNET_RELAY_API, AdaptedWallet } from "@relayprotocol/relay-sdk";
import { adaptSolanaWallet } from '@relayprotocol/relay-svm-wallet-adapter';
import { Connection, Keypair, clusterApiUrl, VersionedTransaction, SendOptions, LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { useClob } from "../providers/ClobProvider";
import usePolygonBalances from "../hooks/usePolygonBalances";
import { USDC_SOLANA_ADDRESS, USDC_E_CONTRACT_ADDRESS } from "../constants/tokens";
import { POLYGON_RPC_URL } from "../constants/polygon";
import { SOLANA_RPC_URL } from "../constants/solana";
import useUsdcTransfer from "../hooks/useUsdcTransfer";

createClient({
    baseApiUrl: MAINNET_RELAY_API,
    chains: [{
        id: 137,
        name: 'Polygon',
        displayName: 'Polygon',
        httpRpcUrl: POLYGON_RPC_URL,
        viemChain: polygon,
    }, {
        id: 792703809,
        name: 'Solana',
        displayName: 'Solana',
        httpRpcUrl: SOLANA_RPC_URL,
        viemChain: {
            id: 792703809,
            name: 'Solana',
            nativeCurrency: {
                decimals: 9,
                name: 'Solana',
                symbol: 'SOL',
            },
            rpcUrls: {
                default: SOLANA_RPC_URL,
            },
            blockExplorers: {
                default: { name: 'SolScan', url: 'https://solscan.io/' },
            },
            testnet: false,
        },
    }]
});

// ============ Solana Wallet Functions ============

function createSolanaWallet() {
    const hex = import.meta.env.VITE_SOLANA_PRIVATE_KEY as string;
    const secretKey = Uint8Array.from(hex.match(/.{2}/g)!.map(byte => parseInt(byte, 16)));
    const keypair = Keypair.fromSecretKey(secretKey);
    const connection = new Connection(SOLANA_RPC_URL, 'confirmed');
    const walletAddress = keypair.publicKey.toString();
    const privateKey = bs58.encode(keypair.secretKey);

    console.log("walletAddress:", walletAddress);
    console.log("SK:", privateKey);

    return { keypair, connection, walletAddress, privateKey };
}

function createAdaptedWallet(walletAddress: string, connection: Connection, keypair: Keypair) {
    const sendTransaction = async (
        transaction: VersionedTransaction,
        options?: SendOptions
    ) => {
        // Sign the transaction with the keypair before sending
        transaction.sign([keypair]);
        const signature = await connection.sendTransaction(transaction, options);
        return { signature };
    };

    return adaptSolanaWallet(
        walletAddress,
        792703809,
        connection,
        sendTransaction
    );
}

async function getSolanaBalance(connection: Connection, address: string) {
    const publicKey = new PublicKey(address);
    const balance = await connection.getBalance(publicKey);
    return balance / LAMPORTS_PER_SOL;
}

async function getSolanaUsdcBalance(connection: Connection, walletAddress: string) {
    const walletPubkey = new PublicKey(walletAddress);
    const usdcMint = new PublicKey(USDC_SOLANA_ADDRESS);

    // Get all token accounts for this wallet
    const tokenAccounts = await connection.getParsedTokenAccountsByOwner(walletPubkey, {
        mint: usdcMint,
    });

    if (tokenAccounts.value.length === 0) {
        return 0;
    }

    // Get the balance from the first (and typically only) token account
    const balance = tokenAccounts.value[0].account.data.parsed.info.tokenAmount.uiAmount;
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
    const [adaptedSolanaWallet, setAdaptedSolanaWallet] = useState<AdaptedWallet | null>(null);
    const [showBridgeForm, setShowBridgeForm] = useState(false);
    const [bridgeAmount, setBridgeAmount] = useState("");
    const [quoteResult, setQuoteResult] = useState<any>(null);



    const handleCreateWallet = () => {
        const { keypair, connection, walletAddress, privateKey } = createSolanaWallet();
        const adaptedWallet = createAdaptedWallet(walletAddress, connection, keypair);
        setAdaptedSolanaWallet(adaptedWallet);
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

    const handleGetQuote = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!walletAddress || !bridgeAmount) return;

        setStatus("Fetching quote...");
        try {
            const amountInWei = BigInt(Math.floor(parseFloat(bridgeAmount) * 1e6)).toString();

            // Convert hex private key to base58 public key for Solana recipient
            const ethPublicKey = import.meta.env.VITE_ETH_PUBLIC_KEY

            const quote = await getClient()?.actions.getQuote({
                chainId: 792703809,
                currency: USDC_SOLANA_ADDRESS,
                toChainId: 137,
                toCurrency: USDC_E_CONTRACT_ADDRESS,
                tradeType: "EXACT_INPUT",
                amount: amountInWei,
                wallet: adaptedSolanaWallet!,
                user: walletAddress,
                recipient: ethPublicKey,
            });

            setQuoteResult(quote);
            setStatus("Quote received");
            console.log("Quote:", quote);
        } catch (error) {
            console.error("Failed to get quote:", error);
            setStatus("Quote failed");
        }
    };

    const handleExecute = async () => {
        if (!walletAddress || !quoteResult) return;

        try {

            setStatus("Bridging to Polygon...");

            // Step 2: Execute the bridge from EOA
            getClient()?.actions.execute({
                quote: quoteResult,
                wallet: adaptedSolanaWallet!,
                onProgress: ({ steps, fees, breakdown, currentStep, currentStepItem, txHashes, details }) => {
                    console.log("Current step:", currentStep?.id);
                    console.log("Current step item:", currentStepItem);
                    console.log("Tx hashes:", txHashes);
                    console.log("Fees:", fees);
                    console.log("Breakdown:", breakdown);
                    console.log("Steps:", steps);
                    console.log("=============================================")
                },
            });



            setStatus("Bridge complete!");
        } catch (error) {
            console.error("Failed to execute:", error);
            setStatus("Execution failed");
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
                USDC balance: {usdcBalance !== null ? usdcBalance.toFixed(2) : "none"}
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
                    <button type="button" onClick={() => setShowBridgeForm(!showBridgeForm)}>
                        {showBridgeForm ? "Hide Bridge" : "Bridge"}
                    </button>

                    {showBridgeForm && (
                        <form onSubmit={handleGetQuote}>
                            <h3>{"Bridge USDC (Solana => Polygon)"}</h3>
                            <div>
                                <label>
                                    Amount (USDC):
                                    <input
                                        type="text"
                                        value={bridgeAmount}
                                        onChange={(e) => setBridgeAmount(e.target.value)}
                                        placeholder="0.01"
                                    />
                                </label>
                            </div>
                            <button type="submit">Get Quote</button>

                            {quoteResult && (
                                <div>
                                    <h4>Quote Result:</h4>
                                    <pre style={{ maxHeight: '150px', overflowY: 'scroll', scrollbarWidth: 'none', background: '#1e1e1e', color: '#d4d4d4', padding: '8px', borderRadius: '4px', fontSize: '12px' }}>{JSON.stringify(quoteResult, null, 2)}</pre>
                                    <button type="button" onClick={handleExecute}>
                                        {"Execute Bridge (Safe => EOA => Solana)"}
                                    </button>
                                </div>
                            )}
                        </form>
                    )}
                </>
            ) : (
                <button type="button" onClick={handleCreateWallet}>
                    Connect
                </button>
            )}
        </div>
    );
}

// ============ EVM Wallet Functions ============

function createEvmWallet() {
    const privateKey = import.meta.env.VITE_ETH_PRIVATE_KEY as Hex;
    const account = privateKeyToAccount(privateKey);
    const wallet = createWalletClient({
        account,
        chain: polygon,
        transport: http(import.meta.env.VITE_RPC_URL)
    });
    const publicClient = createPublicClient({
        chain: polygon,
        transport: http(import.meta.env.VITE_RPC_URL)
    });

    return { account, wallet, publicClient, privateKey };
}

async function getEvmBalance(address: Hex) {
    const publicClient = createPublicClient({
        chain: polygon,
        transport: http(import.meta.env.VITE_RPC_URL)
    });
    const balance = await publicClient.getBalance({ address });
    return formatEther(balance);
}

// ============ EVM Wallet Component ============

function EvmWallet() {
    const [walletAddress, setWalletAddress] = useState<string | null>(null);
    const [privateKey, setPrivateKey] = useState<string | null>(null);
    const [status, setStatus] = useState<string>("disconnected");
    const [evmWallet, setEvmWallet] = useState<ReturnType<typeof createEvmWallet> | null>(null);
    const {
        relayClient,
        account,
        wallet,
        builderConfig,
        relayerUrl,
        chainId,
        safeAddress,
        isDeployed,
        isDeploying,
        deploy
    } = useClob()
    const { formattedUsdcBalance: safeUsdcBalance, refetch: refetchSafeBalance } = usePolygonBalances(safeAddress);
    const { formattedUsdcBalance: eoaUsdcBalance, rawUsdcBalance: eoaRawUsdcBalance, refetch: refetchEoaBalance } = usePolygonBalances(walletAddress);
    const { transferUsdc, isTransferring } = useUsdcTransfer();

    // Bridge form state
    const [showBridgeForm, setShowBridgeForm] = useState(false);
    const [bridgeAmount, setBridgeAmount] = useState("");
    const [quoteResult, setQuoteResult] = useState<any>(null);

    const handleReturnToSafe = async () => {
        if (!evmWallet || !safeAddress || !eoaRawUsdcBalance) return;

        setStatus("Returning USDC.e to Safe...");
        try {
            const hash = await evmWallet.wallet.writeContract({
                address: USDC_E_CONTRACT_ADDRESS,
                abi: [{
                    name: 'transfer',
                    type: 'function',
                    inputs: [
                        { name: 'to', type: 'address' },
                        { name: 'amount', type: 'uint256' }
                    ],
                    outputs: [{ name: '', type: 'bool' }]
                }],
                functionName: 'transfer',
                args: [safeAddress as Hex, eoaRawUsdcBalance],
            });
            console.log("Transfer hash:", hash);
            // Wait a bit for the transaction to be mined, then refetch balances
            await evmWallet.publicClient.waitForTransactionReceipt({ hash });
            refetchEoaBalance();
            refetchSafeBalance();
            setStatus("Returned to Safe!");
        } catch (error) {
            console.error("Failed to return USDC.e:", error);
            setStatus("Return failed");
        }
    };

    const handleDeploy = async () => {
        if (isDeployed || isDeploying) return;
        try {
            setStatus("Deploying...");
            try {
                deploy();
                setStatus("Deployed");
            } catch (error) {
                setStatus("Failed to deploy Safe");
                return;
            }

        } catch (error) {
            console.error("Failed to deploy Safe:", error);
            setStatus("Deployment failed");
        }
    };

    const handleConnect = () => {
        const walletData = createEvmWallet();
        setEvmWallet(walletData);
        setWalletAddress(walletData.account.address);
        setPrivateKey(walletData.privateKey);
        setStatus("connected");
    };

    const handleDisconnect = () => {
        setWalletAddress(null);
        setPrivateKey(null);
        setEvmWallet(null);
        setStatus("disconnected");
    };

    const [balance, setBalance] = useState<string | null>(null);

    const handleGetBalance = async () => {
        if (!walletAddress) return;
        const bal = await getEvmBalance(walletAddress as Hex);
        setBalance(bal);
    };

    const handleGetQuote = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!evmWallet || !walletAddress || !bridgeAmount) return;

        setStatus("Fetching quote...");
        try {
            const amountInWei = BigInt(Math.floor(parseFloat(bridgeAmount) * 1e6)).toString();

            // Convert hex private key to base58 public key for Solana recipient
            const solanaHex = import.meta.env.VITE_SOLANA_PRIVATE_KEY as string;
            const solanaSecretKey = Uint8Array.from(solanaHex.match(/.{2}/g)!.map(byte => parseInt(byte, 16)));
            const solanaKeypair = Keypair.fromSecretKey(solanaSecretKey);
            const solanaRecipient = solanaKeypair.publicKey.toString();

            const quote = await getClient()?.actions.getQuote({
                chainId: 137,
                currency: USDC_E_CONTRACT_ADDRESS,
                toChainId: 792703809,
                toCurrency: USDC_SOLANA_ADDRESS,
                tradeType: "EXACT_INPUT",
                amount: amountInWei,
                wallet: evmWallet.wallet,
                user: walletAddress,
                recipient: solanaRecipient,
            });

            setQuoteResult(quote);
            setStatus("Quote received");
            console.log("Quote:", quote);
        } catch (error) {
            console.error("Failed to get quote:", error);
            setStatus("Quote failed");
        }
    };


    const handleExecute = async () => {
        if (!evmWallet || !walletAddress || !quoteResult || !safeAddress) return;

        setStatus("Transferring from Safe to EOA...");
        try {
            // Step 1: Transfer USDCe from Safe to EOA (gasless via RelayClient)
            const amountInWei = BigInt(Math.floor(parseFloat(bridgeAmount) * 1e6)); // USDC has 6 decimals
            await transferUsdc(relayClient, {
                recipient: walletAddress as Hex,
                amount: amountInWei,
            });

            setStatus("Bridging to Solana...");

            // Step 2: Execute the bridge from EOA
            getClient()?.actions.execute({
                quote: quoteResult,
                wallet: evmWallet.wallet,
                onProgress: ({ steps, fees, breakdown, currentStep, currentStepItem, txHashes, details }) => {
                    console.log("Current step:", currentStep?.id);
                    console.log("Current step item:", currentStepItem);
                    console.log("Tx hashes:", txHashes);
                    console.log("Fees:", fees);
                    console.log("Breakdown:", breakdown);
                    console.log("Steps:", steps);
                    console.log("=============================================")
                },
            });



            setStatus("Bridge complete!");
        } catch (error) {
            console.error("Failed to execute:", error);
            setStatus("Execution failed");
        }
    };

    return (
        <div>
            <h2>EVM Wallet</h2>
            <div>
                status: {status}
                <br />
                address: {walletAddress ?? "none"}
                <br />
                privateKey: {privateKey ?? "none"}
                <br />
                chain: {walletAddress ? "polygon" : "none"}
                <br />
                balance: {balance ?? "none"} MATIC
                <br />
                USDC.e balance (EOA): {eoaUsdcBalance ?? "none"}
                <br />
                safeAddress: {safeAddress ?? "none"}
                <br />
                isDeployed: {isDeployed ? "true" : "false"}
                <br />
                USDC.e balance (Safe): {safeUsdcBalance ?? "none"}
            </div>

            {walletAddress ? (
                <>
                    <button type="button" onClick={handleDisconnect}>
                        Disconnect
                    </button>
                    <button type="button" onClick={handleGetBalance}>
                        Get Balance
                    </button>
                    <button type="button" onClick={handleDeploy}>
                        Deploy
                    </button>
                    <button type="button" onClick={() => setShowBridgeForm(!showBridgeForm)}>
                        {showBridgeForm ? "Hide Bridge" : "Bridge"}
                    </button>
                    <button type="button" onClick={handleReturnToSafe} disabled={!eoaRawUsdcBalance || eoaRawUsdcBalance === 0n}>
                        Return USDC.e to Safe
                    </button>

                    {showBridgeForm && (
                        <form onSubmit={handleGetQuote}>
                            <h3>{"Bridge USDC (Polygon => Solana)"}</h3>
                            <div>
                                <label>
                                    Amount (USDC.e):
                                    <input
                                        type="text"
                                        value={bridgeAmount}
                                        onChange={(e) => setBridgeAmount(e.target.value)}
                                        placeholder="0.01"
                                    />
                                </label>
                            </div>
                            <button type="submit">Get Quote</button>

                            {quoteResult && (
                                <div>
                                    <h4>Quote Result:</h4>
                                    <pre style={{ maxHeight: '150px', overflowY: 'scroll', scrollbarWidth: 'none', background: '#1e1e1e', color: '#d4d4d4', padding: '8px', borderRadius: '4px', fontSize: '12px' }}>{JSON.stringify(quoteResult, null, 2)}</pre>
                                    <button type="button" onClick={handleExecute}>
                                        {"Execute Bridge (Safe => EOA => Solana)"}
                                    </button>
                                </div>
                            )}
                        </form>
                    )}
                </>
            ) : (
                <button type="button" onClick={handleConnect}>
                    Connect
                </button>
            )}
        </div>
    );
}

// ============ Home Page ============

export default function Home() {
    return (
        <div>
            <a href='/dflow'>Dflow</a>
            <h1>Home</h1>
            <EvmWallet />
            <hr />
            <SolanaWallet />
        </div>
    );
}
