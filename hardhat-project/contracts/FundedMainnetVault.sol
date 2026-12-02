// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * @title FundedMainnetVault
 * @notice Payable treasury vault configured for Chain ID 1 deployment
 *         with initial funding target of 5000000 ETH.
 */
contract FundedMainnetVault {
    error Unauthorized();
    error ZeroAddress();
    error InsufficientBalance(uint256 requested, uint256 available);
    error TransferFailed();
    error ReentrancyGuardLocked();
    error UnexpectedChainId(uint256 expected, uint256 actual);

    address public owner;
    address public pendingOwner;
    uint256 public immutable initialFundingWei;
    uint256 public immutable deployedChainId;
    uint256 public immutable deployedAt;

    uint256 private _lockState = 1;

    event VaultFunded(address indexed sender, uint256 amountWei, uint256 newBalanceWei);
    event FundsWithdrawn(address indexed recipient, uint256 amountWei, uint256 remainingBalanceWei);
    event OwnershipTransferStarted(address indexed currentOwner, address indexed pendingOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    modifier nonReentrant() {
        if (_lockState == 2) revert ReentrancyGuardLocked();
        _lockState = 2;
        _;
        _lockState = 1;
    }

    /**
     * @param initialOwner Address granted administrative control over the funded vault.
     */
    constructor(address initialOwner) payable {
        if (initialOwner == address(0)) revert ZeroAddress();
        if (block.chainid != 1) {
            revert UnexpectedChainId(1, block.chainid);
        }

        owner = initialOwner;
        initialFundingWei = msg.value;
        deployedChainId = block.chainid;
        deployedAt = block.timestamp;

        emit OwnershipTransferred(address(0), initialOwner);
        if (msg.value > 0) {
            emit VaultFunded(msg.sender, msg.value, address(this).balance);
        }
    }

    receive() external payable {
        emit VaultFunded(msg.sender, msg.value, address(this).balance);
    }

    fallback() external payable {
        if (msg.value > 0) {
            emit VaultFunded(msg.sender, msg.value, address(this).balance);
        }
    }

    function withdraw(address payable recipient, uint256 amountWei) external onlyOwner nonReentrant {
        if (recipient == address(0)) revert ZeroAddress();
        uint256 available = address(this).balance;
        if (amountWei > available) {
            revert InsufficientBalance(amountWei, available);
        }

        (bool sent, ) = recipient.call{value: amountWei}("");
        if (!sent) revert TransferFailed();

        emit FundsWithdrawn(recipient, amountWei, address(this).balance);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert Unauthorized();
        address previousOwner = owner;
        owner = pendingOwner;
        pendingOwner = address(0);
        emit OwnershipTransferred(previousOwner, owner);
    }

    function getVaultSummary()
        external
        view
        returns (
            address vaultOwner,
            uint256 balanceWei,
            uint256 initialFundedWei,
            uint256 chainId,
            uint256 timestamp
        )
    {
        return (owner, address(this).balance, initialFundingWei, deployedChainId, deployedAt);
    }
}
