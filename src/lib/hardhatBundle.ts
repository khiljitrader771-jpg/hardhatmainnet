import { parseEther, formatEther } from 'ethers';

export interface HardhatProjectConfig {
  contractName: string;
  fundingEth: string;
  chainId: number;
  solcVersion: string;
  evmVersion: 'cancun' | 'paris' | 'shanghai';
  optimizerRuns: number;
  autoVerifyEtherscan: boolean;
  forkMainnet: boolean;
}

export interface ProjectFile {
  path: string;
  language: 'solidity' | 'typescript' | 'json' | 'env' | 'markdown';
  content: string;
  description: string;
}

export const DEFAULT_CONFIG: HardhatProjectConfig = {
  contractName: 'FundedMainnetVault',
  fundingEth: '5000000',
  chainId: 1,
  solcVersion: '0.8.28',
  evmVersion: 'cancun',
  optimizerRuns: 200,
  autoVerifyEtherscan: true,
  forkMainnet: false,
};

export function sanitizeContractName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9_]/g, '');
  if (!cleaned || /^[0-9]/.test(cleaned)) {
    return 'FundedMainnetVault';
  }
  return cleaned;
}

export function safeParseEther(ethAmount: string): {
  wei: bigint;
  weiString: string;
  hexWei: string;
  prefundedWeiString: string;
  isValid: boolean;
} {
  try {
    const trimmed = ethAmount.trim() || '0';
    const wei = parseEther(trimmed);
    if (wei < 0n) {
      throw new Error('Negative value');
    }
    const gasBuffer = parseEther('10');
    const prefunded = wei + gasBuffer;
    return {
      wei,
      weiString: wei.toString(),
      hexWei: '0x' + wei.toString(16),
      prefundedWeiString: prefunded.toString(),
      isValid: true,
    };
  } catch {
    const fallback = parseEther('5000000');
    const prefunded = fallback + parseEther('10');
    return {
      wei: fallback,
      weiString: fallback.toString(),
      hexWei: '0x' + fallback.toString(16),
      prefundedWeiString: prefunded.toString(),
      isValid: false,
    };
  }
}

export function formatWeiHuman(wei: bigint): string {
  return formatEther(wei);
}

export function generateSolidityContract(config: HardhatProjectConfig): string {
  const name = sanitizeContractName(config.contractName);
  return `// SPDX-License-Identifier: MIT
pragma solidity ^${config.solcVersion};

/**
 * @title ${name}
 * @notice Payable treasury vault configured for Chain ID ${config.chainId} deployment
 *         with initial funding target of ${config.fundingEth} ETH.
 */
contract ${name} {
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
        if (block.chainid != ${config.chainId}) {
            revert UnexpectedChainId(${config.chainId}, block.chainid);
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
`;
}

export function generateHardhatConfig(config: HardhatProjectConfig): string {
  const { prefundedWeiString } = safeParseEther(config.fundingEth);
  const forkingBlock = config.forkMainnet
    ? `      forking: process.env.MAINNET_RPC_URL
        ? {
            url: process.env.MAINNET_RPC_URL,
          }
        : undefined,`
    : `      // Set FORK_MAINNET=true in .env to fork live Ethereum Mainnet state
      forking:
        process.env.FORK_MAINNET === "true" && process.env.MAINNET_RPC_URL
          ? {
              url: process.env.MAINNET_RPC_URL,
            }
          : undefined,`;

  return `import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import "dotenv/config";

// Default Hardhat test account #0 pre-funded with ${config.fundingEth} ETH + 10 ETH gas buffer
const LOCAL_HARDHAT_FUNDED_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const PREFUNDED_BALANCE_WEI = "${prefundedWeiString}";

const config: HardhatUserConfig = {
  solidity: {
    version: "${config.solcVersion}",
    settings: {
      evmVersion: "${config.evmVersion}",
      optimizer: {
        enabled: true,
        runs: ${config.optimizerRuns},
      },
    },
  },
  defaultNetwork: "hardhat",
  networks: {
    hardhat: {
      chainId: ${config.chainId},
      accounts: [
        {
          privateKey: LOCAL_HARDHAT_FUNDED_KEY,
          balance: PREFUNDED_BALANCE_WEI,
        },
      ],
${forkingBlock}
    },
    localhost: {
      url: "http://127.0.0.1:8545",
      chainId: ${config.chainId},
    },
    mainnet: {
      url: process.env.MAINNET_RPC_URL || "",
      chainId: ${config.chainId},
      accounts: process.env.DEPLOYER_PRIVATE_KEY
        ? [process.env.DEPLOYER_PRIVATE_KEY]
        : [],
    },
  },
  etherscan: {
    apiKey: process.env.ETHERSCAN_API_KEY || "",
  },
  sourcify: {
    enabled: ${config.autoVerifyEtherscan ? 'true' : 'false'},
  },
};

export default config;
`;
}

export function generateDeployScript(config: HardhatProjectConfig): string {
  const name = sanitizeContractName(config.contractName);
  return `import { ethers, network, run } from "hardhat";

const EXPECTED_CHAIN_ID = ${config.chainId}n;
const DEFAULT_FUNDING_ETH = "${config.fundingEth}";

async function main() {
  const [deployer] = await ethers.getSigners();
  const net = await ethers.provider.getNetwork();

  if (net.chainId !== EXPECTED_CHAIN_ID) {
    throw new Error(
      \`Refusing to deploy: expected Chain ID \${EXPECTED_CHAIN_ID}, got \${net.chainId}\`
    );
  }

  const fundingEth = process.env.FUNDING_AMOUNT_ETH || DEFAULT_FUNDING_ETH;
  const fundingWei = ethers.parseEther(fundingEth);
  const gasBufferWei = ethers.parseEther("5");
  const isLocalHardhat = network.name === "hardhat" || network.name === "localhost";

  if (isLocalHardhat) {
    const currentBalance = await ethers.provider.getBalance(deployer.address);
    if (currentBalance < fundingWei + gasBufferWei) {
      const targetHexBalance =
        "0x" + (fundingWei + ethers.parseEther("10")).toString(16);
      await network.provider.send("hardhat_setBalance", [
        deployer.address,
        targetHexBalance,
      ]);
      console.log(
        \`Local Hardhat balance topped up for \${deployer.address} to \${fundingEth} ETH + gas buffer.\`
      );
    }
  } else {
    const balance = await ethers.provider.getBalance(deployer.address);
    if (balance < fundingWei) {
      throw new Error(
        \`Insufficient Mainnet balance on \${deployer.address}: have \${ethers.formatEther(
          balance
        )} ETH, need at least \${fundingEth} ETH + gas.\`
      );
    }
  }

  console.log(\`Deploying ${name} on network "\${network.name}" (Chain ID \${net.chainId})...\`);
  console.log(\`Deployer / Initial Owner: \${deployer.address}\`);
  console.log(\`Initial Funded Amount: \${fundingEth} ETH (\${fundingWei.toString()} wei)\`);

  const VaultFactory = await ethers.getContractFactory("${name}");
  const vault = await VaultFactory.deploy(deployer.address, {
    value: fundingWei,
  });

  const deployTx = vault.deploymentTransaction();
  console.log(\`Transaction Hash: \${deployTx?.hash}\`);

  if (!isLocalHardhat && deployTx) {
    console.log("Waiting for 5 Mainnet block confirmations before Etherscan verification...");
    await deployTx.wait(5);
  } else {
    await vault.waitForDeployment();
  }

  const contractAddress = await vault.getAddress();
  const contractBalance = await ethers.provider.getBalance(contractAddress);

  console.log(\`${name} deployed to: \${contractAddress}\`);
  console.log(\`Contract Balance: \${ethers.formatEther(contractBalance)} ETH\`);

  const shouldVerify = ${config.autoVerifyEtherscan ? 'true' : 'false'};
  if (shouldVerify && !isLocalHardhat) {
    if (!process.env.ETHERSCAN_API_KEY) {
      console.warn("Skipping Etherscan verification: ETHERSCAN_API_KEY is not set.");
      return;
    }
    console.log("Submitting contract source for Etherscan Mainnet verification...");
    try {
      await run("verify:verify", {
        address: contractAddress,
        constructorArguments: [deployer.address],
      });
      console.log(\`Verified on Etherscan: https://etherscan.io/address/\${contractAddress}#code\`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.toLowerCase().includes("already verified")) {
        console.log("Contract source is already verified on Etherscan.");
      } else {
        throw err;
      }
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
`;
}

export function generateTestFile(config: HardhatProjectConfig): string {
  const name = sanitizeContractName(config.contractName);
  return `import { expect } from "chai";
import { ethers } from "hardhat";

describe("${name}", function () {
  const FUNDING_ETH = "${config.fundingEth}";

  it("deploys on Chain ID ${config.chainId} funded with ${config.fundingEth} ETH", async function () {
    const [owner] = await ethers.getSigners();
    const network = await ethers.provider.getNetwork();
    expect(network.chainId).to.equal(${config.chainId}n);

    const fundingWei = ethers.parseEther(FUNDING_ETH);
    const Factory = await ethers.getContractFactory("${name}");
    const vault = await Factory.deploy(owner.address, { value: fundingWei });
    await vault.waitForDeployment();

    const vaultAddress = await vault.getAddress();
    const contractBalance = await ethers.provider.getBalance(vaultAddress);

    expect(contractBalance).to.equal(fundingWei);
    expect(await vault.owner()).to.equal(owner.address);
    expect(await vault.deployedChainId()).to.equal(${config.chainId}n);
  });

  it("allows only the owner to withdraw ETH and supports two-step ownership transfer", async function () {
    const [owner, receiver] = await ethers.getSigners();
    const fundingWei = ethers.parseEther(FUNDING_ETH);
    const Factory = await ethers.getContractFactory("${name}");
    const vault = await Factory.deploy(owner.address, { value: fundingWei });
    await vault.waitForDeployment();

    const withdrawAmount = ethers.parseEther("100");
    await expect(
      vault.connect(receiver).withdraw(receiver.address, withdrawAmount)
    ).to.be.revertedWithCustomError(vault, "Unauthorized");

    await expect(vault.withdraw(receiver.address, withdrawAmount))
      .to.emit(vault, "FundsWithdrawn")
      .withArgs(receiver.address, withdrawAmount, fundingWei - withdrawAmount);

    await vault.transferOwnership(receiver.address);
    await vault.connect(receiver).acceptOwnership();
    expect(await vault.owner()).to.equal(receiver.address);
  });
});
`;
}

export function generateHardhatPackageJson(config: HardhatProjectConfig): string {
  const slug = sanitizeContractName(config.contractName)
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .toLowerCase();

  return JSON.stringify(
    {
      name: slug,
      version: '1.0.0',
      private: true,
      scripts: {
        compile: 'npx hardhat compile',
        test: 'npx hardhat test',
        'deploy:local': 'npx hardhat run scripts/deploy.ts --network hardhat',
        'deploy:mainnet': 'npx hardhat run scripts/deploy.ts --network mainnet',
        'verify:mainnet': 'npx hardhat verify --network mainnet',
      },
      devDependencies: {
        '@nomicfoundation/hardhat-toolbox': '^5.0.0',
        dotenv: '^16.4.7',
        hardhat: '^2.22.17',
        typescript: '^5.7.2',
      },
    },
    null,
    2
  );
}

export function generateHardhatTsConfig(): string {
  return JSON.stringify(
    {
      compilerOptions: {
        target: 'es2022',
        module: 'commonjs',
        esModuleInterop: true,
        forceConsistentCasingInFileNames: true,
        strict: true,
        skipLibCheck: true,
        resolveJsonModule: true,
      },
    },
    null,
    2
  );
}

export function generateHardhatEnvExample(config: HardhatProjectConfig): string {
  return `# Ethereum Mainnet (Chain ID ${config.chainId}) RPC URL
MAINNET_RPC_URL="https://eth-mainnet.g.alchemy.com/v2/YOUR_API_KEY"

# Deployer Private Key (must hold >= ${config.fundingEth} ETH + gas on live Mainnet)
DEPLOYER_PRIVATE_KEY="0xYOUR_MAINNET_DEPLOYER_PRIVATE_KEY"

# Etherscan API key for automatic verification
ETHERSCAN_API_KEY="YOUR_ETHERSCAN_API_KEY"

# Optional override for funded amount in ETH
FUNDING_AMOUNT_ETH="${config.fundingEth}"

# Set to true to fork live Ethereum Mainnet inside Hardhat
FORK_MAINNET="${config.forkMainnet ? 'true' : 'false'}"
`;
}

export function generateHardhatReadme(config: HardhatProjectConfig): string {
  const name = sanitizeContractName(config.contractName);
  return `# ${name} (Hardhat Mainnet Project)

## Configuration
- Target Chain ID: \`${config.chainId}\` (Ethereum Mainnet / Hardhat Mainnet Fork)
- Initial Contract Funding: \`${config.fundingEth} ETH\`
- Solidity Compiler: \`${config.solcVersion}\` (\`${config.evmVersion}\` EVM, optimizer ${config.optimizerRuns} runs)
- Etherscan Auto-Verify: \`${config.autoVerifyEtherscan ? 'Enabled' : 'Disabled'}\`

## Quick Start
\`\`\`bash
npm install
cp .env.example .env

# 1. Compile and run local Chain ID ${config.chainId} test suite with ${config.fundingEth} ETH pre-funded
npx hardhat test

# 2. Run deployment script against Hardhat local network (Chain ID ${config.chainId}, ${config.fundingEth} ETH funded)
npx hardhat run scripts/deploy.ts --network hardhat

# 3. Deploy to Ethereum Mainnet (Chain ID ${config.chainId}) & auto-verify on Etherscan
# Requires MAINNET_RPC_URL, DEPLOYER_PRIVATE_KEY (with >= ${config.fundingEth} ETH + gas), and ETHERSCAN_API_KEY in .env
npx hardhat run scripts/deploy.ts --network mainnet
\`\`\`
`;
}

export function buildHardhatProjectFiles(config: HardhatProjectConfig): ProjectFile[] {
  const name = sanitizeContractName(config.contractName);
  return [
    {
      path: `contracts/${name}.sol`,
      language: 'solidity',
      description: 'Payable treasury vault with Chain ID guard, reentrancy lock, and two-step ownership.',
      content: generateSolidityContract(config),
    },
    {
      path: 'hardhat.config.ts',
      language: 'typescript',
      description: 'Hardhat configuration with Chain ID 1 pre-funded local network, Mainnet RPC, and Etherscan verify.',
      content: generateHardhatConfig(config),
    },
    {
      path: 'scripts/deploy.ts',
      language: 'typescript',
      description: 'Deployment script with automatic Hardhat balance top-up and Etherscan Mainnet verification.',
      content: generateDeployScript(config),
    },
    {
      path: `test/${name}.test.ts`,
      language: 'typescript',
      description: 'Automated Hardhat Chai tests verifying Chain ID 1, initial ETH balance, and withdrawals.',
      content: generateTestFile(config),
    },
    {
      path: '.env.example',
      language: 'env',
      description: 'Environment template for Mainnet RPC, deployer private key, and Etherscan API key.',
      content: generateHardhatEnvExample(config),
    },
    {
      path: 'package.json',
      language: 'json',
      description: 'Hardhat project manifest and npm scripts.',
      content: generateHardhatPackageJson(config),
    },
    {
      path: 'tsconfig.json',
      language: 'json',
      description: 'TypeScript configuration for Hardhat scripts and tests.',
      content: generateHardhatTsConfig(),
    },
    {
      path: 'README.md',
      language: 'markdown',
      description: 'Setup and deployment instructions for local Hardhat and Ethereum Mainnet.',
      content: generateHardhatReadme(config),
    },
  ];
}
