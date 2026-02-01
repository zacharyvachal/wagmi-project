import { erc20Abi, formatUnits, http, createPublicClient } from "viem";
import { polygon } from "viem/chains";
import { POLYGON_RPC_URL } from "../constants/polygon";
import { useQuery } from "@tanstack/react-query";
import { USDC_E_CONTRACT_ADDRESS, USDC_E_DECIMALS } from "../constants/tokens";
import { QUERY_STALE_TIMES, QUERY_REFETCH_INTERVALS } from "../constants/query";

export default function usePolygonBalances(address: string | undefined | null) {
  const publicClient = createPublicClient({
  chain: polygon,
  transport: http(POLYGON_RPC_URL),
});

  const {
    data: usdcBalance,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: ["usdcBalance", address],
    queryFn: async () => {
      if (!address || !publicClient) return null;

      const balance = await publicClient.readContract({
        address: USDC_E_CONTRACT_ADDRESS,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [address as `0x${string}`],
      });

      return balance;
    },
    enabled: !!address,
    staleTime: QUERY_STALE_TIMES.BALANCE,
    refetchInterval: QUERY_REFETCH_INTERVALS.BALANCE,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
  });

  const formattedUsdcBalance = usdcBalance
    ? parseFloat(formatUnits(usdcBalance, USDC_E_DECIMALS))
    : 0;

  return {
    usdcBalance: formattedUsdcBalance,
    formattedUsdcBalance: formattedUsdcBalance.toFixed(2),
    rawUsdcBalance: usdcBalance,
    isLoading,
    isError: !!error,
    refetch,
  };
}
