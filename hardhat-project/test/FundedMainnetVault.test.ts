import { expect } from "chai";
import { ethers } from "hardhat";

describe("FundedMainnetVault", function () {
  const FUNDING_ETH = "5000000";

  it("deploys on Chain ID 1 funded with 5000000 ETH", async function () {
    const [owner] = await ethers.getSigners();
    const network = await ethers.provider.getNetwork();
    expect(network.chainId).to.equal(1n);

    const fundingWei = ethers.parseEther(FUNDING_ETH);
    const Factory = await ethers.getContractFactory("FundedMainnetVault");
    const vault = await Factory.deploy(owner.address, { value: fundingWei });
    await vault.waitForDeployment();

    const vaultAddress = await vault.getAddress();
    const contractBalance = await ethers.provider.getBalance(vaultAddress);

    expect(contractBalance).to.equal(fundingWei);
    expect(await vault.owner()).to.equal(owner.address);
    expect(await vault.deployedChainId()).to.equal(1n);
  });

  it("allows only the owner to withdraw ETH and supports two-step ownership transfer", async function () {
    const [owner, receiver] = await ethers.getSigners();
    const fundingWei = ethers.parseEther(FUNDING_ETH);
    const Factory = await ethers.getContractFactory("FundedMainnetVault");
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
