import { useState, useEffect } from 'react';
import { Check, Copy, Download, Play } from 'lucide-react';

export interface AbiEntry {
  type: string;
  name?: string;
  stateMutability?: string;
  inputs?: Array<{ name: string; type: string; indexed?: boolean }>;
  outputs?: Array<{ name: string; type: string }>;
}

export interface CompileResult {
  success: boolean;
  compilerVersion?: string;
  contractName?: string;
  sourceFileName?: string;
  abi?: AbiEntry[];
  bytecode?: string;
  deployedBytecode?: string;
  creationBytes?: number;
  runtimeBytes?: number;
  eip170LimitBytes?: number;
  gasSummary?: {
    creationDataGas: number;
    codeDepositGas: number;
    estimatedTotalGas: number;
  };
  standardJsonInput?: Record<string, unknown>;
  warnings?: string[];
  errors?: string[];
  error?: string;
}

interface PreflightResult {
  success: boolean;
  chainId: number;
  ownerAddress: string;
  nonce: number;
  predictedContractAddress: string;
  fundingEth: string;
  fundingWei: string;
  fundingHexWei: string;
  hardhatSetBalancePayload: {
    method: string;
    params: [string, string];
  };
  encodedConstructorArgs: string;
  deploymentPayloadBytes: number;
  error?: string;
}

interface CompilerPanelProps {
  compileResult: CompileResult | null;
  isCompiling: boolean;
  onCompile: () => void;
  fundingEth: string;
  chainId: number;
}

export function CompilerPanel({
  compileResult,
  isCompiling,
  onCompile,
  fundingEth,
  chainId,
}: CompilerPanelProps) {
  const [ownerAddress, setOwnerAddress] = useState(
    '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
  );
  const [nonce, setNonce] = useState(0);
  const [preflight, setPreflight] = useState<PreflightResult | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [abiFilter, setAbiFilter] = useState<'all' | 'function' | 'event' | 'error'>('all');

  useEffect(() => {
    if (!compileResult?.success || !compileResult.abi || !compileResult.bytecode) {
      return;
    }
    const runPreflight = async () => {
      setPreflightLoading(true);
      try {
        const res = await fetch('/api/preflight', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            abi: compileResult.abi,
            bytecode: compileResult.bytecode,
            ownerAddress,
            fundingEth,
            nonce,
            chainId,
          }),
        });
        const data = (await res.json()) as PreflightResult;
        setPreflight(data);
      } catch {
        // Handled cleanly in UI state
      } finally {
        setPreflightLoading(false);
      }
    };
    runPreflight();
  }, [compileResult, ownerAddress, fundingEth, nonce, chainId]);

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownloadJson = (filename: string, payload: unknown) => {
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const runtimeBytes = compileResult?.runtimeBytes || 0;
  const limitBytes = compileResult?.eip170LimitBytes || 24576;
  const sizePercent = Math.min(100, Math.round((runtimeBytes / limitBytes) * 100));

  const abiItems = (compileResult?.abi || []).filter((item) => {
    if (abiFilter === 'all') return true;
    return item.type === abiFilter;
  });

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Solidity Compiler Output
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {compileResult?.compilerVersion
                ? `Compiled with solc ${compileResult.compilerVersion}`
                : 'Real Solidity compiler execution via backend solc engine'}
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            {compileResult?.success && compileResult.abi && (
              <button
                type="button"
                onClick={() =>
                  handleDownloadJson(
                    `${compileResult.contractName || 'Contract'}.abi.json`,
                    compileResult.abi
                  )
                }
                className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download ABI</span>
              </button>
            )}
            {compileResult?.success && compileResult.standardJsonInput && (
              <button
                type="button"
                onClick={() =>
                  handleDownloadJson(
                    `${compileResult.contractName || 'Contract'}.standard-input.json`,
                    compileResult.standardJsonInput
                  )
                }
                className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Etherscan Standard JSON</span>
              </button>
            )}
            <button
              type="button"
              onClick={onCompile}
              disabled={isCompiling}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{isCompiling ? 'Compiling...' : 'Recompile Contract'}</span>
            </button>
          </div>
        </div>

        {compileResult && !compileResult.success && (
          <div className="mt-5 p-4 bg-red-50 border border-red-200 rounded-md text-xs text-red-800 font-mono whitespace-pre-wrap">
            {(compileResult.errors && compileResult.errors.length > 0
              ? compileResult.errors.join('\n\n')
              : compileResult.error) || 'Compilation failed.'}
          </div>
        )}

        {compileResult?.warnings && compileResult.warnings.length > 0 && (
          <div className="mt-5 p-4 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900 font-mono whitespace-pre-wrap">
            {compileResult.warnings.join('\n\n')}
          </div>
        )}

        {compileResult?.success && (
          <div className="mt-5 grid grid-cols-1 md:grid-cols-4 gap-6">
            <div>
              <div className="text-xs text-slate-500">Status</div>
              <div className="mt-1 text-sm font-semibold text-emerald-700">
                Compiled Valid
              </div>
              <div className="text-xs text-slate-500 mt-0.5 font-mono">
                {compileResult.contractName}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500">Runtime Bytecode</div>
              <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900">
                {runtimeBytes.toLocaleString()} / {limitBytes.toLocaleString()} B
              </div>
              <div className="mt-2 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full ${
                    sizePercent > 90 ? 'bg-amber-600' : 'bg-blue-700'
                  }`}
                  style={{ width: `${sizePercent}%` }}
                />
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500">Creation Payload</div>
              <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900">
                {(compileResult.creationBytes || 0).toLocaleString()} bytes
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                EIP-170 Limit: {sizePercent}% used
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500">Estimated Creation Gas</div>
              <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900">
                {(compileResult.gasSummary?.estimatedTotalGas || 0).toLocaleString()} gas
              </div>
              <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                Deposit: {(compileResult.gasSummary?.codeDepositGas || 0).toLocaleString()}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <h3 className="text-base font-semibold text-slate-900">
          Constructor Calldata & Hardhat Preflight Calculator
        </h3>
        <p className="text-xs text-slate-500 mt-1">
          Computes deterministic CREATE address, ABI-encoded constructor arguments, and
          exact hex balance for <span className="font-mono">hardhat_setBalance</span>.
        </p>

        <div className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <label
              htmlFor="owner-address-input"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Initial Owner Address (constructor argument)
            </label>
            <input
              id="owner-address-input"
              type="text"
              value={ownerAddress}
              onChange={(e) => setOwnerAddress(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <div>
            <label
              htmlFor="nonce-input"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Deployer Nonce
            </label>
            <input
              id="nonce-input"
              type="number"
              min={0}
              value={nonce}
              onChange={(e) => setNonce(Math.max(0, Number(e.target.value) || 0))}
              className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {preflightLoading && (
          <div className="mt-4 text-xs text-slate-500">Calculating preflight payload...</div>
        )}

        {preflight && preflight.success && (
          <div className="mt-5 divide-y divide-slate-200 border border-slate-200 rounded-md">
            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-slate-500">Predicted Contract Address</span>
              <div className="flex items-center gap-2">
                <code className="text-xs font-mono text-slate-900">
                  {preflight.predictedContractAddress}
                </code>
                <button
                  type="button"
                  onClick={() =>
                    handleCopyText('predAddr', preflight.predictedContractAddress)
                  }
                  className="text-slate-500 hover:text-slate-900 p-1"
                  aria-label="Copy predicted contract address"
                >
                  {copiedKey === 'predAddr' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-slate-500">Funded Value (Wei / Hex)</span>
              <code className="text-xs font-mono tabular-nums text-slate-900">
                {preflight.fundingWei} wei ({preflight.fundingHexWei})
              </code>
            </div>

            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-slate-500">ABI-Encoded Constructor Args</span>
              <div className="flex items-center gap-2 max-w-full">
                <code className="text-xs font-mono text-slate-900 truncate max-w-md">
                  {preflight.encodedConstructorArgs}
                </code>
                <button
                  type="button"
                  onClick={() =>
                    handleCopyText('ctorArgs', preflight.encodedConstructorArgs)
                  }
                  className="text-slate-500 hover:text-slate-900 p-1 shrink-0"
                  aria-label="Copy encoded constructor arguments"
                >
                  {copiedKey === 'ctorArgs' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
              <span className="text-xs text-slate-500">Hardhat RPC Balance Top-Up</span>
              <code className="text-xs font-mono text-slate-800 break-all">
                {JSON.stringify(preflight.hardhatSetBalancePayload)}
              </code>
            </div>
          </div>
        )}
      </div>

      {compileResult?.success && compileResult.abi && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <h3 className="text-base font-semibold text-slate-900">
              Contract ABI Interface ({abiItems.length} entries)
            </h3>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['all', 'function', 'event', 'error'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setAbiFilter(tab)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors capitalize whitespace-nowrap shrink-0 ${
                    abiFilter === tab
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-6">Kind</th>
                  <th className="py-2.5 px-4">Identifier</th>
                  <th className="py-2.5 px-4">Parameters</th>
                  <th className="py-2.5 px-6 text-right">Mutability</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {abiItems.map((entry, idx) => {
                  const params = (entry.inputs || [])
                    .map((i) => `${i.type}${i.name ? ` ${i.name}` : ''}`)
                    .join(', ');
                  const returns =
                    entry.outputs && entry.outputs.length > 0
                      ? ` -> (${entry.outputs.map((o) => o.type).join(', ')})`
                      : '';
                  return (
                    <tr key={idx} className="hover:bg-slate-50/80 h-10">
                      <td className="py-2 px-6 font-mono text-slate-500">{entry.type}</td>
                      <td className="py-2 px-4 font-mono font-medium text-slate-900">
                        {entry.name || (entry.type === 'constructor' ? 'constructor' : entry.type)}
                      </td>
                      <td className="py-2 px-4 font-mono text-slate-700">
                        ({params}){returns}
                      </td>
                      <td className="py-2 px-6 text-right font-mono text-slate-600">
                        {entry.stateMutability || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
