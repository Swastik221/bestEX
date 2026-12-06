# Verified integration facts

Checked live on **2026-12-06** with read-only calls (`cast code`, `eth_call` simulation, local anvil fork,
facilitator `GET /supported`, Hedera mirror node). "Verified" below means confirmed on-chain or against the
live service, not from memory. Testnets get redeployed, so re-check addresses before a demo.

## 1. Hedera x402 settlement (testnet)

| Item | Value |
|---|---|
| Protocol | x402 **v2**, scheme `exact`, asset transfer method `cryptoTransfer` (default), payment flow `authorization` |
| Network id | `hedera:testnet` (CAIP-2) |
| Asset | USDC `0.0.429274` (HTS, 6 decimals); HBAR would be `0.0.0` |
| Facilitator | `https://x402.org/facilitator` (no API key). `/supported` lists `hedera:testnet` with `extra.feePayer = 0.0.9185802` |
| Backup facilitator | `https://api.testnet.blocky402.com` (feePayer `0.0.7162784`) |
| Packages (pinned) | `@x402/core`, `@x402/hedera`, `@x402/fetch` **2.33.0**; `@hiero-ledger/sdk` **2.90.1** (same copy `@x402/hedera` uses) |

Wire format (read from `@x402/core@2.33.0` source):
- Unpaid request → `402` + `PAYMENT-REQUIRED` header = base64(JSON `PaymentRequired {x402Version, resource, accepts[]}`).
- Client retries with `PAYMENT-SIGNATURE` header = base64(JSON `PaymentPayload {x402Version, accepted, payload: {transaction}}`).
  `payload.transaction` is a base64 partially-signed `TransferTransaction` whose transaction id payer is the facilitator's `feePayer`.
- Facilitator: `POST {url}/verify` and `POST {url}/settle`, body `{x402Version, paymentPayload, paymentRequirements}`.
  Verify → `{isValid, invalidReason?, invalidMessage?, payer?}`. Settle → `{success, errorReason?, errorMessage?, payer?, transaction, network}`.
- Success → `200` + `PAYMENT-RESPONSE` header = base64(JSON `SettleResponse`).
- `transaction` looks like `0.0.9185802@1796529856.802892286`; the mirror node wants `0.0.9185802-1796529856-802892286`.

Account requirements: ECDSA secp256k1 accounts; **both payer and payTo associated with USDC**; `payTo` must be a
`0.0.x` id (aliases rejected); the payer needs USDC only (the facilitator pays the HBAR network fee, about 0.02 HBAR).
Hollow accounts (created by a faucet sending to an EVM address) must sign one transaction before they can pay.

Implementation: `src/lib/payments/x402-resource.ts` (seller), `src/lib/payments/x402-buyer.ts` (buyer),
`src/lib/hedera/mirror.ts` (independent ledger confirmation), `src/lib/settlement/job-settlement.ts` (state machine).

## 2. Uniswap v4 execution (Unichain Sepolia, chain 1301)

| Contract | Address |
|---|---|
| PoolManager | `0x00b036b58a818b1bc34d502d3fe730db729e62ac` |
| **Universal Router 2.1.2** (use this) | `0xDf38F24fE153761634Be942F9d859f3DBA857E95` |
| Universal Router 2.0 (older struct; avoid) | `0xf70536b3bcc1bd1a972dc186a2cf84cc6da6be5d` |
| V4Quoter | `0x572B9cDBcd8c2b8F3Fe849B9d250F35284455d7f` |
| StateView | `0xc199f1072a74d4e905aba1a84d9a45e2546b6222` |
| PositionManager | `0xf969aee60879c54baaed9f3ed26147db216fd664` |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` |
| PoolSwapTest (fallback only) | `0x9140a78c1a137c7ff1c151ec8231272af78a99a4` |
| USDC (Circle) | `0x31d0220469e10c4e71834a79b1f276d740d3768f` (6 decimals) |
| WETH | `0x4200000000000000000000000000000000000006` |

RPC `https://sepolia.unichain.org`, block time about 1.0 s, gas about 130k at about 0.0015 gwei.

**Demo pool (no hooks):** ETH/USDC, `currency0 = 0x0` (native ETH), `currency1 = USDC`, fee `3000`, tickSpacing `60`,
hooks `0x0`, poolId `0x1927686e9757bb312fc499e480536d466c788dcdc86a1b62c82643157f05b603`.
0.001 ETH → 3.943578 USDC at the time of the check. Liquidity has been withdrawn over time, so re-quote before every
swap and keep trades ≤ 0.1 ETH. Backups: poolIds `0x9f4d…8123` (fee 10000/200) and `0x2416…2565` (fee 100/1).

**Swap (exact input, ETH → USDC):** `UniversalRouter.execute(commands=0x10 /*V4_SWAP*/, inputs, deadline)` with `value = amountIn` exactly
(any extra ETH stays in the router).
- `inputs[0] = abi.encode(bytes actions = 0x060c0f, bytes[] params)`
  - `0x06` SWAP_EXACT_IN_SINGLE: `((PoolKey key, bool zeroForOne=true, uint128 amountIn, uint128 amountOutMinimum, uint256 minHopPriceX36=0, bytes hookData=0x))`.
    The `minHopPriceX36` field exists in router **2.1.2** only.
  - `0x0c` SETTLE_ALL: `(address currency = 0x0, uint256 maxAmount = amountIn)`
  - `0x0f` TAKE_ALL: `(address currency = USDC, uint256 minAmount = minOut)`
- Simulated OK; with an unreachable minOut it reverts `V4TooLittleReceived(min, actual)`.

**Benchmark quote:** `V4Quoter.quoteExactInputSingle(((c0,c1,fee,tickSpacing,hooks), zeroForOne, uint128 exactAmount, bytes hookData))`
→ `(amountOut, gasEstimate)`. The public RPC serves historical state, so a quote at block `N-1` is reproducible.
(This quoter was deployed recently; for very old blocks the previous quoter `0x56dc…4472` works.)

**Verification:** decode PoolManager `Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1,
uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)`, topic0 `0x40e9cecb…7112f`, matching by PoolManager address
plus poolId (`sender` is the router). Amounts are the swapper's deltas: negative = paid in, positive = received. Cross-check the
USDC `Transfer` to the recipient.

**Gotchas found in the live run:**
- Unichain returns pre-confirmation (Flashblocks) receipts before the sealed block is queryable on every
  RPC backend. The verifier polls for the block, then re-reads the receipt (`waitForBlock` in `verify.ts`).
- Revert data comes back on the JSON-RPC error (`RpcRequestError.data`), so `describeRevert` walks the whole
  cause chain to find it.

**First live swap (verified PASS):** `0xc435dc519c83cf30a5a4ee0f3197c34fcee2e976104b3226f20a3fb70328bdb5`, block 69680458.
Agent 1 swapped 0.001 ETH and delivered 3.943578 USDC to the buyer. The benchmark quote at N-1 was 3.943578, so the
shortfall is 0 bps. Fee was 0.00000019 ETH. The proof is in `proofs/uniswap-swap-0xc435….json`.

**Funding route:** agent wallets were funded on Ethereum Sepolia and bridged with the canonical OP Stack
`L1StandardBridgeProxy` `0xea58fcA6849d79EAd1f26608855c2D6407d54Ce2` (Superchain Registry). Linkage is verified on both chains
by `pnpm evm:bridge`. The deposit of 0.045 ETH arrived 1:1 (tx `0x8e15…a039`).

## 3. ENSv2 identities (Sepolia, chain 11155111): research only, NOT integrated in this build

ENS lives on Ethereum Sepolia; Unichain Sepolia has no ENS deployment (viem's `unichainSepolia` defines no ENS contracts).
No BestEx names are registered, and the dashboard shows agent names as plain labels.

ENSv2 is live on L1 (Namechain was cancelled). **Sepolia runs ENSv2; new v1 registrations revert** (the v1 controller is no
longer authorized), so v2 is the only path.

| Contract | Address |
|---|---|
| ETHRegistrar | `0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3` |
| ETHRegistry (.eth) | `0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4` |
| RootRegistry | `0xb458d6a3a77919449d03e7a6903c26827c1ec43f` |
| VerifiableFactory | `0xda70306c98e97ece36f997a21368e53298572991` |
| PermissionedResolverImpl | `0x115eb53f0c60696633855f90b138178fb40b2b2c` |
| UserRegistryImpl | `0x0822d199699f0a9d378617817a1439663234a126` |
| Universal Resolver (proxy) | `0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe` |
| MockUSDC (registration fee token, open mint) | `0x240b0316df57887dbbe58b586508b19e633a14aa` |

Flow (simulated end to end on a Sepolia fork, about 1.2M gas in total):
1. `MockUSDC.mint(owner, 100e6)` and `approve(ETHRegistrar)`. `bestex.eth` was available at 8 USDC/yr.
2. Deploy an owned resolver: `VerifiableFactory.deployProxy(PermissionedResolverImpl, salt, initialize(...))`.
3. `commit(makeCommitment(label, owner, secret, subregistry=0, resolver, duration, referrer=0))`, wait ≥ 60 s,
   then `register(..., paymentToken=MockUSDC, ...)`. Minimum duration is 28 days.
4. Agent subnames (simplest): write records for `agent-1.bestex.eth` directly into the parent's resolver
   (`setText(dnsEncode(name), key, value)`, batched via `multicall`). The Universal Resolver finds them by wildcard lookup.

viem ≥ 2.35 resolves v2 names with the stock `sepolia` chain (`getEnsText`, `getEnsAddress`), and the project uses 2.58.x.
There is no v2 subgraph yet, so agent discovery uses our own registry list plus on-chain reads.

Record keys: `description`, `url`, `avatar`, the ETH address record, `class=Agent` (ENSIP-27), `agent-context`
and `agent-endpoint[web]` (ENSIP-26), and custom keys in reverse-DNS form under a namespace we control, for example
`eth.bestex.reputation`, `eth.bestex.hedera-account`. Text-record reputation is self-asserted; the source of truth is
our verified job history.
