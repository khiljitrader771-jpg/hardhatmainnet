import { useState } from 'react';
import { BrowserProvider, ContractFactory, formatEther, parseEther } from 'ethers';
import { Check, Copy, ExternalLink, Wallet } from 'lucide-react';
import type { CompileResult } from './CompilerPanel';
import { EtherscanVerifyCard } from './EtherscanVerifyCard';

export interface EnvStatus {
  hasMainnetRpc: boolean;
  hasDeployerKey: boolean;
  hasEtherscanKey: boolean;
  forkMainnet: boolean;
  targetChainId: number;
}

interface DeployPanelProps {
  compileResult: CompileResult | null;
  envStatus: EnvStatus | null;
  fundingEth: string;
  chainId: number;
  contractName: string;
  onCompile: () => void;
}

interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

interface DeployOutcome {
  success: boolean;
  txHash?: string | null;
  contractAddress?: string;
  deployerAddress?: string;
  verificationStatus?: string;
  verificationGuid?: string | null;
  etherscanUrl?: string;
  error?: string;
  missingEnv?: string[];
}

export function DeployPanel({
  compileResult,
  envStatus,
  fundingEth,
  chainId,
  contractName,
  onCompile,
}: DeployPanelProps) {
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [walletBalanceEth, setWalletBalanceEth] = useState<string | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [walletDeploying, setWalletDeploying] = useState(false);
  const [walletOutcome, setWalletOutcome] = useState<DeployOutcome | null>(null);

  const [serverDeploying, setServerDeploying] = useState(false);
  const [serverOutcome, setServerOutcome] = useState<DeployOutcome | null>(null);

  const getEthereum = (): Eip1193Provider | undefined => {
    try {
      return (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
    } catch {
      return undefined;
    }
  };

  const isEmbeddedIframe = (): boolean => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  };

  const copyCommand = async (id: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(id);
      setTimeout(() => setCopiedCmd(null), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const connectWallet = async () => {
    setWalletError(null);
    const eth = getEthereum();
    if (!eth) {
      setWalletError(
        isEmbeddedIframe()
          ? 'Browser wallet extensions are blocked inside cross-origin preview iframes. Open the app URL directly in a standalone browser tab to connect MetaMask, or deploy via Hardhat CLI / Server .env.'
          : 'No EIP-1193 browser wallet detected. Install MetaMask or Rabby, or use the Hardhat CLI scripts.'
      );
      return;
    }

    try {
      const provider = new BrowserProvider(eth);
      await provider.send('eth_requestAccounts', []);
      const signer = await provider.getSigner();
      const address = await signer.getAddress();
      const network = await provider.getNetwork();
      const balance = await provider.getBalance(address);

      setWalletAddress(address);
      setWalletChainId(Number(network.chainId));
      setWalletBalanceEth(formatEther(balance));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to connect wallet.';
      if (msg.includes('cross-origin') || msg.includes('Location')) {
        setWalletError(
          'Your wallet extension threw a cross-origin frame SecurityError inside this embedded iframe. Open the app in a standalone tab to sign with a browser wallet.'
        );
      } else {
        setWalletError(msg);
      }
    }
  };

  const switchToChainIdOne = async () => {
    setWalletError(null);
    const eth = getEthereum();
    if (!eth) return;
    try {
      await eth.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: '0x1' }],
      });
      await connectWallet();
    } catch (err: unknown) {
      setWalletError(
        err instanceof Error ? err.message : 'Unable to switch wallet to Chain ID 1.'
      );
    }
  };

  const deployWithWallet = async () => {
    setWalletError(null);
    setWalletOutcome(null);
    const eth = getEthereum();
    if (!eth || !compileResult?.success || !compileResult.abi || !compileResult.bytecode) {
      return;
    }

    setWalletDeploying(true);
    try {
      const provider = new BrowserProvider(eth);
      const signer = await provider.getSigner();
      const network = await provider.getNetwork();

      if (Number(network.chainId) !== chainId) {
        throw new Error(
          `Wallet is on Chain ID ${network.chainId.toString()}, expected Chain ID ${chainId}.`
        );
      }

      const signerAddress = await signer.getAddress();
      const balanceWei = await provider.getBalance(signerAddress);
      const fundingWei = parseEther(fundingEth || '0');

      if (balanceWei < fundingWei) {
        throw new Error(
          `Wallet balance (${formatEther(
            balanceWei
          )} ETH) is less than the required ${fundingEth} ETH funding value.`
        );
      }

      const factory = new ContractFactory(
        compileResult.abi as ConstructorParameters<typeof ContractFactory>[0],
        compileResult.bytecode,
        signer
      );
      const contract = await factory.deploy(signerAddress, { value: fundingWei });
      const tx = contract.deploymentTransaction();
      await contract.waitForDeployment();
      const address = await contract.getAddress();

      setWalletOutcome({
        success: true,
        contractAddress: address,
        txHash: tx?.hash || null,
        deployerAddress: signerAddress,
        etherscanUrl: `https://etherscan.io/address/${address}#code`,
      });
    } catch (err: unknown) {
      setWalletError(err instanceof Error ? err.message : 'Wallet deployment failed.');
    } finally {
      setWalletDeploying(false);
    }
  };

  const deployViaServer = async () => {
    if (!compileResult?.success) {
      onCompile();
      return;
    }
    setServerDeploying(true);
    setServerOutcome(null);
    try {
      const res = await fetch('/api/mainnet/deploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          abi: compileResult.abi,
          bytecode: compileResult.bytecode,
          standardJsonInput: compileResult.standardJsonInput,
          contractName: compileResult.contractName || contractName,
          compilerVersion: compileResult.compilerVersion,
          fundingEth,
          expectedChainId: chainId,
        }),
      });
      const data = (await res.json()) as DeployOutcome;
      setServerOutcome(data);
    } catch (err: unknown) {
      setServerOutcome({
        success: false,
        error: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setServerDeploying(false);
    }
  };

  const commands = [
    {
      id: 'install',
      label: '1. Install Hardhat dependencies & create .env',
      cmd: 'npm install && cp .env.example .env',
    },
    {
      id: 'test',
      label: `2. Run Chain ID ${chainId} Hardhat test suite (${fundingEth} ETH pre-funded)`,
      cmd: 'npx hardhat test',
    },
    {
      id: 'local',
      label: `3. Execute deploy script on Hardhat local Chain ID ${chainId} network`,
      cmd: 'npx hardhat run scripts/deploy.ts --network hardhat',
    },
    {
      id: 'mainnet',
      label: `4. Auto-deploy & verify on Etherscan Mainnet (Chain ID ${chainId})`,
      cmd: 'npx hardhat run scripts/deploy.ts --network mainnet',
    },
  ];

  const hasAllServerEnv =
    Boolean(envStatus?.hasMainnetRpc) && Boolean(envStatus?.hasDeployerKey);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="pb-4 border-b border-slate-200">
          <h2 className="text-lg font-semibold text-slate-900">
            Hardhat CLI Deployment & Verification Workflow
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Use the downloaded <span className="font-mono">hardhat-project</span>{' '}
            directory. Local <span className="font-mono">hardhat</span> mode pre-funds
            Account #0 with <span className="font-mono tabular-nums">{fundingEth} ETH</span>{' '}
            on Chain ID <span className="font-mono">{chainId}</span>;{' '}
            <span className="font-mono">mainnet</span> mode deploys to Ethereum Mainnet
            and runs <span className="font-mono">verify:verify</span> automatically.
          </p>
        </div>

        <div className="mt-5 space-y-3">
          {commands.map((item) => (
            <div
              key={item.id}
              className="border border-slate-200 rounded-md overflow-hidden"
            >
              <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-700">
                {item.label}
              </div>
              <div className="px-4 py-2.5 bg-slate-900 text-slate-100 flex items-center justify-between gap-4">
                <code className="text-xs font-mono overflow-x-auto whitespace-nowrap">
                  {item.cmd}
                </code>
                <button
                  type="button"
                  onClick={() => copyCommand(item.id, item.cmd)}
                  className="text-slate-300 hover:text-white p-1 shrink-0"
                  aria-label={`Copy command: ${item.cmd}`}
                >
                  {copiedCmd === item.id ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Server Environment Mainnet Deployment
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Executes deployment via server-side{' '}
              <span className="font-mono">/api/mainnet/deploy</span> using environment
              variables defined in <span className="font-mono">.env</span> (never
              exposed in browser).
            </p>

            <div className="mt-4 divide-y divide-slate-200 border border-slate-200 rounded-md text-xs">
              <div className="px-4 py-2.5 flex items-center justify-between">
                <span className="font-mono text-slate-700">MAINNET_RPC_URL</span>
                <span
                  className={
                    envStatus?.hasMainnetRpc
                      ? 'font-medium text-emerald-700'
                      : 'text-slate-500'
                  }
                >
                  {envStatus?.hasMainnetRpc ? 'Configured' : 'Missing in .env'}
                </span>
              </div>
              <div className="px-4 py-2.5 flex items-center justify-between">
                <span className="font-mono text-slate-700">DEPLOYER_PRIVATE_KEY</span>
                <span
                  className={
                    envStatus?.hasDeployerKey
                      ? 'font-medium text-emerald-700'
                      : 'text-slate-500'
                  }
                >
                  {envStatus?.hasDeployerKey ? 'Configured' : 'Missing in .env'}
                </span>
              </div>
              <div className="px-4 py-2.5 flex items-center justify-between">
                <span className="font-mono text-slate-700">ETHERSCAN_API_KEY</span>
                <span
                  className={
                    envStatus?.hasEtherscanKey
                      ? 'font-medium text-emerald-700'
                      : 'text-slate-500'
                  }
                >
                  {envStatus?.hasEtherscanKey ? 'Configured' : 'Optional / Missing'}
                </span>
              </div>
            </div>

            {serverOutcome && (
              <div
                className={`mt-4 p-3.5 rounded-md border text-xs ${
                  serverOutcome.success
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                {serverOutcome.success ? (
                  <div className="space-y-1">
                    <div className="font-semibold">
                      Deployed to Chain ID {chainId}
                    </div>
                    <div className="font-mono break-all">
                      Contract: {serverOutcome.contractAddress}
                    </div>
                    <div className="font-mono break-all">
                      Tx: {serverOutcome.txHash}
                    </div>
                    <div>Etherscan Verify: {serverOutcome.verificationStatus}</div>
                  </div>
                ) : (
                  <div>{serverOutcome.error}</div>
                )}
              </div>
            )}
          </div>

          <div className="mt-5 pt-4 border-t border-slate-200 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              {hasAllServerEnv
                ? 'Server credentials detected'
                : 'Set secrets in .env to enable'}
            </span>
            <button
              type="button"
              onClick={deployViaServer}
              disabled={serverDeploying || !compileResult?.success}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {serverDeploying ? 'Deploying...' : 'Deploy via Server .env'}
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Browser Wallet Signing (Chain ID {chainId})
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Sign a real Chain ID {chainId} deployment transaction using MetaMask or
              any EIP-1193 wallet. Requires{' '}
              <span className="font-mono tabular-nums">{fundingEth} ETH</span> + gas in
              the connected account.
            </p>

            {walletAddress ? (
              <div className="mt-4 divide-y divide-slate-200 border border-slate-200 rounded-md text-xs">
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-500">Connected Account</span>
                  <code className="font-mono text-slate-900 truncate max-w-[220px]">
                    {walletAddress}
                  </code>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-500">Active Chain ID</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono tabular-nums text-slate-900">
                      {walletChainId}
                    </span>
                    {walletChainId !== chainId && (
                      <button
                        type="button"
                        onClick={switchToChainIdOne}
                        className="text-blue-700 hover:underline font-medium"
                      >
                        Switch to {chainId}
                      </button>
                    )}
                  </div>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-500">Live ETH Balance</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    {walletBalanceEth} ETH
                  </span>
                </div>
              </div>
            ) : (
              <div className="mt-4 p-4 border border-dashed border-slate-300 rounded-md text-xs text-slate-600">
                No wallet connected yet. Connect an EIP-1193 wallet to inspect live
                Chain ID {chainId} balance and sign deployment transactions.
              </div>
            )}

            {walletError && (
              <div className="mt-4 p-3.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
                {walletError}
              </div>
            )}

            {walletOutcome?.success && (
              <div className="mt-4 p-3.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900 space-y-1">
                <div className="font-semibold">Transaction Confirmed</div>
                <div className="font-mono break-all">
                  Address: {walletOutcome.contractAddress}
                </div>
                {walletOutcome.etherscanUrl && (
                  <a
                    href={walletOutcome.etherscanUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-800 underline font-medium mt-1"
                  >
                    <span>View on Etherscan</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}
          </div>

          <div className="mt-5 pt-4 border-t border-slate-200 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={connectWallet}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>{walletAddress ? 'Refresh Wallet' : 'Connect Wallet'}</span>
            </button>
            <button
              type="button"
              onClick={deployWithWallet}
              disabled={
                !walletAddress || walletDeploying || !compileResult?.success
              }
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {walletDeploying ? 'Signing...' : `Deploy (${fundingEth} ETH)`}
            </button>
          </div>
        </div>
      </div>

      <EtherscanVerifyCard
        compileResult={compileResult}
        defaultChainId={chainId}
        defaultContractName={contractName}
        hasEtherscanKey={Boolean(envStatus?.hasEtherscanKey)}
      />
    </div>
  );
}
