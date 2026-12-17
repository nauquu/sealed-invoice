# HackQuest submission package — Sealed Invoice (AnomaPay track)

- **Project name:** Sealed Invoice
- **Short intro (≤200 chars):** Confidential B2B invoice & payroll payments on BNB Chain: amounts are FHE ciphertexts, balance checks run under encryption, auditors get per-invoice viewing keys.
- **Track:** AnomaPay (BNB Privacy Hackathon)
- **Codebase:** https://github.com/nauquu/sealed-invoice
- **Live demo:** https://nauquu.github.io/sealed-invoice/
- **Demo video:** docs/demo-video.mp4 (also upload to HackQuest pitch + demo fields)
- **Logo:** docs/logo.png
- **X thread:** docs/x-thread.md (post, then paste post-1 URL)
- **Team intro (≤200 chars):** Built by a solo developer passionate about on-chain privacy. Sealed Invoice brings confidential B2B payments and payroll to BNB Chain with Zama FHE.
- **Tags:** DeFi, Solidity, Web3, Privacy, Payments, Payroll
- **Deployment:** BSC testnet (chain 97). Vault `0xf3192cda4f503f4333fa4f858c28a5880ba36b0c`, MockUSDT `0x9dc71c5c38ae79dda62614cb405703c070ad460b`. Seeded sandbox: paid invoice, payroll batch, open invoice, auditor viewing key — tx evidence in README.
- **Prize wallet:** connect the same wallet used for the first BNB project (user connects in browser; never import keys).

## Long description

Businesses will not run payroll or supplier payments on a public chain while every amount is searchable forever. Sealed Invoice encrypts invoice amounts with Zama FHE on BNB Smart Chain: the vault holds encrypted balances, checks balance ≥ amount entirely under encryption (insufficient funds transfer zero with an encrypted outcome flag — no revert that would leak the comparison), pays many sealed salaries in one payroll batch, and lets payer/payee grant an auditor a viewing key scoped to a single invoice. Accounting references stay public; numbers never do. Live on BSC testnet with a seeded sandbox judges can inspect without a wallet, plus a two-minute hands-on flow with free testnet tokens.
