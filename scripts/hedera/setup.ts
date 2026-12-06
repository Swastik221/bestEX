/**
 * Hedera testnet account provisioning for BestEx.
 *
 *   pnpm hedera:keygen     generate an operator ECDSA key (if none) and print its EVM address
 *   pnpm hedera:provision  create buyer + 3 agent accounts from the operator, associate USDC
 *   pnpm hedera:status     print HBAR / USDC balances for every configured account
 *
 * Private keys are generated locally, written only to .env.local (gitignored,
 * chmod 600) and never printed.
 */
import {
  AccountCreateTransaction,
  AccountId,
  Client,
  Hbar,
  PrivateKey,
  Status,
  StatusError,
  ReceiptStatusError,
  TokenAssociateTransaction,
  TokenId,
} from "@hiero-ledger/sdk";
import { loadEnv, requireEnv, upsertEnv } from "../lib/env-file";
import { HEDERA_USDC_TOKEN_ID, atomicToUsdc } from "../../src/lib/hedera/constants";
import { getAccount, getTokenBalance, hashscanAccountUrl } from "../../src/lib/hedera/mirror";

loadEnv();

// Small buffers only: the operator pays creation/association fees and the
// x402 facilitator pays settlement fees, so these accounts barely spend HBAR.
const ROLES = [
  { role: "BUYER", label: "buyer agent", initialHbar: 2 },
  { role: "AGENT_1", label: "execution agent 1", initialHbar: 1 },
  { role: "AGENT_2", label: "execution agent 2", initialHbar: 1 },
  { role: "AGENT_3", label: "execution agent 3", initialHbar: 1 },
] as const;

function evmAddressOf(key: PrivateKey): string {
  return `0x${key.publicKey.toEvmAddress()}`;
}

async function keygen() {
  if (process.env.HEDERA_OPERATOR_KEY) {
    const key = PrivateKey.fromStringECDSA(requireEnv("HEDERA_OPERATOR_KEY"));
    console.log("Operator key already present in .env.local (not regenerated).");
    console.log(`Operator EVM address: ${evmAddressOf(key)}`);
    return;
  }
  const key = PrivateKey.generateECDSA();
  upsertEnv({ HEDERA_OPERATOR_KEY: key.toStringRaw() });
  console.log("Generated a new ECDSA operator key -> .env.local (HEDERA_OPERATOR_KEY).");
  console.log(`\nOperator EVM address: ${evmAddressOf(key)}`);
  console.log(
    "\nNext: fund it with testnet HBAR at https://portal.hedera.com/faucet (paste the EVM address),",
  );
  console.log("then run: pnpm hedera:provision");
}

async function resolveOperator(): Promise<{ id: AccountId; key: PrivateKey }> {
  const key = PrivateKey.fromStringECDSA(requireEnv("HEDERA_OPERATOR_KEY"));
  let id = process.env.HEDERA_OPERATOR_ID?.trim();
  if (!id) {
    const acct = await getAccount(evmAddressOf(key));
    if (!acct) {
      throw new Error(
        `No Hedera account found for operator EVM address ${evmAddressOf(key)}. ` +
          "Fund it at https://portal.hedera.com/faucet first, wait ~10s, and retry.",
      );
    }
    id = acct.account;
    upsertEnv({ HEDERA_OPERATOR_ID: id });
    console.log(`Resolved operator account ${id} from its EVM alias.`);
  }
  return { id: AccountId.fromString(id), key };
}

async function associateUsdc(client: Client, accountId: string, key: PrivateKey) {
  const balance = await getTokenBalance(accountId, HEDERA_USDC_TOKEN_ID);
  if (balance !== null) return "already associated";
  try {
    const tx = await new TokenAssociateTransaction()
      .setAccountId(AccountId.fromString(accountId))
      .setTokenIds([TokenId.fromString(HEDERA_USDC_TOKEN_ID)])
      .freezeWith(client)
      .sign(key);
    const receipt = await (await tx.execute(client)).getReceipt(client);
    return `associated (${receipt.status.toString()})`;
  } catch (err) {
    const status =
      err instanceof ReceiptStatusError || err instanceof StatusError ? err.status : undefined;
    if (status === Status.TokenAlreadyAssociatedToAccount) return "already associated";
    throw err;
  }
}

async function provision() {
  const operator = await resolveOperator();
  const opAcct = await getAccount(operator.id.toString());
  const opHbar = (opAcct?.balance.balance ?? 0) / 1e8;
  const needed = ROLES.filter((r) => !process.env[`HEDERA_${r.role}_ID`]).reduce(
    (s, r) => s + r.initialHbar,
    0,
  );
  console.log(`Operator ${operator.id} balance: ${opHbar} HBAR (new accounts need ~${needed} HBAR + fees)`);
  if (opHbar < needed + 2) throw new Error("Operator balance too low; top up from the faucet.");

  const client = Client.forTestnet().setOperator(operator.id, operator.key);
  try {
    for (const r of ROLES) {
      const idVar = `HEDERA_${r.role}_ID`;
      const keyVar = `HEDERA_${r.role}_KEY`;
      let id = process.env[idVar]?.trim();
      let key: PrivateKey;
      if (id && process.env[keyVar]) {
        key = PrivateKey.fromStringECDSA(process.env[keyVar]!);
        console.log(`${r.label}: existing account ${id}`);
      } else {
        key = PrivateKey.generateECDSA();
        const tx = await new AccountCreateTransaction()
          .setECDSAKeyWithAlias(key)
          .setInitialBalance(new Hbar(r.initialHbar))
          .setAccountMemo(`bestex:${r.role.toLowerCase()}`)
          .freezeWith(client)
          .sign(key);
        const receipt = await (await tx.execute(client)).getReceipt(client);
        id = receipt.accountId!.toString();
        upsertEnv({ [idVar]: id, [keyVar]: key.toStringRaw() });
        process.env[idVar] = id;
        process.env[keyVar] = key.toStringRaw();
        console.log(`${r.label}: created ${id} with ${r.initialHbar} HBAR`);
      }
      const assoc = await associateUsdc(client, id, key);
      console.log(`  USDC ${HEDERA_USDC_TOKEN_ID}: ${assoc}`);
    }
  } finally {
    client.close();
  }
  console.log(
    `\nNext: get testnet USDC for the buyer at https://faucet.circle.com (network: Hedera Testnet,` +
      ` address: ${process.env.HEDERA_BUYER_ID}), then run: pnpm hedera:proof`,
  );
}

async function status() {
  const rows: [string, string | undefined][] = [
    ["operator", process.env.HEDERA_OPERATOR_ID],
    ...ROLES.map((r) => [r.label, process.env[`HEDERA_${r.role}_ID`]] as [string, string | undefined]),
  ];
  for (const [label, id] of rows) {
    if (!id) {
      console.log(`${label.padEnd(18)} (not configured)`);
      continue;
    }
    const acct = await getAccount(id);
    const usdc = await getTokenBalance(id, HEDERA_USDC_TOKEN_ID);
    console.log(
      `${label.padEnd(18)} ${id.padEnd(14)} ${((acct?.balance.balance ?? 0) / 1e8).toFixed(4)} HBAR  ` +
        `${usdc === null ? "USDC not associated" : `${atomicToUsdc(usdc)} USDC`}  ${hashscanAccountUrl(id)}`,
    );
  }
}

const cmd = process.argv[2];
const commands: Record<string, () => Promise<void>> = { keygen, provision, status };
if (!commands[cmd]) {
  console.error("usage: tsx scripts/hedera/setup.ts <keygen|provision|status>");
  process.exit(2);
}
commands[cmd]().catch((err) => {
  console.error(`\n[hedera:${cmd}] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
