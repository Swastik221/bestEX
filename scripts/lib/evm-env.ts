import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { requireEnv } from "./env-file";

export function evmKey(envVar: string): Hex {
  const key = requireEnv(envVar) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error(`${envVar} is not a 32-byte hex key`);
  return key;
}

export function evmAddress(envVar: string): Address {
  return privateKeyToAccount(evmKey(envVar)).address;
}

/** JSON.stringify that writes bigints as decimal strings. */
export function toJson(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2);
}
