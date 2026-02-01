import { createContext, useContext, ReactNode, useState, useCallback, useMemo } from "react";
import { createWalletClient, http, Hex, WalletClient } from "viem";
import { privateKeyToAccount, PrivateKeyAccount } from "viem/accounts";
import { polygon } from "viem/chains";
import { RelayClient, RelayerTxType } from "@polymarket/builder-relayer-client";
import { deriveSafe } from "@polymarket/builder-relayer-client/dist/builder/derive";
import { getContractConfig } from "@polymarket/builder-relayer-client/dist/config";
import { BuilderConfig } from "@polymarket/builder-signing-sdk";

// Create wallet
const account = privateKeyToAccount(import.meta.env.VITE_ETH_PRIVATE_KEY as Hex);
const wallet = createWalletClient({
    account,
    chain: polygon,
    transport: http(import.meta.env.VITE_RPC_URL)
});

// Configure local signing
const builderConfig = new BuilderConfig({
    localBuilderCreds: {
        key: import.meta.env.VITE_POLY_BUILDER_API_KEY,
        secret: import.meta.env.VITE_POLY_BUILDER_SECRET,
        passphrase: import.meta.env.VITE_POLY_BUILDER_PASSPHRASE
    }
});

const RELAYER_URL = "https://relayer-v2.polymarket.com";
const CHAIN_ID = 137;

const relayClient = new RelayClient(
    RELAYER_URL,
    CHAIN_ID,
    wallet,
    builderConfig,
    RelayerTxType.SAFE
);

interface ClobContextType {
    relayClient: RelayClient;
    account: PrivateKeyAccount;
    wallet: WalletClient;
    builderConfig: BuilderConfig;
    relayerUrl: string;
    chainId: number;
    safeAddress: string | null;
    isDeployed: boolean;
    isDeploying: boolean;
    deploy: () => Promise<string | null>;
}

const ClobContext = createContext<ClobContextType | null>(null);

export function ClobProvider({ children }: { children: ReactNode }) {
    const [isDeployed, setIsDeployed] = useState(false);
    const [isDeploying, setIsDeploying] = useState(false);

    // Derive Safe address from EOA
    const safeAddress = useMemo(() => {
        try {
            const config = getContractConfig(CHAIN_ID);
            return deriveSafe(account.address, config.SafeContracts.SafeFactory);
        } catch (error) {
            console.error("Error deriving Safe address:", error);
            return null;
        }
    }, []);

    const deploy = useCallback(async () => {
        if (isDeployed || isDeploying) return safeAddress;

        setIsDeploying(true);
        try {
            const response = await relayClient.deploy();
            const result = await response.wait();
            const address = result?.proxyAddress ?? null;

            if (address) {
                console.log("Safe Address:", address);
                setIsDeployed(true);
                setIsDeploying(false);
            }

            return address;
        } catch (error: any) {
            // If already deployed, mark as deployed
            if (error?.message?.includes("already deployed")) {
                console.log("Safe already deployed at:", safeAddress);
                setIsDeployed(true);
                setIsDeploying(false);
                return safeAddress;
            }
            console.error("Failed to deploy Safe:", error);
            throw error;
        } finally {
            setIsDeploying(false);
        }
    }, [isDeployed, isDeploying, safeAddress, relayClient]);

    return (
        <ClobContext.Provider value={{
            relayClient,
            account,
            wallet,
            builderConfig,
            relayerUrl: RELAYER_URL,
            chainId: CHAIN_ID,
            safeAddress,
            isDeployed,
            isDeploying,
            deploy
        }}>
            {children}
        </ClobContext.Provider>
    );
}

export function useClob() {
    const context = useContext(ClobContext);
    if (!context) {
        throw new Error("useClob must be used within a ClobProvider");
    }
    return context;
}
