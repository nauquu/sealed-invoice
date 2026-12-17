// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {MockUSDT} from "./MockUSDT.sol";

/// @title SealedInvoiceVault — confidential B2B invoice & payroll payments
/// @notice Companies shield stablecoins into an encrypted balance, issue
///         invoices whose amounts are FHE ciphertexts, and pay them (singly
///         or as a payroll batch) without the amount ever appearing on-chain.
///         The contract checks balance >= amount entirely under encryption:
///         if funds are insufficient the transferred amount is silently 0
///         (branchless FHE.select, no revert on an encrypted condition) and
///         an encrypted success flag records the outcome for the parties.
/// @dev Selective disclosure ("viewing key"): the payer or payee of an
///      invoice can grant any auditor address decryption access to that
///      invoice's amount and payment outcome — and only that invoice.
///      Everyone else, including block explorers, sees ciphertext handles.
contract SealedInvoiceVault is ZamaBscConfig {
    string public name = "Sealed Invoice Vault";
    string public symbol = "sINV";
    uint8 public decimals = 0;

    MockUSDT public immutable underlying;

    enum InvoiceStatus {
        Open,
        PaymentSubmitted,
        Cancelled
    }

    struct Invoice {
        address payer;
        address payee;
        string reference_; // e.g. "INV-2026-0042 · December payroll"
        uint64 dueDate;
        InvoiceStatus status;
        euint64 amount; // encrypted
        ebool paidInFull; // encrypted outcome of the payment attempt
        bool hasOutcome;
    }

    Invoice[] private _invoices;
    mapping(address => euint64) private _balances;

    uint256 public constant MAX_BATCH = 20;

    event Shielded(address indexed account, uint64 amount);
    event InvoiceCreated(uint256 indexed id, address indexed payer, address indexed payee, string reference_, uint64 dueDate);
    event InvoicePaymentSubmitted(uint256 indexed id, address indexed payer, address indexed payee);
    event PayrollBatchSubmitted(address indexed payer, uint256 count);
    event InvoiceCancelled(uint256 indexed id);
    event ViewingKeyGranted(uint256 indexed id, address indexed auditor);
    event ConfidentialTransfer(address indexed from, address indexed to, euint64 amount);

    error ZeroAmount();
    error NotPayer();
    error NotParty();
    error InvoiceNotOpen();
    error BadBatch();
    error ZeroAddress();

    constructor(MockUSDT _underlying) {
        underlying = _underlying;
    }

    // ------------------------------------------------------------------
    // Shielding & confidential balances
    // ------------------------------------------------------------------

    /// @notice Shield plain mUSDT into an encrypted vault balance. The shield
    ///         step is public (as with any wrapping); every payment after it
    ///         stays encrypted.
    function shield(uint64 amount) external {
        if (amount == 0) revert ZeroAmount();
        underlying.transferFrom(msg.sender, address(this), amount);
        _balances[msg.sender] = _addTo(_balances[msg.sender], FHE.asEuint64(amount));
        FHE.allowThis(_balances[msg.sender]);
        FHE.allow(_balances[msg.sender], msg.sender);
        emit Shielded(msg.sender, amount);
    }

    function confidentialBalanceOf(address account) external view returns (euint64) {
        return _balances[account];
    }

    /// @notice Direct confidential payment of an encrypted amount.
    ///         Returns the amount actually transferred (0 if balance < amount).
    function confidentialPay(address to, externalEuint64 encryptedAmount, bytes calldata inputProof)
        external
        returns (euint64 transferred)
    {
        if (to == address(0)) revert ZeroAddress();
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);
        (transferred, ) = _pay(msg.sender, to, amount);
        emit ConfidentialTransfer(msg.sender, to, transferred);
    }

    // ------------------------------------------------------------------
    // Invoices
    // ------------------------------------------------------------------

    /// @notice Issue an invoice with an encrypted amount. Only payer and
    ///         payee can decrypt the amount (plus auditors they grant).
    function createInvoice(
        address payee,
        string calldata reference_,
        uint64 dueDate,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) external returns (uint256 id) {
        if (payee == address(0)) revert ZeroAddress();
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);
        FHE.allowThis(amount);
        FHE.allow(amount, msg.sender);
        FHE.allow(amount, payee);
        id = _invoices.length;
        _invoices.push(
            Invoice({
                payer: msg.sender,
                payee: payee,
                reference_: reference_,
                dueDate: dueDate,
                status: InvoiceStatus.Open,
                amount: amount,
                paidInFull: FHE.asEbool(false),
                hasOutcome: false
            })
        );
        emit InvoiceCreated(id, msg.sender, payee, reference_, dueDate);
    }

    /// @notice Pay an open invoice from your encrypted balance. The
    ///         balance >= amount check runs under FHE; insufficient funds
    ///         transfer 0 and record an encrypted "not paid in full" outcome
    ///         instead of reverting (which would leak the comparison).
    function payInvoice(uint256 id) public {
        Invoice storage inv = _invoices[id];
        if (inv.payer != msg.sender) revert NotPayer();
        if (inv.status != InvoiceStatus.Open) revert InvoiceNotOpen();
        (, ebool ok) = _pay(inv.payer, inv.payee, inv.amount);
        inv.paidInFull = ok;
        inv.hasOutcome = true;
        inv.status = InvoiceStatus.PaymentSubmitted;
        FHE.allowThis(inv.paidInFull);
        FHE.allow(inv.paidInFull, inv.payer);
        FHE.allow(inv.paidInFull, inv.payee);
        emit InvoicePaymentSubmitted(id, inv.payer, inv.payee);
    }

    /// @notice Payroll run: pay many invoices in one transaction. Each
    ///         salary amount stays encrypted; each is independently checked
    ///         against the remaining encrypted balance.
    function payPayrollBatch(uint256[] calldata ids) external {
        if (ids.length == 0 || ids.length > MAX_BATCH) revert BadBatch();
        for (uint256 i = 0; i < ids.length; i++) {
            payInvoice(ids[i]);
        }
        emit PayrollBatchSubmitted(msg.sender, ids.length);
    }

    function cancelInvoice(uint256 id) external {
        Invoice storage inv = _invoices[id];
        if (inv.payer != msg.sender) revert NotPayer();
        if (inv.status != InvoiceStatus.Open) revert InvoiceNotOpen();
        inv.status = InvoiceStatus.Cancelled;
        emit InvoiceCancelled(id);
    }

    // ------------------------------------------------------------------
    // Selective disclosure (viewing key)
    // ------------------------------------------------------------------

    /// @notice Grant an auditor decryption access to ONE invoice's amount
    ///         and payment outcome. Other invoices and balances stay sealed.
    function grantViewingKey(uint256 id, address auditor) external {
        Invoice storage inv = _invoices[id];
        if (msg.sender != inv.payer && msg.sender != inv.payee) revert NotParty();
        if (auditor == address(0)) revert ZeroAddress();
        FHE.allow(inv.amount, auditor);
        if (inv.hasOutcome) FHE.allow(inv.paidInFull, auditor);
        emit ViewingKeyGranted(id, auditor);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    function invoiceCount() external view returns (uint256) {
        return _invoices.length;
    }

    function getInvoice(uint256 id)
        external
        view
        returns (
            address payer,
            address payee,
            string memory reference_,
            uint64 dueDate,
            InvoiceStatus status,
            euint64 amount,
            ebool paidInFull,
            bool hasOutcome
        )
    {
        Invoice storage inv = _invoices[id];
        return (inv.payer, inv.payee, inv.reference_, inv.dueDate, inv.status, inv.amount, inv.paidInFull, inv.hasOutcome);
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    function _pay(address from, address to, euint64 amount) internal returns (euint64 transferred, ebool paidInFull) {
        euint64 fromBalance = _balances[from];
        if (!FHE.isInitialized(fromBalance)) fromBalance = FHE.asEuint64(0);
        paidInFull = FHE.le(amount, fromBalance); // encrypted balance >= amount
        transferred = FHE.select(paidInFull, amount, FHE.asEuint64(0));

        _balances[from] = FHE.sub(fromBalance, transferred);
        FHE.allowThis(_balances[from]);
        FHE.allow(_balances[from], from);

        _balances[to] = _addTo(_balances[to], transferred);
        FHE.allowThis(_balances[to]);
        FHE.allow(_balances[to], to);

        FHE.allowThis(transferred);
        FHE.allow(transferred, from);
        FHE.allow(transferred, to);
    }

    function _addTo(euint64 current, euint64 delta) internal returns (euint64) {
        if (!FHE.isInitialized(current)) return delta;
        return FHE.add(current, delta);
    }
}
