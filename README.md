# Sealed Invoice — confidential B2B payments & payroll on BNB Chain

![Sealed Invoice logo](docs/logo.png)

**TL;DR:** Companies pay suppliers and run payroll on-chain without revealing amounts. Invoice amounts are FHE ciphertexts (Zama Protocol / fhEVM), the vault checks **balance ≥ amount entirely under encryption**, payroll batches pay many sealed salaries in one transaction, and an auditor can be granted a **viewing key for a single invoice** — selective disclosure instead of an all-or-nothing ledger.

- 🌐 **Live demo:** https://nauquu.github.io/sealed-invoice/ (BSC testnet, chain 97)
- 🎬 **Demo video:** [docs/demo-video.mp4](docs/demo-video.mp4)
- 🏆 Built for the **BNB Privacy Hackathon — AnomaPay track** (HackQuest)

## Why

On-chain B2B payments leak commercially sensitive data: supplier pricing, contractor rates, and every employee's salary become public and permanently searchable. Existing privacy tools force a bad trade — full opacity breaks accounting and audit. Sealed Invoice keeps amounts encrypted end-to-end while preserving the two things businesses actually need: **proof the payer could afford it** (enforced by the contract, under FHE) and **auditor access scoped to one invoice at a time**.

## How it works

```mermaid
flowchart LR
  A[Company shields mUSDT] --> B[Encrypted vault balance]
  B --> C[Issue invoice<br/>amount = euint64 ciphertext]
  C --> D[Pay singly or payroll batch]
  D --> E{FHE: balance ≥ amount?}
  E -->|yes| F[Payee encrypted balance += amount]
  E -->|no| G[Transfers 0, encrypted<br/>outcome flag = false]
  C -. viewing key .-> H[Auditor decrypts<br/>this invoice only]
```

1. **Shield** — plain mUSDT moves into the vault; your balance becomes an `euint64` ciphertext. (The shield step is public, as with any wrapping; everything after stays sealed.)
2. **Issue invoice** — payer encrypts the amount in-browser (ZK input proof), sets payee, reference, due date. Only payer and payee can decrypt the amount.
3. **Pay** — `payInvoice` / `payPayrollBatch` (up to 20 invoices). The contract computes `FHE.le(amount, balance)` and `FHE.select` branchlessly: insufficient funds transfer exactly 0 and record an encrypted `paidInFull = false` flag. No revert — a revert would leak the comparison result.
4. **Audit** — `grantViewingKey(invoiceId, auditor)` gives one auditor decryption rights to that invoice's amount and outcome. Other invoices and balances remain sealed.

Direct confidential payments (`confidentialPay`) are also supported for ad-hoc transfers with the same encrypted balance check.

## Deployed on BSC testnet (chain 97)

| Contract | Address |
|---|---|
| SealedInvoiceVault | [`0xf3192cda4f503f4333fa4f858c28a5880ba36b0c`](https://testnet.bscscan.com/address/0xf3192cda4f503f4333fa4f858c28a5880ba36b0c) |
| MockUSDT | [`0x9dc71c5c38ae79dda62614cb405703c070ad460b`](https://testnet.bscscan.com/address/0x9dc71c5c38ae79dda62614cb405703c070ad460b) |
| Sandbox company | [`0x75EDF21d2310787f5dee7B51A02189daA7e1bB2c`](https://testnet.bscscan.com/address/0x75EDF21d2310787f5dee7B51A02189daA7e1bB2c) |
| Sandbox auditor (viewing key, invoice #0) | [`0xF40759c1BFe40f712A83940eE492e300817d0e1a`](https://testnet.bscscan.com/address/0xF40759c1BFe40f712A83940eE492e300817d0e1a) |

**Seeded sandbox evidence** (real encrypted amounts — open any tx, BscScan shows only ciphertext handles):

- Deploy MockUSDT: [0x9b676d6a…](https://testnet.bscscan.com/tx/0x9b676d6a9b46a0a95d3936a539440cb4a7e182242b92ec3df15488b22448b67f)
- Deploy SealedInvoiceVault: [0x940e6c23…](https://testnet.bscscan.com/tx/0x940e6c2338e4fc44a7abab5d14ebe612bac771fbd12a8e76fa2a57e497625b52)
- Shield 10,000 mUSDT → encrypted balance: [0x2f57a4f1…](https://testnet.bscscan.com/tx/0x2f57a4f19b35fc7bfc7ff3612261bf7b4c5a4d1268dd33b9372b1496eb606c46)
- Create invoice #0 (amount sealed): [0x688b0a5e…](https://testnet.bscscan.com/tx/0x688b0a5e021feb4704bdfa3b2aba0d6ea4e3ae8c728b28495cde5b62f765b823)
- Create payroll invoice #1 (salary sealed): [0x59449b44…](https://testnet.bscscan.com/tx/0x59449b440ab4c1944a1232774f266f762a5da9ae3ad9424d57666bf6c66ba4f0)
- Create payroll invoice #2 (salary sealed): [0xe11615c2…](https://testnet.bscscan.com/tx/0xe11615c2ab485cc9ce2ac14584906f3ce6f487d8dd8f33dc84b677002a527a41)
- Create open invoice #3 (amount sealed): [0xe8791d81…](https://testnet.bscscan.com/tx/0xe8791d81c38efdf6e4e18ee8c60435a91cac476fdcf498b600e68625f033d377)
- Pay invoice #0: [0x9f3bf2f7…](https://testnet.bscscan.com/tx/0x9f3bf2f75335aa9b631de3a5a4828039706cc1364d0ac9e6bd3716eac9f2ef84)
- Payroll batch: invoices #1 + #2: [0xf4c2a489…](https://testnet.bscscan.com/tx/0xf4c2a489f9cc65bdc3bb2a5a9cdb365f48cd6726c6222456a04e47c6819827b0)
- Grant auditor viewing key (invoice #0 only): [0x29b3e17c…](https://testnet.bscscan.com/tx/0x29b3e17c39ab396f593b5e4169f691ccd4c314281317a2b25745f6015c98e12c)

The sandbox contains: one paid design-services invoice, a two-person payroll batch, and one open consulting invoice. Amounts were 1,200 / 3,100 / 1,800 / 950 mUSDT — none of that is visible on-chain.

## Try the demo (2 minutes)

1. Open https://nauquu.github.io/sealed-invoice/ — seeded invoices load without a wallet.
2. Get free tBNB: [GHOST faucet](https://ghostchain.io/faucet/bnb-testnet/) (0.01/day) or the [official BNB Chain faucet](https://www.bnbchain.org/en/testnet-faucet).
3. Connect wallet (BSC testnet) → faucet 10,000 mUSDT → **Shield** into your encrypted balance.
4. Issue an invoice to any address with a sealed amount, select it, and **Run payroll batch** — or pay it singly.
5. Grant an auditor a viewing key for that invoice; only that auditor (and the parties) can decrypt the amount.

## Tests

```bash
npm install
npm test        # Hardhat + fhEVM mock: 6/6 passing
npm run deploy:bsc   # needs DEPLOYER_PRIVATE_KEY with tBNB
npm run frontend:build
```

Covered: confidential invoice payment, insufficient-balance zero-transfer with encrypted outcome flag, payroll batch, auditor viewing key (incl. non-party rejection), direct confidential pay, double-pay / non-payer / oversized-batch rejection.

## Design notes

- **Branchless FHE everywhere** — no `if` on encrypted values; insufficient funds are indistinguishable from success to outside observers.
- **Selective disclosure by ACL** — viewing keys are fhEVM ACL grants per ciphertext handle, so disclosure is granular by construction, not by policy.
- **ERC-7984-style naming** for the confidential balance surface (`confidentialBalanceOf`, `confidentialPay`).
- MockUSDT is a valueless testnet stand-in; on mainnet the vault wraps a real confidential stablecoin and the contracts deploy unchanged once Zama's BNB mainnet deployment lands.

## License

BSD-3-Clause-Clear (template) / MIT (contracts).
