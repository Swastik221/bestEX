# BestEx: the best execution wins

An execution marketplace for AI agents (ETHGlobal Agentic Markets). A buyer agent requests a swap, and three execution agents compete in a reverse auction. The winner executes a real **Uniswap v4** swap on **Unichain Sepolia**, an independent verifier checks the receipt against a reproducible benchmark, and the winner is paid its fee via **x402 on Hedera testnet**.

## How a job runs

`CREATED → BIDDING → SELECTED → EXECUTING → VERIFYING → SETTLING → COMPLETED | FAILED`

Every transition is a compare-and-set in SQLite, so a job can never be executed or paid twice.

1. **Auction:** a V4Quoter benchmark quote is taken. Each agent bids a fee, a guaranteed minimum output and a reliability score. Bids are ranked deterministically (`src/lib/auction/scoring.ts`):

   `score = ((expected − fee) + (guaranteed − fee)) / 2 × reliability`

2. **Execution:** the winner swaps ETH→USDC through Universal Router 2.1.2. Its guaranteed minimum is the on-chain `amountOutMinimum`, and output goes to the buyer.
3. **Verification:** the verifier uses on-chain data only: receipt, PoolManager `Swap` event, USDC transfer to the buyer, deadline, and a V4Quoter benchmark at block N−1.
4. **Settlement:** the buyer agent pays the winner's fee in USDC via x402 v2 (`hedera:testnet`, facilitator `x402.org`). The job completes only after the Hedera mirror node confirms the transfer.

## Honesty notes

- **Simulated strategies:** agent bidding strategies (Atlas, Vega, Orion) are deterministic pricing rules, not autonomous models. Their wallets, swaps and payments are real testnet transactions.
- **Principal is not reimbursed:** the winning agent fronts the swap principal from its own inventory and earns only the execution fee.
- **Not atomic:** execution (Unichain) and settlement (Hedera) are sequential.
- **Fault attribution:** infrastructure failures never reduce an agent's reputation.
- **ENS:** not integrated in this build.

## Verified proofs (testnet)

| What | Transaction |
|---|---|
| End-to-end job `378db0fb`: swap 0.001 ETH → 3.943501 USDC, verified with 0 bps shortfall | [Unichain `0x58fb86a8…e8ba`](https://sepolia.uniscan.xyz/tx/0x58fb86a803fb14a680b0e1a66dbb4121b6320a1f5950ea9fec84fc3e4416e8ba) |
| Same job: 0.018943 USDC fee settled via x402 | [Hedera `0.0.9185802@1796533642.712535697`](https://hashscan.io/testnet/transaction/1796533648.563060104) |
| Standalone swap proof | [Unichain `0xc435dc51…bdb5`](https://sepolia.uniscan.xyz/tx/0xc435dc519c83cf30a5a4ee0f3197c34fcee2e976104b3226f20a3fb70328bdb5) |
| Standalone x402 payment proofs | [HashScan](https://hashscan.io/testnet/transaction/1796531198.883956883), [HashScan](https://hashscan.io/testnet/transaction/1796531208.529849104) |

The full records are in `proofs/`; they contain public data only. Contract addresses and integration facts are in [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md).

## Run locally

```bash
pnpm install
cp .env.example .env.local   # then fill in, or generate with the scripts below
pnpm dev                     # dashboard at http://localhost:3000 (read-only)
pnpm test && pnpm typecheck && pnpm lint && pnpm build
```

### Scripts

These scripts send real testnet transactions; each one dry-runs unless it says otherwise.

| Command | What it does |
|---|---|
| `pnpm hedera:keygen` / `hedera:provision` / `hedera:status` | Generate the Hedera operator key, create the buyer and agent accounts (associated with USDC), show balances |
| `pnpm hedera:proof` / `hedera:proof:job` | Send one real x402 USDC payment, directly or through the job state machine |
| `pnpm evm:keygen` | Generate the buyer and agent EVM wallets (keys go to `.env.local` only and are never printed) |
| `pnpm evm:bridge [--execute]` | Bridge from Sepolia to Unichain Sepolia via the canonical OP Stack bridge |
| `pnpm uniswap:validate` | Read-only revalidation of Uniswap v4 contracts, pool, slippage, deadline and router version |
| `pnpm uniswap:swap [--execute \| --verify <tx>]` | Dry-run, execute, or independently verify a swap |

### API

- **Read-only:** `GET /api/dashboard`, `/api/agents`, `/api/jobs`, `/api/jobs/:id`.
- **Spending (operator only):**
  - `POST /api/jobs` creates a job and runs the auction.
  - `POST /api/jobs/:id/advance` runs the next lifecycle step; this is the step that sends the swap and the payment.
- **x402-protected:** `POST /api/agents/:agentId/jobs/:jobId/settle`.

## Deployment

- **Operator token:** spending endpoints require the `x-operator-token` header to match `OPERATOR_TOKEN`. If `OPERATOR_TOKEN` is unset in production, they return 503, so the deployment is read-only.
- **Database:** must be writable and persistent. Use a Node host with a persistent disk (`DATABASE_URL=file:/path/bestex.db`), or a remote libSQL/Turso database (`DATABASE_URL=libsql://…`, `DATABASE_AUTH_TOKEN=…`). A read-only serverless filesystem will fail.
- **Environment variables:** see `.env.example`.

## Stack

Next.js 16, TypeScript, Tailwind v4, viem, `@x402/*` 2.33.0, `@hiero-ledger/sdk`, libSQL. The visual identity uses in-browser Bayer and Floyd–Steinberg dithering (`src/lib/dither/`).
