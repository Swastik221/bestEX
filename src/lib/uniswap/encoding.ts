/**
 * Pure encoding for a Universal Router 2.1.2 V4_SWAP, exact input, single pool.
 *
 *   commands = 0x10 (V4_SWAP)
 *   inputs[0] = abi.encode(bytes actions, bytes[] params), actions = 0x06 0x0c 0x0e
 *     0x06 SWAP_EXACT_IN_SINGLE (PoolKey, zeroForOne, amountIn, amountOutMinimum, minHopPriceX36, hookData)
 *     0x0c SETTLE_ALL           (currencyIn, maxAmount)            -> native ETH paid from msg.value
 *     0x0e TAKE                 (currencyOut, recipient, amount=0)  -> 0 = OPEN_DELTA = full credit
 *
 * Slippage is enforced on-chain by amountOutMinimum (reverts V4TooLittleReceived);
 * staleness by the execute() deadline (reverts TransactionDeadlinePassed).
 */
import {
  concatHex,
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  type Address,
  type Hex,
} from "viem";
import { universalRouterAbi } from "./abis";
import type { PoolKey } from "./config";

export const COMMANDS = { V4_SWAP: "0x10" } as const;
export const ACTIONS = { SWAP_EXACT_IN_SINGLE: "0x06", SETTLE_ALL: "0x0c", TAKE: "0x0e" } as const;
/** ActionConstants.OPEN_DELTA: take the full outstanding credit. */
export const OPEN_DELTA = 0n;

const POOL_KEY_COMPONENTS = [
  { name: "currency0", type: "address" },
  { name: "currency1", type: "address" },
  { name: "fee", type: "uint24" },
  { name: "tickSpacing", type: "int24" },
  { name: "hooks", type: "address" },
] as const;

const EXACT_INPUT_SINGLE_PARAMS = [
  {
    type: "tuple",
    components: [
      { name: "poolKey", type: "tuple", components: POOL_KEY_COMPONENTS },
      { name: "zeroForOne", type: "bool" },
      { name: "amountIn", type: "uint128" },
      { name: "amountOutMinimum", type: "uint128" },
      { name: "minHopPriceX36", type: "uint256" },
      { name: "hookData", type: "bytes" },
    ],
  },
] as const;

const SETTLE_ALL_PARAMS = [{ type: "address" }, { type: "uint256" }] as const;
const TAKE_PARAMS = [{ type: "address" }, { type: "address" }, { type: "uint256" }] as const;
const V4_SWAP_INPUT = [{ type: "bytes" }, { type: "bytes[]" }] as const;

export function computePoolId(key: PoolKey): Hex {
  return keccak256(encodeAbiParameters([{ type: "tuple", components: POOL_KEY_COMPONENTS }], [key]));
}

export type ExactInSingleSwap = {
  poolKey: PoolKey;
  zeroForOne: boolean;
  amountIn: bigint;
  amountOutMinimum: bigint;
  recipient: Address;
  minHopPriceX36?: bigint;
  hookData?: Hex;
};

const UINT128_MAX = (1n << 128n) - 1n;

export function encodeExactInSingleSwap(swap: ExactInSingleSwap): { commands: Hex; inputs: Hex[] } {
  if (swap.amountIn <= 0n || swap.amountIn > UINT128_MAX) throw new Error("amountIn out of range");
  if (swap.amountOutMinimum <= 0n || swap.amountOutMinimum > UINT128_MAX) {
    throw new Error("amountOutMinimum must be > 0 (never submit an unprotected swap)");
  }
  const currencyIn = swap.zeroForOne ? swap.poolKey.currency0 : swap.poolKey.currency1;
  const currencyOut = swap.zeroForOne ? swap.poolKey.currency1 : swap.poolKey.currency0;

  const actions = concatHex([ACTIONS.SWAP_EXACT_IN_SINGLE, ACTIONS.SETTLE_ALL, ACTIONS.TAKE]);
  const params: Hex[] = [
    encodeAbiParameters(EXACT_INPUT_SINGLE_PARAMS, [
      {
        poolKey: swap.poolKey,
        zeroForOne: swap.zeroForOne,
        amountIn: swap.amountIn,
        amountOutMinimum: swap.amountOutMinimum,
        minHopPriceX36: swap.minHopPriceX36 ?? 0n,
        hookData: swap.hookData ?? "0x",
      },
    ]),
    encodeAbiParameters(SETTLE_ALL_PARAMS, [currencyIn, swap.amountIn]),
    encodeAbiParameters(TAKE_PARAMS, [currencyOut, swap.recipient, OPEN_DELTA]),
  ];
  return { commands: COMMANDS.V4_SWAP, inputs: [encodeAbiParameters(V4_SWAP_INPUT, [actions, params])] };
}

export function encodeExecute(commands: Hex, inputs: Hex[], deadline: bigint): Hex {
  return encodeFunctionData({ abi: universalRouterAbi, functionName: "execute", args: [commands, inputs, deadline] });
}

/** Inverse of encodeExactInSingleSwap's inputs[0]; used by tests and audit logs. */
export function decodeV4SwapInput(input: Hex) {
  const [actions, params] = decodeAbiParameters(V4_SWAP_INPUT, input);
  const [swap] = decodeAbiParameters(EXACT_INPUT_SINGLE_PARAMS, params[0]);
  const [settleCurrency, settleMax] = decodeAbiParameters(SETTLE_ALL_PARAMS, params[1]);
  const [takeCurrency, takeRecipient, takeAmount] = decodeAbiParameters(TAKE_PARAMS, params[2]);
  return {
    actions,
    swap,
    settle: { currency: settleCurrency, maxAmount: settleMax },
    take: { currency: takeCurrency, recipient: takeRecipient, amount: takeAmount },
  };
}

/**
 * Decodes Universal Router execute() calldata produced by encodeExactInSingleSwap,
 * so a verifier can recover the on-chain commitments (pool, amountIn, minOut,
 * recipient, deadline) from the transaction itself.
 */
export function decodeSwapCalldata(data: Hex) {
  const { functionName, args } = decodeFunctionData({ abi: universalRouterAbi, data });
  if (functionName !== "execute" || args.length !== 3) throw new Error("Not execute(bytes,bytes[],uint256)");
  const [commands, inputs, deadline] = args;
  if (commands !== COMMANDS.V4_SWAP || inputs.length !== 1) throw new Error(`Unsupported command sequence ${commands}`);
  const decoded = decodeV4SwapInput(inputs[0]);
  const expectedActions = concatHex([ACTIONS.SWAP_EXACT_IN_SINGLE, ACTIONS.SETTLE_ALL, ACTIONS.TAKE]);
  if (decoded.actions !== expectedActions) throw new Error(`Unsupported actions ${decoded.actions}`);
  return { deadline, ...decoded };
}

/** floor(quote * (10_000 - slippageBps) / 10_000). */
export function minAmountOut(quotedOut: bigint, slippageBps: number): bigint {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps >= 10_000) {
    throw new Error(`Invalid slippageBps ${slippageBps}`);
  }
  return (quotedOut * BigInt(10_000 - slippageBps)) / 10_000n;
}
