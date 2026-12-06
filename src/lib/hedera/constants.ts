/**
 * Hedera testnet constants for x402 settlement.
 *
 * Values verified 2026-12-06 against @x402/hedera@2.33.0 exports
 * (HEDERA_TESTNET_CAIP2, HEDERA_TESTNET_USDC, HEDERA_USDC_DECIMALS,
 * HEDERA_TESTNET_MIRROR_NODE_URL) and the live facilitator's GET /supported.
 */
export const HEDERA_NETWORK = "hedera:testnet" as const;

/** Circle-issued USDC on Hedera testnet (HTS fungible token, 6 decimals). */
export const HEDERA_USDC_TOKEN_ID = "0.0.429274";
export const HEDERA_USDC_DECIMALS = 6;

export const HEDERA_MIRROR_NODE_URL = "https://testnet.mirrornode.hedera.com";
export const HASHSCAN_BASE_URL = "https://hashscan.io/testnet";

export const DEFAULT_X402_FACILITATOR_URL = "https://x402.org/facilitator";

export function facilitatorUrl(): string {
  return process.env.X402_FACILITATOR_URL?.trim() || DEFAULT_X402_FACILITATOR_URL;
}

/** Convert a human USDC amount (e.g. "0.01") to atomic units ("10000"). */
export function usdcToAtomic(amount: string): string {
  const match = /^(\d+)(?:\.(\d{0,6}))?$/.exec(amount.trim());
  if (!match) throw new Error(`Invalid USDC amount: ${amount}`);
  const whole = BigInt(match[1]);
  const frac = BigInt((match[2] ?? "").padEnd(HEDERA_USDC_DECIMALS, "0"));
  return (whole * 10n ** BigInt(HEDERA_USDC_DECIMALS) + frac).toString();
}

export function atomicToUsdc(atomic: string | bigint): string {
  const value = BigInt(atomic);
  const base = 10n ** BigInt(HEDERA_USDC_DECIMALS);
  const frac = (value % base).toString().padStart(HEDERA_USDC_DECIMALS, "0").replace(/0+$/, "");
  return frac ? `${value / base}.${frac}` : `${value / base}`;
}
