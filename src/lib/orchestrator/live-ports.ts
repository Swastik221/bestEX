/**
 * Production ports: real Unichain Sepolia swaps, the independent verifier, and
 * the buyer agent's real x402 payment over HTTP. Server-only.
 */
import { agentEvmAddress, agentEvmKey } from "../agents/registry";
import { payForJob } from "../settlement/job-settlement";
import { ETH_USDC_POOL, ETH_USDC_POOL_ID, createUnichainClient } from "../uniswap/config";
import { PriceImpactError, SimulationRevertError, planSwap, sendSwap } from "../uniswap/execute";
import { quoteExactInSingle } from "../uniswap/market";
import { verifySwapTransaction, waitForBlock } from "../uniswap/verify";
import type { OrchestratorPorts } from "./orchestrator";

export function createLivePorts(opts: { baseUrl: string }): OrchestratorPorts {
  const client = createUnichainClient();
  return {
    agentAddress: agentEvmAddress,
    quote: (amountIn) => quoteExactInSingle(client, { poolKey: ETH_USDC_POOL, zeroForOne: true, amountIn }),
    inventory: (address) => client.getBalance({ address }),
    async execute({ agentId, amountIn, minOut, recipient, onSubmitted }) {
      const plan = await planSwap(client, {
        executor: agentEvmAddress(agentId), recipient, poolKey: ETH_USDC_POOL, zeroForOne: true, amountIn,
        minOutOverride: minOut, deadlineSeconds: 300, maxPriceImpactBps: 100,
      });
      const { hash, receipt } = await sendSwap(client, agentEvmKey(agentId), plan, {
        onSubmitted: (h) => onSubmitted({ hash: h, deadline: plan.deadline, quotedOut: plan.quotedOut, quoteBlock: plan.quoteBlock }),
      });
      await waitForBlock(client, receipt.blockNumber);
      return { hash, blockNumber: receipt.blockNumber, status: receipt.status };
    },
    verify: (a) =>
      verifySwapTransaction(client, {
        ...a, poolKey: ETH_USDC_POOL, poolId: ETH_USDC_POOL_ID, zeroForOne: true,
      }),
    pay: (jobId, agentId) => payForJob({ baseUrl: opts.baseUrl, agentId, jobId }),
    classifyExecutionError: (err) =>
      err instanceof SimulationRevertError || err instanceof PriceImpactError ? "agent" : "infra",
  };
}
