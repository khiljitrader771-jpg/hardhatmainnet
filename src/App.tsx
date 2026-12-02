import { useCallback, useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import { ArrowRight, Check, Copy, Download } from 'lucide-react';
import {
  DEFAULT_CONFIG,
  buildHardhatProjectFiles,
  safeParseEther,
  sanitizeContractName,
  type HardhatProjectConfig,
} from './lib/hardhatBundle';
import { CodeViewer } from './components/CodeViewer';
import { CompilerPanel, type CompileResult } from './components/CompilerPanel';
import { DeployPanel, type EnvStatus } from './components/DeployPanel';

type ActiveTab = 'overview' | 'files' | 'compiler' | 'deploy';

export default function App() {
  const [config, setConfig] = useState<HardhatProjectConfig>(DEFAULT_CONFIG);
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [selectedFilePath, setSelectedFilePath] = useState<string>(
    `contracts/${DEFAULT_CONFIG.contractName}.sol`
  );
  const [customSolidity, setCustomSolidity] = useState<string | null>(null);
  const [compileResult, setCompileResult] = useState<CompileResult | null>(null);
  const [isCompiling, setIsCompiling] = useState(false);
  const [envStatus, setEnvStatus] = useState<EnvStatus | null>(null);
  const [isZipping, setIsZipping] = useState(false);
  const [copiedQuickCmd, setCopiedQuickCmd] = useState(false);

  const files = useMemo(() => buildHardhatProjectFiles(config), [config]);
  const solidityFile = files[0];
  const activeSoliditySource =
    customSolidity !== null ? customSolidity : solidityFile.content;
  const parsedEth = useMemo(
    () => safeParseEther(config.fundingEth),
    [config.fundingEth]
  );

  const runCompile = useCallback(async () => {
    setIsCompiling(true);
    try {
      const res = await fetch('/api/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceCode: activeSoliditySource,
          contractName: sanitizeContractName(config.contractName),
          evmVersion: config.evmVersion,
          optimizerRuns: config.optimizerRuns,
        }),
      });
      const data = (await res.json()) as CompileResult;
      setCompileResult(data);
    } catch (err: unknown) {
      setCompileResult({
        success: false,
        error: err instanceof Error ? err.message : 'Compiler request failed.',
      });
    } finally {
      setIsCompiling(false);
    }
  }, [
    activeSoliditySource,
    config.contractName,
    config.evmVersion,
    config.optimizerRuns,
  ]);

  useEffect(() => {
    runCompile();
  }, [runCompile]);

  useEffect(() => {
    const fetchEnv = async () => {
      try {
        const res = await fetch('/api/env-status');
        if (res.ok) {
          const data = (await res.json()) as EnvStatus;
          setEnvStatus(data);
        }
      } catch {
        // Ignore network error on initial check
      }
    };
    fetchEnv();
  }, []);

  const handleContractNameChange = (value: string) => {
    const previousSolPath = `contracts/${sanitizeContractName(config.contractName)}.sol`;
    const nextName = value;
    const nextSolPath = `contracts/${sanitizeContractName(nextName)}.sol`;
    setConfig((prev) => ({ ...prev, contractName: nextName }));
    if (selectedFilePath === previousSolPath) {
      setSelectedFilePath(nextSolPath);
    }
  };

  const handleDownloadZip = async () => {
    setIsZipping(true);
    try {
      const zip = new JSZip();
      const rootFolder = zip.folder('hardhat-project');
      if (!rootFolder) return;

      files.forEach((file) => {
        const content =
          file.language === 'solidity' && customSolidity !== null
            ? customSolidity
            : file.content;
        rootFolder.file(file.path, content);
      });

      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${sanitizeContractName(config.contractName)}-hardhat.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setIsZipping(false);
    }
  };

  const handleCopyQuickStart = async () => {
    const cmd = 'npx hardhat run scripts/deploy.ts --network mainnet';
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedQuickCmd(true);
      setTimeout(() => setCopiedQuickCmd(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'files', label: 'Project Files' },
    { id: 'compiler', label: 'Compiler & ABI' },
    { id: 'deploy', label: 'Deploy & Verify' },
  ];

  const cleanName = sanitizeContractName(config.contractName);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="bg-white border-b border-slate-200 px-6 lg:px-8 h-16 flex items-center justify-between gap-8 sticky top-0 z-20">
        <a
          href="#overview"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('overview');
          }}
          className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          Hardhat Mainnet Studio
        </a>

        <nav aria-label="Primary sections" className="hidden md:flex items-center gap-7">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`py-5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  isActive
                    ? 'border-blue-700 text-slate-900'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={handleDownloadZip}
            disabled={isZipping}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isZipping ? 'Packaging...' : 'Download .zip'}</span>
          </button>
        </div>
      </header>

      <div className="md:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-2 overflow-x-auto">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
              activeTab === item.id
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="flex-1 flex flex-col lg:flex-row max-w-[1440px] w-full mx-auto">
        <aside className="w-full lg:w-[272px] shrink-0 bg-white lg:border-r border-b lg:border-b-0 border-slate-200 p-6 space-y-6">
          <div>
            <h2 className="text-xs font-semibold text-slate-900 tracking-wide">
              Contract Parameters
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Updates Solidity source, Hardhat config, and deploy scripts.
            </p>
          </div>

          <div className="space-y-4">
            <div>
              <label
                htmlFor="cfg-contract-name"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Contract Name
              </label>
              <input
                id="cfg-contract-name"
                type="text"
                value={config.contractName}
                onChange={(e) => handleContractNameChange(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label
                htmlFor="cfg-funding-eth"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Funded Amount (ETH)
              </label>
              <input
                id="cfg-funding-eth"
                type="text"
                value={config.fundingEth}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, fundingEth: e.target.value }))
                }
                className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <div className="mt-1.5 text-[11px] font-mono tabular-nums text-slate-500 break-all">
                {parsedEth.isValid
                  ? `${parsedEth.weiString} wei`
                  : 'Invalid ETH amount — using 5000000 ETH'}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="cfg-chain-id"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Chain ID
                </label>
                <input
                  id="cfg-chain-id"
                  type="number"
                  min={1}
                  value={config.chainId}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      chainId: Math.max(1, Number(e.target.value) || 1),
                    }))
                  }
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label
                  htmlFor="cfg-runs"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Optimizer Runs
                </label>
                <input
                  id="cfg-runs"
                  type="number"
                  min={1}
                  value={config.optimizerRuns}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      optimizerRuns: Math.max(1, Number(e.target.value) || 200),
                    }))
                  }
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="cfg-evm"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                EVM Target
              </label>
              <select
                id="cfg-evm"
                value={config.evmVersion}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    evmVersion: e.target.value as HardhatProjectConfig['evmVersion'],
                  }))
                }
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="cancun">cancun</option>
                <option value="shanghai">shanghai</option>
                <option value="paris">paris</option>
              </select>
            </div>

            <div className="pt-2 space-y-3 border-t border-slate-200">
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-xs text-slate-700">Etherscan Auto-Verify</span>
                <input
                  type="checkbox"
                  checked={config.autoVerifyEtherscan}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      autoVerifyEtherscan: e.target.checked,
                    }))
                  }
                  className="h-4 w-4 accent-blue-700 rounded"
                />
              </label>
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-xs text-slate-700">Hardhat Mainnet Fork</span>
                <input
                  type="checkbox"
                  checked={config.forkMainnet}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      forkMainnet: e.target.checked,
                    }))
                  }
                  className="h-4 w-4 accent-blue-700 rounded"
                />
              </label>
            </div>
          </div>

          <div className="pt-5 border-t border-slate-200 space-y-2.5">
            <div className="text-xs font-semibold text-slate-900">
              Server Environment (.env)
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-slate-600 truncate">MAINNET_RPC_URL</span>
                <span
                  className={
                    envStatus?.hasMainnetRpc
                      ? 'text-emerald-700 font-medium shrink-0'
                      : 'text-slate-500 shrink-0'
                  }
                >
                  {envStatus?.hasMainnetRpc ? 'Configured' : 'Not set'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-slate-600 truncate">
                  DEPLOYER_PRIVATE_KEY
                </span>
                <span
                  className={
                    envStatus?.hasDeployerKey
                      ? 'text-emerald-700 font-medium shrink-0'
                      : 'text-slate-500 shrink-0'
                  }
                >
                  {envStatus?.hasDeployerKey ? 'Configured' : 'Not set'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-slate-600 truncate">
                  ETHERSCAN_API_KEY
                </span>
                <span
                  className={
                    envStatus?.hasEtherscanKey
                      ? 'text-emerald-700 font-medium shrink-0'
                      : 'text-slate-500 shrink-0'
                  }
                >
                  {envStatus?.hasEtherscanKey ? 'Configured' : 'Not set'}
                </span>
              </div>
            </div>
          </div>
        </aside>

        <main className="flex-1 min-w-0 p-6 lg:p-8 space-y-6">
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <section className="bg-white border border-slate-200 rounded-lg p-6 lg:p-8">
                <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-6">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span>Solidity {config.solcVersion}</span>
                      <span aria-hidden="true">·</span>
                      <span>Chain ID {config.chainId}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {Number(config.fundingEth || 0).toLocaleString()} ETH Target
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {config.autoVerifyEtherscan
                          ? 'Etherscan Auto-Verify'
                          : 'Manual Verification'}
                      </span>
                    </div>
                    <h1 className="mt-2 text-2xl lg:text-3xl font-bold tracking-tight text-slate-900 max-w-2xl [text-wrap:balance]">
                      {cleanName} Hardhat &amp; Mainnet Deployment Workspace
                    </h1>
                    <p className="mt-2 text-sm text-slate-600 max-w-2xl leading-relaxed">
                      Complete Hardhat TypeScript setup featuring a payable treasury
                      vault, Chain ID {config.chainId} enforcement, pre-funded{' '}
                      <span className="font-mono tabular-nums">{config.fundingEth} ETH</span>{' '}
                      local simulation, and automated Etherscan source verification.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveTab('files')}
                      className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      Inspect Project Files
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('deploy')}
                      className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <span>Deploy &amp; Verify</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-8 pt-6 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-6">
                  <div>
                    <div className="text-xs text-slate-500">Initial Funding</div>
                    <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
                      {Number(config.fundingEth || 0).toLocaleString()} ETH
                    </div>
                    <div className="mt-0.5 text-xs font-mono text-slate-500 truncate">
                      {parsedEth.hexWei}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs text-slate-500">Target Network</div>
                    <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
                      Chain ID {config.chainId}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {config.chainId === 1
                        ? 'Ethereum Mainnet / Hardhat Fork'
                        : 'Custom EVM Network'}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs text-slate-500">Compiled Bytecode</div>
                    <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
                      {compileResult?.success
                        ? `${(compileResult.runtimeBytes || 0).toLocaleString()} B`
                        : isCompiling
                          ? 'Compiling...'
                          : 'Error'}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
                      Limit 24,576 B (EIP-170)
                    </div>
                  </div>

                  <div>
                    <div className="text-xs text-slate-500">Est. Creation Gas</div>
                    <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
                      {compileResult?.success
                        ? (
                            compileResult.gasSummary?.estimatedTotalGas || 0
                          ).toLocaleString()
                        : '—'}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {config.evmVersion} EVM · {config.optimizerRuns} runs
                    </div>
                  </div>
                </div>
              </section>

              <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-slate-200 rounded-lg p-6">
                  <h2 className="text-base font-semibold text-slate-900">
                    01. Local Hardhat Network (Pre-Funded {config.fundingEth} ETH)
                  </h2>
                  <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                    In <span className="font-mono">hardhat.config.ts</span>, the local
                    Hardhat network is pinned to{' '}
                    <span className="font-mono">chainId: {config.chainId}</span> and
                    pre-allocates{' '}
                    <span className="font-mono tabular-nums">
                      {parsedEth.prefundedWeiString}
                    </span>{' '}
                    wei ({config.fundingEth} ETH + 10 ETH gas buffer) to Account #0. The
                    deploy script also calls{' '}
                    <span className="font-mono">hardhat_setBalance</span> automatically
                    when running locally or on a Mainnet fork.
                  </p>
                  <div className="mt-4 bg-slate-900 text-slate-100 rounded-md px-4 py-3 text-xs font-mono">
                    npx hardhat run scripts/deploy.ts --network hardhat
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-6">
                  <h2 className="text-base font-semibold text-slate-900">
                    02. Live Ethereum Mainnet &amp; Etherscan Auto-Verify
                  </h2>
                  <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                    When targeting <span className="font-mono">--network mainnet</span>{' '}
                    (Chain ID 1), the deploy script validates the real deployer balance
                    against <span className="font-mono">{config.fundingEth} ETH</span>,
                    waits 5 block confirmations, and automatically submits source code
                    and constructor arguments via{' '}
                    <span className="font-mono">verify:verify</span> using{' '}
                    <span className="font-mono">ETHERSCAN_API_KEY</span>.
                  </p>
                  <div className="mt-4 bg-slate-900 text-slate-100 rounded-md px-4 py-3 text-xs font-mono flex items-center justify-between gap-3">
                    <span className="truncate">
                      npx hardhat run scripts/deploy.ts --network mainnet
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyQuickStart}
                      className="text-slate-300 hover:text-white shrink-0"
                      aria-label="Copy Mainnet deploy command"
                    >
                      {copiedQuickCmd ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'files' && (
            <CodeViewer
              files={files}
              selectedPath={selectedFilePath}
              onSelectPath={setSelectedFilePath}
              customSolidity={customSolidity}
              onChangeCustomSolidity={setCustomSolidity}
              onCompileSolidity={runCompile}
              isCompiling={isCompiling}
            />
          )}

          {activeTab === 'compiler' && (
            <CompilerPanel
              compileResult={compileResult}
              isCompiling={isCompiling}
              onCompile={runCompile}
              fundingEth={config.fundingEth}
              chainId={config.chainId}
            />
          )}

          {activeTab === 'deploy' && (
            <DeployPanel
              compileResult={compileResult}
              envStatus={envStatus}
              fundingEth={config.fundingEth}
              chainId={config.chainId}
              contractName={cleanName}
              onCompile={runCompile}
            />
          )}
        </main>
      </div>
    </div>
  );
}
