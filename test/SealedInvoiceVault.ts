import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';

void describe('SealedInvoiceVault — confidential invoices & payroll', async function () {
  const connection = await network.create();
  const { fhevm, viem } = connection;
  const [company, alice, bob, carol, auditor, outsider] = await viem.getWalletClients();

  async function setup() {
    const mock = await viem.deployContract('MockUSDT');
    const vault = await viem.deployContract('SealedInvoiceVault', [mock.address]);
    return { mock, vault };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  async function shield(ctx: Ctx, who: typeof company, amount: bigint) {
    const mockAs = await viem.getContractAt('MockUSDT', ctx.mock.address, { client: { wallet: who } });
    await mockAs.write.faucet([amount]);
    await mockAs.write.approve([ctx.vault.address, amount]);
    const vaultAs = await viem.getContractAt('SealedInvoiceVault', ctx.vault.address, { client: { wallet: who } });
    await vaultAs.write.shield([amount]);
    return vaultAs;
  }

  async function balance(ctx: Ctx, who: typeof company) {
    return fhevm.helpers.decryptUint64({
      euint64: await ctx.vault.read.confidentialBalanceOf([who.account.address]),
      contractAddress: ctx.vault.address,
      userAddress: who.account.address,
    });
  }

  async function invoice(ctx: Ctx, payee: typeof alice, amount: number, ref = 'INV-001') {
    const enc = await fhevm.helpers.encryptUint64({
      value: amount,
      contractAddress: ctx.vault.address,
      userAddress: company.account.address,
    });
    await ctx.vault.write.createInvoice([
      payee.account.address,
      ref,
      BigInt(Math.floor(Date.now() / 1000) + 7 * 86400),
      enc.externalEuint64,
      enc.inputProof,
    ]);
    return (await ctx.vault.read.invoiceCount()) - 1n;
  }

  async function outcome(ctx: Ctx, id: bigint, who: typeof company) {
    const inv = await ctx.vault.read.getInvoice([id]);
    return fhevm.helpers.decryptBool({
      ebool: inv[6],
      contractAddress: ctx.vault.address,
      userAddress: who.account.address,
    });
  }

  void it('pays an invoice confidentially: amounts move, outcome flag true', async function () {
    const ctx = await setup();
    await shield(ctx, company, 5000n);
    const id = await invoice(ctx, alice, 1200, 'INV-2026-0042 · design services');
    await ctx.vault.write.payInvoice([id]);
    assert.equal(await balance(ctx, company), 3800n);
    assert.equal(await balance(ctx, alice), 1200n);
    assert.equal(await outcome(ctx, id, alice), true);
    const inv = await ctx.vault.read.getInvoice([id]);
    assert.equal(inv[4], 1); // PaymentSubmitted
  });

  void it('insufficient encrypted balance transfers 0, flag false, no revert', async function () {
    const ctx = await setup();
    await shield(ctx, company, 300n);
    const id = await invoice(ctx, bob, 900);
    await ctx.vault.write.payInvoice([id]); // must not revert / leak comparison
    assert.equal(await balance(ctx, company), 300n);
    assert.equal(await outcome(ctx, id, company), false);
  });

  void it('payroll batch pays many salaries in one tx, each amount sealed', async function () {
    const ctx = await setup();
    await shield(ctx, company, 10000n);
    const a = await invoice(ctx, alice, 2500, 'PAYROLL · Alice');
    const b = await invoice(ctx, bob, 3100, 'PAYROLL · Bob');
    const c = await invoice(ctx, carol, 1800, 'PAYROLL · Carol');
    await ctx.vault.write.payPayrollBatch([[a, b, c]]);
    assert.equal(await balance(ctx, alice), 2500n);
    assert.equal(await balance(ctx, bob), 3100n);
    assert.equal(await balance(ctx, carol), 1800n);
    assert.equal(await balance(ctx, company), 2600n);
  });

  void it('viewing key: auditor decrypts one invoice amount, nothing else granted', async function () {
    const ctx = await setup();
    await shield(ctx, company, 5000n);
    const id = await invoice(ctx, alice, 777, 'INV-AUDIT');
    await ctx.vault.write.payInvoice([id]);
    await ctx.vault.write.grantViewingKey([id, auditor.account.address]);
    const inv = await ctx.vault.read.getInvoice([id]);
    const amount = await fhevm.helpers.decryptUint64({
      euint64: inv[5],
      contractAddress: ctx.vault.address,
      userAddress: auditor.account.address,
    });
    assert.equal(amount, 777n);
    assert.equal(await outcome(ctx, id, auditor), true);
    // Outsider cannot be granted by a non-party.
    const vaultAsOutsider = await viem.getContractAt('SealedInvoiceVault', ctx.vault.address, {
      client: { wallet: outsider },
    });
    await assert.rejects(vaultAsOutsider.write.grantViewingKey([id, outsider.account.address]));
  });

  void it('direct confidentialPay moves encrypted amount with balance check', async function () {
    const ctx = await setup();
    await shield(ctx, company, 1000n);
    const enc = await fhevm.helpers.encryptUint64({
      value: 400,
      contractAddress: ctx.vault.address,
      userAddress: company.account.address,
    });
    await ctx.vault.write.confidentialPay([alice.account.address, enc.externalEuint64, enc.inputProof]);
    assert.equal(await balance(ctx, alice), 400n);
    assert.equal(await balance(ctx, company), 600n);
  });

  void it('rejects double payment, non-payer payment and oversized batch', async function () {
    const ctx = await setup();
    await shield(ctx, company, 5000n);
    const id = await invoice(ctx, alice, 100);
    const vaultAsAlice = await viem.getContractAt('SealedInvoiceVault', ctx.vault.address, {
      client: { wallet: alice },
    });
    await assert.rejects(vaultAsAlice.write.payInvoice([id]));
    await ctx.vault.write.payInvoice([id]);
    await assert.rejects(ctx.vault.write.payInvoice([id]));
    await assert.rejects(ctx.vault.write.payPayrollBatch([Array.from({ length: 21 }, () => id)]));
  });
});
