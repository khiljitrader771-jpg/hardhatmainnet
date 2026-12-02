import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import "dotenv/config";

// Default Hardhat test account #0 pre-funded with 5000000 ETH + 10 ETH gas buffer
const LOCAL_HARDHAT_FUNDED_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const PREFUNDED_BALANCE_WEI = "5000010000000000000000000";

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.28",
    settings: {
      evmVersion: "cancun",
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  defaultNetwork: "hardhat",
  networks: {
    hardhat: {
      chainId: 1,
      accounts: [
        {
          privateKey: LOCAL_HARDHAT_FUNDED_KEY,
          balance: PREFUNDED_BALANCE_WEI,
        },
      ],
      forking:
        process.env.FORK_MAINNET === "true" && process.env.MAINNET_RPC_URL
          ? {
              url: process.env.MAINNET_RPC_URL,
            }
          : undefined,
    },
    localhost: {
      url: "http://127.0.0.1:8545",
      chainId: 1,
    },
    mainnet: {
      url: process.env.MAINNET_RPC_URL || "",
      chainId: 1,
      accounts: process.env.DEPLOYER_PRIVATE_KEY
        ? [process.env.DEPLOYER_PRIVATE_KEY]
        : [],
    },
  },
  etherscan: {
    apiKey: process.env.ETHERSCAN_API_KEY || "",
  },
  sourcify: {
    enabled: true,
  },
};

export default config;
