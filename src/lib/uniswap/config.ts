/**
 * Uniswap v4 on Unichain Sepolia (chain 1301). Addresses revalidated on-chain by
 * `pnpm uniswap:validate` (bytecode, PoolManager wiring, router struct behaviour).
 * See docs/INTEGRATIONS.md for provenance.
 */
import { createPublicClient, http, zeroAddress, type Address } from "viem";
import { unichainSepolia } from "viem/chains";
import { publicActionsL2 } from "viem/op-stack";

export const CHAIN = unichainSepolia; // id 1301
export const EXPLORER_URL = "https://sepolia.uniscan.xyz";

export const UNISWAP = {
  poolManager: "0x00b036b58a818b1bc34d502d3fe730db729e62ac",
  /** Universal Router 2.1.2: ExactInputSingleParams has the 6th field minHopPriceX36. */
  universalRouter: "0xDf38F24fE153761634Be942F9d859f3DBA857E95",
  v4Quoter: "0x572B9cDBcd8c2b8F3Fe849B9d250F35284455d7f",
  stateView: "0xc199f1072a74d4e905aba1a84d9a45e2546b6222",
  positionManager: "0xf969aee60879c54baaed9f3ed26147db216fd664",
  permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
} as const satisfies Record<string, Address>;

export type Token = { address: Address; symbol: string; decimals: number };

export const ETH: Token = { address: zeroAddress, symbol: "ETH", decimals: 18 };
export const USDC: Token = { address: "0x31d0220469e10c4E71834a79b1f276d740d3768F", symbol: "USDC", decimals: 6 };

export type PoolKey = {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
};

/** Native ETH / USDC, 0.30%, no hooks. currency0 (ETH = 0x0) < currency1 (USDC). */
export const ETH_USDC_POOL: PoolKey = {
  currency0: ETH.address,
  currency1: USDC.address,
  fee: 3000,
  tickSpacing: 60,
  hooks: zeroAddress,
};
export const ETH_USDC_POOL_ID = "0x1927686e9757bb312fc499e480536d466c788dcdc86a1b62c82643157f05b603" as const;

export function rpcUrl(): string {
  return process.env.UNICHAIN_SEPOLIA_RPC_URL?.trim() || CHAIN.rpcUrls.default.http[0];
}

export function createUnichainClient() {
  return createPublicClient({ chain: CHAIN, transport: http(rpcUrl()) }).extend(publicActionsL2());
}
export type UnichainClient = ReturnType<typeof createUnichainClient>;

export const txUrl = (hash: string) => `${EXPLORER_URL}/tx/${hash}`;
export const addressUrl = (address: string) => `${EXPLORER_URL}/address/${address}`;
