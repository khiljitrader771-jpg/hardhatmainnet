import { ethers, network, run } from "hardhat";

const EXPECTED_CHAIN_ID = 1n;
const DEFAULT_FUNDING_ETH = "5000000";

async function main() {
  const [deployer] = await ethers.getSigners();
  const net = await ethers.provider.getNetwork();

  if (net.chainId !== EXPECTED_CHAIN_ID) {
    throw new Error(
      `Refusing to deploy: expected Chain ID ${EXPECTED_CHAIN_ID}, got ${net.chainId}`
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
        `Local Hardhat balance topped up for ${deployer.address} to ${fundingEth} ETH + gas buffer.`
      );
    }
  } else {
    const balance = await ethers.provider.getBalance(deployer.address);
    if (balance < fundingWei) {
      throw new Error(
        `Insufficient Mainnet balance on ${deployer.address}: have ${ethers.formatEther(
          balance
        )} ETH, need at least ${fundingEth} ETH + gas.`
      );
    }
  }

  console.log(`Deploying FundedMainnetVault on network "${network.name}" (Chain ID ${net.chainId})...`);
  console.log(`Deployer / Initial Owner: ${deployer.address}`);
  console.log(`Initial Funded Amount: ${fundingEth} ETH (${fundingWei.toString()} wei)`);

  const VaultFactory = await ethers.getContractFactory("FundedMainnetVault");
  const vault = await VaultFactory.deploy(deployer.address, {
    value: fundingWei,
  });

  const deployTx = vault.deploymentTransaction();
  console.log(`Transaction Hash: ${deployTx?.hash}`);

  if (!isLocalHardhat && deployTx) {
    console.log("Waiting for 5 Mainnet block confirmations before Etherscan verification...");
    await deployTx.wait(5);
  } else {
    await vault.waitForDeployment();
  }

  const contractAddress = await vault.getAddress();
  const contractBalance = await ethers.provider.getBalance(contractAddress);

  console.log(`FundedMainnetVault deployed to: ${contractAddress}`);
  console.log(`Contract Balance: ${ethers.formatEther(contractBalance)} ETH`);

  if (!isLocalHardhat) {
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
      console.log(`Verified on Etherscan: https://etherscan.io/address/${contractAddress}#code`);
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
