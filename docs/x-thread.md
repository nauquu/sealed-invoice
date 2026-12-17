# X thread draft — Sealed Invoice (post as @tttttq8wo, reply-chain)

**Post 1**
Pay suppliers and salaries on-chain without publishing how much. 🧾🔒

Sealed Invoice: confidential B2B payments & payroll on @BNBCHAIN, amounts encrypted with @zama FHE.

Live demo: https://nauquu.github.io/sealed-invoice/
#BNBPrivacyHackathon

**Post 2**
The problem: on a public chain, every invoice payment is searchable forever — supplier pricing, contractor rates, every salary.

Businesses won't move payroll on-chain while amounts are public. So we sealed the amounts.

**Post 3**
How it works:
1. Shield stablecoins into an encrypted balance
2. Issue an invoice — amount is an FHE ciphertext
3. Pay singly, or run a whole payroll batch in one tx
4. BscScan shows ciphertext handles, never numbers

**Post 4**
The vault checks balance ≥ amount entirely under encryption.

Insufficient funds transfer exactly zero and record an encrypted outcome flag. No revert — a revert would leak the comparison result. Branchless FHE, end to end.

**Post 5**
Privacy ≠ no audit.

Payer or payee grants an auditor a viewing key for ONE invoice. That auditor decrypts that amount and outcome. Everything else stays sealed.

Code: https://github.com/nauquu/sealed-invoice
Built for the AnomaPay track. @BNBCHAIN @zama
