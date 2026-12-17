// Deploy MockUSDT + SealedInvoiceVault to BSC testnet (chain 97) and seed a
// judge sandbox: a company with a shielded balance, paid invoices, a payroll
// batch, and one open invoice — all amounts FHE-encrypted on-chain.
// Usage: npm run deploy:bsc   Key: DEPLOYER_PRIVATE_KEY or ../../.deployer-key
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, type Hex } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';
import { ZamaSDK, memoryStorage } from '@zama-fhe/sdk';
import { createConfig as createViemConfig } from '@zama-fhe/sdk/viem';
import { node } from '@zama-fhe/sdk/node';
import { bscTestnet as fheBscTestnet } from '@zama-fhe/sdk/chains';

const RPC = process.env.BSC_TESTNET_RPC ?? 'https://bsc-testnet.bnbchain.org';
const chain = { ...bscTestnet, rpcUrls: { default: { http: [RPC] } } };
const publicClient = createPublicClient({ chain, transport: http(RPC) });

function loadKey(): Hex {
  if (process.env.DEPLOYER_PRIVATE_KEY) return process.env.DEPLOYER_PRIVATE_KEY as Hex;
  const path = new URL('../../.deployer-key', import.meta.url).pathname;
  if (existsSync(path)) return readFileSync(path, 'utf8').trim() as Hex;
  throw new Error('Set DEPLOYER_PRIVATE_KEY or create ../../.deployer-key');
}
function artifact(name: string) {
  const path = new URL(`../artifacts/contracts/${name}.sol/${name}.json`, import.meta.url).pathname;
  const json = JSON.parse(readFileSync(path, 'utf8'));
  return { abi: json.abi, bytecode: json.bytecode as Hex };
}

async function main() {
  const company = privateKeyToAccount(loadKey());
  const wallet = createWalletClient({ account: company, chain, transport: http(RPC) });
  const balance = await publicClient.getBalance({ address: company.address });
  console.log('Company/deployer', company.address, 'balance', balance.toString(), 'wei');
  if (balance === 0n) { console.error('No tBNB — fund via GHOST faucet first.'); process.exit(1); }

  const txs: Record<string, string> = {};
  async function deploy(name: string, args: unknown[] = []) {
    const { abi, bytecode } = artifact(name);
    const hash = await wallet.deployContract({ abi, bytecode, args });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (!receipt.contractAddress) throw new Error(`deploy ${name} failed`);
    txs[`deploy:${name}`] = hash;
    console.log(name, receipt.contractAddress, hash);
    return { address: receipt.contractAddress, abi };
  }
  async function write(address: Hex, abi: never, functionName: string, args: unknown[]) {
    const hash = await wallet.writeContract({ address, abi, functionName, args } as never);
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  }

  const mock = await deploy('MockUSDT');
  const vault = await deploy('SealedInvoiceVault', [mock.address]);

  // Company shields 10,000 mUSDT into an encrypted vault balance.
  await write(mock.address, mock.abi as never, 'faucet', [10000n]);
  await write(mock.address, mock.abi as never, 'approve', [vault.address, 10000n]);
  txs['seed:shield'] = await write(vault.address, vault.abi as never, 'shield', [10000n]);
  console.log('Shielded 10,000');

  const sdk = new ZamaSDK(createViemConfig({
    chains: [{ ...fheBscTestnet, network: RPC }],
    publicClient, walletClient: wallet, storage: memoryStorage,
    relayers: { [97]: node() },
  }));

  const payees = ['Alice (design studio)', 'Bob (engineering)', 'Carol (operations)', 'Dave (consulting)']
    .map((label) => ({ label, address: privateKeyToAccount(generatePrivateKey()).address }));
  const auditor = privateKeyToAccount(generatePrivateKey()).address;
  const due = BigInt(Math.floor(Date.now() / 1000) + 14 * 86400);
  const seeds = [
    { payee: 0, ref: 'INV-2026-0042 · Brand design services', amount: 1200 },
    { payee: 1, ref: 'PAYROLL · December · Engineering', amount: 3100 },
    { payee: 2, ref: 'PAYROLL · December · Operations', amount: 1800 },
    { payee: 3, ref: 'INV-2026-0051 · Consulting retainer', amount: 950 },
  ];
  const invoiceIds: number[] = [];
  for (const s of seeds) {
    const enc = await sdk.relayer.encryptValue({
      value: { type: 'euint64', value: BigInt(s.amount) },
      contractAddress: vault.address, userAddress: company.address,
    });
    const hash = await write(vault.address, vault.abi as never, 'createInvoice',
      [payees[s.payee].address, s.ref, due, enc.encryptedValue, enc.inputProof]);
    const id = Number(await publicClient.readContract({ address: vault.address, abi: vault.abi, functionName: 'invoiceCount' })) - 1;
    invoiceIds.push(id);
    txs[`seed:createInvoice:${id}`] = hash;
    console.log('Invoice', id, s.ref, 'amount encrypted', hash);
  }
  // Pay invoice 0 singly, payroll batch for 1+2, leave 3 open for judges.
  txs['seed:payInvoice:0'] = await write(vault.address, vault.abi as never, 'payInvoice', [BigInt(invoiceIds[0])]);
  txs['seed:payPayrollBatch'] = await write(vault.address, vault.abi as never, 'payPayrollBatch',
    [[BigInt(invoiceIds[1]), BigInt(invoiceIds[2])]]);
  txs['seed:grantViewingKey:0'] = await write(vault.address, vault.abi as never, 'grantViewingKey',
    [BigInt(invoiceIds[0]), auditor]);
  console.log('Paid invoice 0, payroll batch 1+2, viewing key for invoice 0 ->', auditor);

  const deployment = {
    chainId: 97, rpc: RPC, company: company.address,
    mockUsdt: mock.address, vault: vault.address, auditor,
    payees, seedInvoiceIds: invoiceIds, txs,
    deployedAt: new Date().toISOString(),
  };
  writeFileSync(new URL('../deployment.json', import.meta.url).pathname, JSON.stringify(deployment, null, 2));
  writeFileSync(new URL('../frontend/src/deployment.json', import.meta.url).pathname, JSON.stringify(deployment, null, 2));
  const endBal = await publicClient.getBalance({ address: company.address });
  console.log('Wrote deployment.json; remaining tBNB wei', endBal.toString());
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
