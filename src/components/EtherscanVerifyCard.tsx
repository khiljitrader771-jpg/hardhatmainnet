import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { AbiCoder, isAddress } from 'ethers';
import { ExternalLink, RefreshCw, Upload } from 'lucide-react';
import type { CompileResult } from './CompilerPanel';

interface EtherscanVerifyCardProps {
  compileResult: CompileResult | null;
  defaultChainId: number;
  defaultContractName: string;
  hasEtherscanKey: boolean;
}

interface ParsedStandardJsonState {
  fileName: string;
  standardJson: Record<string, unknown>;
  sourceCount: number;
  detectedContracts: string[];
  evmVersion: string;
  optimizerSummary: string;
}

interface VerifySubmitResponse {
  success: boolean;
  guid?: string | null;
  message?: string;
  etherscanUrl?: string;
  error?: string;
}

interface VerifyStatusResponse {
  success: boolean;
  status?: string;
  message?: string;
  result?: string;
  error?: string;
}

function extractContractIdentifiers(
  sources: Record<string, { content?: string }>
): string[] {
  const identifiers: string[] = [];
  for (const [filePath, sourceObj] of Object.entries(sources)) {
    const content = typeof sourceObj?.content === 'string' ? sourceObj.content : '';
    const matches = content.matchAll(
      /\b(?:contract|library|abstract\s+contract)\s+([A-Za-z_][A-Za-z0-9_]*)/g
    );
    let found = false;
    for (const match of matches) {
      if (match[1]) {
        identifiers.push(`${filePath}:${match[1]}`);
        found = true;
      }
    }
    if (!found) {
      const base = filePath.split('/').pop()?.replace(/\.sol$/i, '') || 'Contract';
      identifiers.push(`${filePath}:${base}`);
    }
  }
  return identifiers;
}

export function EtherscanVerifyCard({
  compileResult,
  defaultChainId,
  defaultContractName,
  hasEtherscanKey,
}: EtherscanVerifyCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [parsedState, setParsedState] = useState<ParsedStandardJsonState | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);

  const [contractAddress, setContractAddress] = useState('');
  const [targetChainId, setTargetChainId] = useState(defaultChainId);
  const [contractIdentifier, setContractIdentifier] = useState(
    `contracts/${defaultContractName}.sol:${defaultContractName}`
  );
  const [compilerVersion, setCompilerVersion] = useState('v0.8.28+commit.7893614a');
  const [constructorArgsHex, setConstructorArgsHex] = useState('');
  const [ownerToEncode, setOwnerToEncode] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<VerifySubmitResponse | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [statusResult, setStatusResult] = useState<VerifyStatusResponse | null>(null);

  const loadJsonPayload = (
    rawObject: Record<string, unknown>,
    fileName: string,
    overrideCompilerVersion?: string
  ) => {
    setParseError(null);
    setSubmitResult(null);
    setStatusResult(null);

    let standardJson = rawObject;
    let detectedVersion = overrideCompilerVersion || '';

    // Support Hardhat build-info/*.json files automatically
    if (
      rawObject.input &&
      typeof rawObject.input === 'object' &&
      (rawObject.input as Record<string, unknown>).sources
    ) {
      standardJson = rawObject.input as Record<string, unknown>;
      if (typeof rawObject.solcLongVersion === 'string') {
        detectedVersion = rawObject.solcLongVersion.startsWith('v')
          ? rawObject.solcLongVersion
          : `v${rawObject.solcLongVersion}`;
      }
    }

    if (!standardJson.sources || typeof standardJson.sources !== 'object') {
      setParseError(
        'Invalid Standard JSON file: expected a top-level "sources" object or Hardhat build-info "input.sources".'
      );
      return;
    }

    const sourcesMap = standardJson.sources as Record<string, { content?: string }>;
    const sourceKeys = Object.keys(sourcesMap);
    const detectedContracts = extractContractIdentifiers(sourcesMap);

    const settings = (standardJson.settings || {}) as {
      evmVersion?: string;
      optimizer?: { enabled?: boolean; runs?: number };
    };

    const optimizerSummary = settings.optimizer?.enabled
      ? `Optimizer ${settings.optimizer.runs ?? 200} runs`
      : 'Optimizer disabled';

    setParsedState({
      fileName,
      standardJson,
      sourceCount: sourceKeys.length,
      detectedContracts,
      evmVersion: settings.evmVersion || 'default',
      optimizerSummary,
    });

    if (detectedContracts.length > 0) {
      const preferred =
        detectedContracts.find((id) => id.endsWith(`:${defaultContractName}`)) ||
        detectedContracts[0];
      setContractIdentifier(preferred);
    }

    if (detectedVersion) {
      setCompilerVersion(detectedVersion.replace(/\.Emscripten\.clang$/, ''));
    }
  };

  const handleFile = async (file: File) => {
    setParseError(null);
    if (!file.name.toLowerCase().endsWith('.json') && file.type !== 'application/json') {
      setParseError('Please upload a .json Standard JSON Input file.');
      return;
    }
    if (file.size > 9 * 1024 * 1024) {
      setParseError('File exceeds 9 MB upload limit.');
      return;
    }
    try {
      const text = await file.text();
      const json = JSON.parse(text) as Record<string, unknown>;
      loadJsonPayload(json, file.name);
    } catch (err: unknown) {
      setParseError(
        err instanceof Error ? `Invalid JSON: ${err.message}` : 'Unable to parse JSON file.'
      );
    }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const handleLoadCompiled = () => {
    if (!compileResult?.success || !compileResult.standardJsonInput) {
      return;
    }
    const ver = compileResult.compilerVersion
      ? compileResult.compilerVersion.startsWith('v')
        ? compileResult.compilerVersion
        : `v${compileResult.compilerVersion}`
      : undefined;
    loadJsonPayload(
      compileResult.standardJsonInput,
      `${compileResult.contractName || defaultContractName}.standard-input.json`,
      ver
    );
  };

  const handleEncodeOwner = () => {
    if (!isAddress(ownerToEncode.trim())) {
      setParseError('Enter a valid 0x owner address to ABI-encode constructor arguments.');
      return;
    }
    setParseError(null);
    const encoded = AbiCoder.defaultAbiCoder()
      .encode(['address'], [ownerToEncode.trim()])
      .replace(/^0x/, '');
    setConstructorArgsHex(encoded);
  };

  const handleSubmitVerification = async () => {
    if (!parsedState) return;
    setSubmitting(true);
    setSubmitResult(null);
    setStatusResult(null);

    try {
      const res = await fetch('/api/etherscan/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contractAddress: contractAddress.trim(),
          contractName: contractIdentifier.trim(),
          compilerVersion: compilerVersion.trim(),
          chainId: targetChainId,
          constructorArguments: constructorArgsHex.trim(),
          standardJsonInput: parsedState.standardJson,
        }),
      });
      const data = (await res.json()) as VerifySubmitResponse;
      setSubmitResult(data);
    } catch (err: unknown) {
      setSubmitResult({
        success: false,
        error: err instanceof Error ? err.message : 'Verification request failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckStatus = async () => {
    if (!submitResult?.guid) return;
    setCheckingStatus(true);
    try {
      const res = await fetch(
        `/api/etherscan/status?guid=${encodeURIComponent(
          submitResult.guid
        )}&chainId=${targetChainId}`
      );
      const data = (await res.json()) as VerifyStatusResponse;
      setStatusResult(data);
    } catch (err: unknown) {
      setStatusResult({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to check verification status.',
      });
    } finally {
      setCheckingStatus(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            Etherscan Standard JSON Verification
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            Upload a Solidity Standard JSON Input or Hardhat{' '}
            <span className="font-mono">build-info/*.json</span> file to verify an
            already-deployed contract on Etherscan via{' '}
            <span className="font-mono">/api/etherscan/verify</span>.
          </p>
        </div>
        {compileResult?.success && compileResult.standardJsonInput && (
          <button
            type="button"
            onClick={handleLoadCompiled}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            Load Current Compiled JSON
          </button>
        )}
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`border border-dashed rounded-md p-5 text-center transition-colors ${
          isDragging
            ? 'border-blue-600 bg-blue-50/50'
            : 'border-slate-300 bg-slate-50/60'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileInputChange}
          className="hidden"
          aria-label="Upload Etherscan Standard JSON file"
        />
        <div className="flex flex-col items-center gap-2">
          <Upload className="w-5 h-5 text-slate-500" />
          <div className="text-xs text-slate-700">
            Drop a <span className="font-mono">.json</span> Standard JSON Input file
            here, or{' '}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="text-blue-700 font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
            >
              browse from computer
            </button>
          </div>
          {parsedState ? (
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2 text-xs text-slate-600">
              <span className="font-mono font-medium text-slate-900">
                {parsedState.fileName}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {parsedState.sourceCount} source{' '}
                {parsedState.sourceCount === 1 ? 'file' : 'files'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{parsedState.evmVersion} EVM</span>
              <span aria-hidden="true">·</span>
              <span>{parsedState.optimizerSummary}</span>
            </div>
          ) : (
            <div className="text-[11px] text-slate-500">
              Supports Solidity Standard JSON Input and Hardhat build-info artifacts (up
              to 9 MB).
            </div>
          )}
        </div>
      </div>

      {parseError && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
          {parseError}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
        <div className="md:col-span-6">
          <label
            htmlFor="verify-contract-address"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Deployed Contract Address
          </label>
          <input
            id="verify-contract-address"
            type="text"
            placeholder="0x..."
            value={contractAddress}
            onChange={(e) => setContractAddress(e.target.value)}
            className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div className="md:col-span-2">
          <label
            htmlFor="verify-chain-id"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Chain ID
          </label>
          <input
            id="verify-chain-id"
            type="number"
            min={1}
            value={targetChainId}
            onChange={(e) =>
              setTargetChainId(Math.max(1, Number(e.target.value) || 1))
            }
            className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div className="md:col-span-4">
          <label
            htmlFor="verify-compiler-version"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Compiler Version (with commit)
          </label>
          <input
            id="verify-compiler-version"
            type="text"
            value={compilerVersion}
            onChange={(e) => setCompilerVersion(e.target.value)}
            placeholder="v0.8.28+commit.7893614a"
            className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div className="md:col-span-6">
          <label
            htmlFor="verify-contract-identifier"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            Contract Identifier (File:ContractName)
          </label>
          {parsedState && parsedState.detectedContracts.length > 1 ? (
            <select
              id="verify-contract-identifier"
              value={contractIdentifier}
              onChange={(e) => setContractIdentifier(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {parsedState.detectedContracts.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          ) : (
            <input
              id="verify-contract-identifier"
              type="text"
              value={contractIdentifier}
              onChange={(e) => setContractIdentifier(e.target.value)}
              placeholder="contracts/FundedMainnetVault.sol:FundedMainnetVault"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          )}
        </div>

        <div className="md:col-span-6">
          <label
            htmlFor="verify-constructor-args"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            ABI-Encoded Constructor Arguments (hex, optional)
          </label>
          <input
            id="verify-constructor-args"
            type="text"
            value={constructorArgsHex}
            onChange={(e) => setConstructorArgsHex(e.target.value)}
            placeholder="000000000000000000000000..."
            className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <input
          type="text"
          value={ownerToEncode}
          onChange={(e) => setOwnerToEncode(e.target.value)}
          placeholder="Helper: paste initialOwner 0x address to encode constructor(address)"
          aria-label="Initial owner address helper"
          className="flex-1 min-w-[260px] px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
        />
        <button
          type="button"
          onClick={handleEncodeOwner}
          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          Encode Owner Arg
        </button>
      </div>

      {submitResult && (
        <div
          className={`p-4 rounded-md border text-xs space-y-2 ${
            submitResult.success
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          {submitResult.success ? (
            <>
              <div className="font-semibold">
                Submitted to Etherscan Verification Queue
              </div>
              {submitResult.guid && (
                <div className="font-mono break-all">GUID: {submitResult.guid}</div>
              )}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                {submitResult.guid && (
                  <button
                    type="button"
                    onClick={handleCheckStatus}
                    disabled={checkingStatus}
                    className="px-3 py-1.5 text-xs font-medium text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {checkingStatus ? 'Checking...' : 'Check Verification Status'}
                    </span>
                  </button>
                )}
                {submitResult.etherscanUrl && (
                  <a
                    href={submitResult.etherscanUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-900 underline font-medium"
                  >
                    <span>Open Etherscan Contract</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
              {statusResult && (
                <div className="mt-2 pt-2 border-t border-emerald-200 font-mono">
                  Status: {statusResult.result || statusResult.error || statusResult.message}
                </div>
              )}
            </>
          ) : (
            <div>{submitResult.error}</div>
          )}
        </div>
      )}

      <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-slate-500">
          {hasEtherscanKey
            ? 'Server ETHERSCAN_API_KEY configured'
            : 'Requires ETHERSCAN_API_KEY in server .env to submit'}
        </span>
        <button
          type="button"
          onClick={handleSubmitVerification}
          disabled={!parsedState || !contractAddress.trim() || submitting}
          className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          {submitting ? 'Submitting to Etherscan...' : 'Verify Standard JSON on Etherscan'}
        </button>
      </div>
    </section>
  );
}
