import { createPublicClient, createWalletClient, custom, http, type Address, type Hex } from 'viem';
import { bscTestnet } from 'viem/chains';
import { ZamaSDK } from '@zama-fhe/sdk';
import { createConfig as createViemConfig } from '@zama-fhe/sdk/viem';
import { web } from '@zama-fhe/sdk/web';
import { bscTestnet as fheBscTestnet } from '@zama-fhe/sdk/chains';
import abis from './abis.json';
import deployment from './deployment.json';

const RPC = 'https://bsc-testnet.bnbchain.org';
const EXPLORER = 'https://testnet.bscscan.com';
const chain = { ...bscTestnet, rpcUrls: { default: { http: [RPC] } } };
const publicClient = createPublicClient({ chain, transport: http(RPC) });
const dep = deployment as unknown as { mockUsdt?: Address; vault?: Address; company?: string; auditor?: string };
const $ = (id: string) => document.getElementById(id)!;
const statusEl = $('status');

function setStatus(msg: string, isError = false, busy = false) {
  statusEl.innerHTML = busy ? '<span class="spinner" aria-hidden="true"></span>' : '';
  statusEl.appendChild(document.createTextNode(msg));
  statusEl.className = 'status' + (isError ? ' error' : '');
}
const setBusy = (m: string) => setStatus(m, false, true);
const short = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
const addrLink = (a: string) => `<a href="${EXPLORER}/address/${a}" target="_blank" rel="noreferrer">${short(a)}</a>`;

let account: Address | undefined;
let walletClient: ReturnType<typeof createWalletClient> | undefined;
let sdk: ZamaSDK | undefined;

async function read(fn: string, args: unknown[] = []) {
  return publicClient.readContract({ address: dep.vault!, abi: abis.SealedInvoiceVault as never, functionName: fn, args } as never);
}
async function write(address: Address, abi: never, fn: string, args: unknown[] = []) {
  if (!walletClient || !account) throw new Error('Connect wallet first');
  setBusy('Confirm the transaction in your wallet…');
  const hash = await walletClient.writeContract({ address, abi, functionName: fn, args, account } as never);
  setBusy(`Transaction sent ${short(hash)} — waiting for confirmation…`);
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}
async function guard(fn: () => Promise<void>) {
  const btns = [...document.querySelectorAll('button')].filter((b) => !b.disabled) as HTMLButtonElement[];
  btns.forEach((b) => (b.disabled = true));
  try { await fn(); } catch (e) {
    setStatus(e instanceof Error ? e.message.split('\n')[0] : String(e), true);
  } finally { btns.forEach((b) => (b.disabled = false)); }
}

const STATUS = ['Open', 'Payment submitted', 'Cancelled'];
async function refreshInvoices() {
  const list = $('invoiceList');
  if (!dep.vault) { list.textContent = 'Contracts not deployed yet.'; return; }
  const count = Number(await read('invoiceCount'));
  if (!count) { list.textContent = 'No invoices yet — issue the first one below.'; return; }
  let rows = '';
  for (let i = count - 1; i >= 0; i--) {
    const inv = (await read('getInvoice', [BigInt(i)])) as [string, string, string, bigint, number, Hex, Hex, boolean];
    const [payer, payee, ref, due, status] = inv;
    const mine = account && payer.toLowerCase() === account.toLowerCase();
    const pill = status === 0 ? 'open' : status === 1 ? 'paid' : 'cancelled';
    rows += `<tr>
      <td>${status === 0 && mine ? `<input type="checkbox" class="batchPick" value="${i}" />` : ''} #${i}</td>
      <td>${ref.replace(/</g, '&lt;')}</td>
      <td>${addrLink(payer)} → ${addrLink(payee)}</td>
      <td class="sealed">🔒 sealed</td>
      <td>${new Date(Number(due) * 1000).toLocaleDateString()}</td>
      <td><span class="pill ${pill}">${STATUS[status]}</span></td>
      <td>${status === 0 && mine ? `<button data-pay="${i}">Pay</button>` : ''}</td></tr>`;
  }
  list.innerHTML = `<table><thead><tr><th>#</th><th>Reference</th><th>Payer → Payee</th><th>Amount</th><th>Due</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
  list.querySelectorAll('[data-pay]').forEach((b) =>
    b.addEventListener('click', () => guard(async () => {
      const id = (b as HTMLElement).dataset.pay!;
      setBusy(`Paying invoice #${id} — balance check runs under FHE…`);
      const hash = await write(dep.vault!, abis.SealedInvoiceVault as never, 'payInvoice', [BigInt(id)]);
      setStatus(`Invoice #${id} payment submitted. Tx ${short(hash)} — amount stayed sealed.`);
      await refreshInvoices();
    })));
}

async function connect() {
  setBusy('Connecting wallet…');
  const eth = (window as unknown as { ethereum?: never }).ethereum;
  if (!eth) { setStatus('No wallet found. Install MetaMask and reload.', true); return; }
  walletClient = createWalletClient({ chain, transport: custom(eth) });
  [account] = await walletClient.requestAddresses();
  try { await walletClient.switchChain({ id: 97 }); }
  catch { await walletClient.addChain({ chain }); await walletClient.switchChain({ id: 97 }); }
  sdk = new ZamaSDK(createViemConfig({
    chains: [{ ...fheBscTestnet, network: RPC }], publicClient, walletClient, relayers: { [97]: web() },
  }));
  $('connectBtn').textContent = short(account);
  $('walletInfo').innerHTML = `Connected <b>${account}</b> on BSC testnet. Need tBNB? <a href="https://ghostchain.io/faucet/bnb-testnet/" target="_blank" rel="noreferrer">GHOST faucet</a> (0.01/day).`;
  for (const id of ['faucetBtn', 'shieldBtn', 'balanceBtn', 'createBtn', 'batchBtn', 'auditBtn', 'decryptBtn'])
    ($(id) as HTMLButtonElement).disabled = false;
  setStatus('Wallet connected. Encryption runs in your browser; first use downloads FHE keys.');
  await refreshInvoices();
}

$('connectBtn').onclick = () => guard(connect);
$('refreshBtn').onclick = () => guard(refreshInvoices);
$('faucetBtn').onclick = () => guard(async () => {
  const hash = await write(dep.mockUsdt!, abis.MockUSDT as never, 'faucet', [10000n]);
  setStatus(`Minted 10,000 mUSDT. Tx ${short(hash)}`);
});
$('shieldBtn').onclick = () => guard(async () => {
  setBusy('Shielding: approve, then move into encrypted balance…');
  await write(dep.mockUsdt!, abis.MockUSDT as never, 'approve', [dep.vault!, 10000n]);
  const hash = await write(dep.vault!, abis.SealedInvoiceVault as never, 'shield', [10000n]);
  setStatus(`Shielded 10,000 mUSDT into your encrypted balance. Tx ${short(hash)}`);
});
$('balanceBtn').onclick = () => guard(async () => {
  if (!sdk || !account) throw new Error('Connect wallet first');
  setBusy('Decrypting your balance via KMS permit (~5–10s)…');
  const handle = (await read('confidentialBalanceOf', [account])) as Hex;
  const values = await sdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress: dep.vault! }]);
  $('balanceInfo').textContent = `Your encrypted balance: ${values[handle]} (only you can decrypt this)`;
  setStatus('Balance decrypted locally via KMS permit.');
});
$('createBtn').onclick = () => guard(async () => {
  if (!sdk || !account) throw new Error('Connect wallet first');
  const payee = ($('invPayee') as HTMLInputElement).value.trim() as Address;
  const ref = ($('invRef') as HTMLInputElement).value.trim() || 'Invoice';
  const amount = BigInt(($('invAmount') as HTMLInputElement).value || '0');
  if (!/^0x[0-9a-fA-F]{40}$/.test(payee)) throw new Error('Enter a valid payee address');
  if (amount <= 0n) throw new Error('Enter an amount');
  setBusy('Encrypting amount + ZK proof in your browser (~5–10s)…');
  const enc = await sdk.relayer.encryptValue({
    value: { type: 'euint64', value: amount }, contractAddress: dep.vault!, userAddress: account,
  });
  const due = BigInt(Math.floor(Date.now() / 1000) + 14 * 86400);
  const hash = await write(dep.vault!, abis.SealedInvoiceVault as never, 'createInvoice',
    [payee, ref, due, enc.encryptedValue, enc.inputProof]);
  setStatus(`Sealed invoice issued. Tx ${short(hash)} — BscScan shows only ciphertext.`);
  await refreshInvoices();
});
$('batchBtn').onclick = () => guard(async () => {
  const picks = [...document.querySelectorAll('.batchPick:checked')].map((c) => BigInt((c as HTMLInputElement).value));
  if (!picks.length) throw new Error('Select at least one open invoice you issued');
  setBusy(`Running payroll batch of ${picks.length} sealed payments…`);
  const hash = await write(dep.vault!, abis.SealedInvoiceVault as never, 'payPayrollBatch', [picks]);
  setStatus(`Payroll batch submitted (${picks.length} payments). Tx ${short(hash)} — every salary stayed sealed.`);
  await refreshInvoices();
});
$('auditBtn').onclick = () => guard(async () => {
  const id = BigInt(($('auditId') as HTMLInputElement).value || '0');
  const auditor = ($('auditAddr') as HTMLInputElement).value.trim() as Address;
  if (!/^0x[0-9a-fA-F]{40}$/.test(auditor)) throw new Error('Enter a valid auditor address');
  const hash = await write(dep.vault!, abis.SealedInvoiceVault as never, 'grantViewingKey', [id, auditor]);
  setStatus(`Viewing key granted for invoice #${id} only. Tx ${short(hash)}`);
});
$('decryptBtn').onclick = () => guard(async () => {
  if (!sdk) throw new Error('Connect wallet first');
  const id = BigInt(($('auditId') as HTMLInputElement).value || '0');
  setBusy('Requesting KMS decryption permit…');
  const inv = (await read('getInvoice', [id])) as [string, string, string, bigint, number, Hex, Hex, boolean];
  const values = await sdk.decryption.decryptValues([{ encryptedValue: inv[5], contractAddress: dep.vault! }]);
  $('auditInfo').textContent = `Invoice #${id} amount: ${values[inv[5]]} (decrypted under your viewing key)`;
  setStatus('Amount decrypted — this works only for payer, payee, or granted auditor.');
});

if (dep.vault) {
  $('contractLinks').innerHTML =
    `Vault ${addrLink(dep.vault)} · MockUSDT ${addrLink(dep.mockUsdt!)}` +
    (dep.company ? ` · Sandbox company ${addrLink(dep.company)}` : '');
}
refreshInvoices().catch((e) => { $('invoiceList').textContent = `Could not load invoices: ${e.message ?? e}`; });
