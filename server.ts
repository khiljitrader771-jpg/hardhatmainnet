import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import solc from 'solc';
import {
  ContractFactory,
  Interface,
  JsonRpcProvider,
  Wallet,
  formatEther,
  getCreateAddress,
  isAddress,
  parseEther,
} from 'ethers';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

interface CompileRequestBody {
  sourceCode?: string;
  contractName?: string;
  evmVersion?: 'cancun' | 'paris' | 'shanghai';
  optimizerRuns?: number;
}

interface PreflightRequestBody {
  abi?: unknown[];
  bytecode?: string;
  ownerAddress?: string;
  fundingEth?: string;
  nonce?: number;
  chainId?: number;
}

interface DeployRequestBody {
  abi?: unknown[];
  bytecode?: string;
  standardJsonInput?: Record<string, unknown>;
  contractName?: string;
  compilerVersion?: string;
  fundingEth?: string;
  expectedChainId?: number;
}

interface VerifyStandardJsonRequestBody {
  contractAddress?: string;
  contractName?: string;
  compilerVersion?: string;
  chainId?: number;
  constructorArguments?: string;
  standardJsonInput?: Record<string, unknown> | string;
}

function normalizeEvmVersion(evm?: string): 'cancun' | 'paris' | 'shanghai' {
  if (evm === 'paris' || evm === 'shanghai' || evm === 'cancun') {
    return evm;
  }
  return 'cancun';
}

function estimateCreationGas(bytecodeHex: string): {
  creationDataGas: number;
  codeDepositGas: number;
  estimatedTotalGas: number;
} {
  const cleanHex = bytecodeHex.startsWith('0x') ? bytecodeHex.slice(2) : bytecodeHex;
  const byteLength = cleanHex.length / 2;
  let zeroBytes = 0;
  let nonZeroBytes = 0;

  for (let i = 0; i < cleanHex.length; i += 2) {
    if (cleanHex.slice(i, i + 2) === '00') {
      zeroBytes += 1;
    } else {
      nonZeroBytes += 1;
    }
  }

  const creationBase = 21000 + 32000;
  const calldataGas = zeroBytes * 4 + nonZeroBytes * 16;
  const codeDepositGas = byteLength * 200;
  const constructorExecutionOverhead = 68000;

  return {
    creationDataGas: creationBase + calldataGas,
    codeDepositGas,
    estimatedTotalGas:
      creationBase + calldataGas + codeDepositGas + constructorExecutionOverhead,
  };
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/env-status', (_req, res) => {
    const rpc = process.env.MAINNET_RPC_URL?.trim() || '';
    const key = process.env.DEPLOYER_PRIVATE_KEY?.trim() || '';
    const etherscan = process.env.ETHERSCAN_API_KEY?.trim() || '';

    const isPlaceholderRpc =
      !rpc || rpc.includes('YOUR_API_KEY') || rpc === 'MY_MAINNET_RPC_URL';
    const isPlaceholderKey =
      !key ||
      key.includes('YOUR_MAINNET_DEPLOYER_PRIVATE_KEY') ||
      key === '0xYOUR_MAINNET_DEPLOYER_PRIVATE_KEY';
    const isPlaceholderEtherscan =
      !etherscan || etherscan.includes('YOUR_ETHERSCAN_API_KEY');

    res.json({
      hasMainnetRpc: !isPlaceholderRpc,
      hasDeployerKey: !isPlaceholderKey,
      hasEtherscanKey: !isPlaceholderEtherscan,
      forkMainnet: process.env.FORK_MAINNET === 'true',
      targetChainId: 1,
    });
  });

  app.post('/api/compile', (req, res) => {
    try {
      const body = (req.body || {}) as CompileRequestBody;
      const sourceCode = body.sourceCode;
      const contractName = (body.contractName || 'FundedMainnetVault').replace(
        /[^a-zA-Z0-9_]/g,
        ''
      );

      if (!sourceCode || typeof sourceCode !== 'string') {
        res.status(400).json({ success: false, error: 'Missing Solidity sourceCode.' });
        return;
      }

      const evmVersion = normalizeEvmVersion(body.evmVersion);
      const optimizerRuns = Math.max(
        1,
        Math.min(1000000, Number(body.optimizerRuns) || 200)
      );
      const sourceFileName = `contracts/${contractName}.sol`;

      const standardInput = {
        language: 'Solidity',
        sources: {
          [sourceFileName]: {
            content: sourceCode,
          },
        },
        settings: {
          evmVersion,
          optimizer: {
            enabled: true,
            runs: optimizerRuns,
          },
          outputSelection: {
            '*': {
              '*': [
                'abi',
                'evm.bytecode.object',
                'evm.deployedBytecode.object',
                'evm.gasEstimates',
                'metadata',
              ],
            },
          },
        },
      };

      const rawOutput = solc.compile(JSON.stringify(standardInput));
      const output = JSON.parse(rawOutput) as {
        errors?: Array<{
          severity: string;
          formattedMessage: string;
          message: string;
        }>;
        contracts?: Record<
          string,
          Record<
            string,
            {
              abi: unknown[];
              metadata?: string;
              evm?: {
                bytecode?: { object?: string };
                deployedBytecode?: { object?: string };
                gasEstimates?: unknown;
              };
            }
          >
        >;
      };

      const diagnostics = output.errors || [];
      const errors = diagnostics.filter((d) => d.severity === 'error');
      const warnings = diagnostics.filter((d) => d.severity !== 'error');

      if (errors.length > 0) {
        res.status(200).json({
          success: false,
          compilerVersion: solc.version(),
          errors: errors.map((e) => e.formattedMessage || e.message),
          warnings: warnings.map((w) => w.formattedMessage || w.message),
        });
        return;
      }

      const fileContracts = output.contracts?.[sourceFileName] || {};
      const resolvedName = fileContracts[contractName]
        ? contractName
        : Object.keys(fileContracts)[0];

      const artifact = resolvedName ? fileContracts[resolvedName] : undefined;

      if (!artifact) {
        res.status(200).json({
          success: false,
          compilerVersion: solc.version(),
          errors: [`Compiled successfully, but contract "${contractName}" was not found.`],
          warnings: warnings.map((w) => w.formattedMessage || w.message),
        });
        return;
      }

      const creationHex = '0x' + (artifact.evm?.bytecode?.object || '');
      const runtimeHex = '0x' + (artifact.evm?.deployedBytecode?.object || '');
      const runtimeBytes = Math.max(0, (runtimeHex.length - 2) / 2);
      const creationBytes = Math.max(0, (creationHex.length - 2) / 2);
      const gasSummary = estimateCreationGas(creationHex);

      res.json({
        success: true,
        compilerVersion: solc.version(),
        contractName: resolvedName,
        sourceFileName,
        abi: artifact.abi,
        bytecode: creationHex,
        deployedBytecode: runtimeHex,
        creationBytes,
        runtimeBytes,
        eip170LimitBytes: 24576,
        gasSummary,
        solcGasEstimates: artifact.evm?.gasEstimates || null,
        standardJsonInput: standardInput,
        warnings: warnings.map((w) => w.formattedMessage || w.message),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Solidity compilation failed';
      res.status(500).json({ success: false, error: message });
    }
  });

  app.post('/api/preflight', (req, res) => {
    try {
      const body = (req.body || {}) as PreflightRequestBody;
      const ownerAddress =
        body.ownerAddress && isAddress(body.ownerAddress)
          ? body.ownerAddress
          : '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
      const fundingEth = body.fundingEth || '5000000';
      const fundingWei = parseEther(fundingEth);
      const nonce = Math.max(0, Number(body.nonce ?? 0));
      const chainId = Number(body.chainId ?? 1);

      let encodedConstructorArgs = '0x';
      let deploymentPayload = body.bytecode || '0x';

      if (Array.isArray(body.abi) && body.bytecode) {
        const iface = new Interface(body.abi as ConstructorParameters<typeof Interface>[0]);
        encodedConstructorArgs = iface.encodeDeploy([ownerAddress]);
        deploymentPayload =
          body.bytecode +
          (encodedConstructorArgs.startsWith('0x')
            ? encodedConstructorArgs.slice(2)
            : encodedConstructorArgs);
      }

      const predictedContractAddress = getCreateAddress({
        from: ownerAddress,
        nonce,
      });

      const localPrefundWei = fundingWei + parseEther('10');

      res.json({
        success: true,
        chainId,
        ownerAddress,
        nonce,
        predictedContractAddress,
        fundingEth,
        fundingWei: fundingWei.toString(),
        fundingHexWei: '0x' + fundingWei.toString(16),
        hardhatSetBalancePayload: {
          method: 'hardhat_setBalance',
          params: [ownerAddress, '0x' + localPrefundWei.toString(16)],
        },
        encodedConstructorArgs,
        deploymentPayloadBytes: Math.max(0, (deploymentPayload.length - 2) / 2),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Preflight calculation failed';
      res.status(400).json({ success: false, error: message });
    }
  });

  app.post('/api/mainnet/deploy', async (req, res) => {
    try {
      const body = (req.body || {}) as DeployRequestBody;
      const rpcUrl = process.env.MAINNET_RPC_URL?.trim() || '';
      const privateKey = process.env.DEPLOYER_PRIVATE_KEY?.trim() || '';
      const etherscanKey = process.env.ETHERSCAN_API_KEY?.trim() || '';

      const missingEnv: string[] = [];
      if (!rpcUrl || rpcUrl.includes('YOUR_API_KEY')) {
        missingEnv.push('MAINNET_RPC_URL');
      }
      if (!privateKey || privateKey.includes('YOUR_MAINNET_DEPLOYER_PRIVATE_KEY')) {
        missingEnv.push('DEPLOYER_PRIVATE_KEY');
      }

      if (missingEnv.length > 0) {
        res.status(400).json({
          success: false,
          missingEnv,
          error: `Missing server environment configuration: ${missingEnv.join(
            ', '
          )}. Configure these in your server environment or run the downloaded Hardhat project locally.`,
        });
        return;
      }

      if (!Array.isArray(body.abi) || !body.bytecode) {
        res.status(400).json({
          success: false,
          error: 'Compiled ABI and bytecode are required before deployment.',
        });
        return;
      }

      const fundingEth = body.fundingEth || '5000000';
      const fundingWei = parseEther(fundingEth);
      const expectedChainId = BigInt(body.expectedChainId ?? 1);

      const provider = new JsonRpcProvider(rpcUrl);
      const net = await provider.getNetwork();

      if (net.chainId !== expectedChainId) {
        res.status(400).json({
          success: false,
          error: `Connected RPC reports Chain ID ${net.chainId.toString()}, expected Chain ID ${expectedChainId.toString()}.`,
        });
        return;
      }

      const wallet = new Wallet(privateKey, provider);
      const balanceWei = await provider.getBalance(wallet.address);

      if (balanceWei < fundingWei) {
        res.status(400).json({
          success: false,
          deployerAddress: wallet.address,
          balanceEth: formatEther(balanceWei),
          requiredEth: fundingEth,
          error: `Deployer ${wallet.address} holds ${formatEther(
            balanceWei
          )} ETH on Chain ID ${net.chainId.toString()}, which is below the ${fundingEth} ETH deployment funding target.`,
        });
        return;
      }

      const factory = new ContractFactory(
        body.abi as ConstructorParameters<typeof ContractFactory>[0],
        body.bytecode,
        wallet
      );
      const contract = await factory.deploy(wallet.address, { value: fundingWei });
      const tx = contract.deploymentTransaction();
      await contract.waitForDeployment();
      const contractAddress = await contract.getAddress();

      let verificationStatus = 'skipped_no_api_key';
      let verificationGuid: string | null = null;

      if (
        etherscanKey &&
        !etherscanKey.includes('YOUR_ETHERSCAN_API_KEY') &&
        body.standardJsonInput
      ) {
        if (tx) {
          await tx.wait(5);
        }
        const iface = new Interface(
          body.abi as ConstructorParameters<typeof Interface>[0]
        );
        const encodedArgs = iface.encodeDeploy([wallet.address]).replace(/^0x/, '');
        const rawVer = body.compilerVersion || '0.8.28';
        const formattedVer = rawVer.startsWith('v')
          ? rawVer.split('+')[0] + '+commit.' + (rawVer.split('commit.')[1]?.split('.')[0] || '')
          : `v${rawVer}`;

        const form = new URLSearchParams({
          module: 'contract',
          action: 'verifysourcecode',
          contractaddress: contractAddress,
          sourceCode: JSON.stringify(body.standardJsonInput),
          codeformat: 'solidity-standard-json-input',
          contractname: `contracts/${body.contractName || 'FundedMainnetVault'}.sol:${
            body.contractName || 'FundedMainnetVault'
          }`,
          compilerversion: formattedVer,
          constructorArguements: encodedArgs,
          apikey: etherscanKey,
        });

        const verifyRes = await fetch('https://api.etherscan.io/v2/api?chainid=1', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
        });
        const verifyJson = (await verifyRes.json()) as {
          status?: string;
          result?: string;
        };
        if (verifyJson.status === '1') {
          verificationStatus = 'submitted';
          verificationGuid = verifyJson.result || null;
        } else {
          verificationStatus = `failed: ${verifyJson.result || 'unknown error'}`;
        }
      }

      res.json({
        success: true,
        chainId: Number(net.chainId),
        deployerAddress: wallet.address,
        contractAddress,
        txHash: tx?.hash || null,
        fundedEth: fundingEth,
        verificationStatus,
        verificationGuid,
        etherscanUrl: `https://etherscan.io/address/${contractAddress}#code`,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Mainnet deployment failed';
      res.status(500).json({ success: false, error: message });
    }
  });

  app.post('/api/etherscan/verify', async (req, res) => {
    try {
      const body = (req.body || {}) as VerifyStandardJsonRequestBody;
      const etherscanKey = process.env.ETHERSCAN_API_KEY?.trim() || '';

      if (!etherscanKey || etherscanKey.includes('YOUR_ETHERSCAN_API_KEY')) {
        res.status(400).json({
          success: false,
          missingEnv: ['ETHERSCAN_API_KEY'],
          error:
            'Missing ETHERSCAN_API_KEY in server environment (.env). Set ETHERSCAN_API_KEY on the server to submit verification requests.',
        });
        return;
      }

      const contractAddress = (body.contractAddress || '').trim();
      if (!isAddress(contractAddress)) {
        res.status(400).json({
          success: false,
          error: 'Invalid Ethereum contract address.',
        });
        return;
      }

      const contractName = (body.contractName || '').trim();
      if (!contractName || !contractName.includes(':')) {
        res.status(400).json({
          success: false,
          error:
            'Contract identifier must use "path/to/File.sol:ContractName" format.',
        });
        return;
      }

      let parsedStandardJson: Record<string, unknown>;
      if (typeof body.standardJsonInput === 'string') {
        parsedStandardJson = JSON.parse(body.standardJsonInput) as Record<
          string,
          unknown
        >;
      } else if (
        body.standardJsonInput &&
        typeof body.standardJsonInput === 'object'
      ) {
        parsedStandardJson = body.standardJsonInput;
      } else {
        res.status(400).json({
          success: false,
          error: 'Missing Standard JSON Input object.',
        });
        return;
      }

      if (
        !parsedStandardJson.sources ||
        typeof parsedStandardJson.sources !== 'object'
      ) {
        res.status(400).json({
          success: false,
          error:
            'Uploaded JSON must be a valid Solidity Standard JSON Input (containing a "sources" map).',
        });
        return;
      }

      const rawVersion = (body.compilerVersion || '').trim();
      if (!rawVersion) {
        res.status(400).json({
          success: false,
          error: 'Compiler version is required (e.g. v0.8.28+commit.7893614a).',
        });
        return;
      }

      const normalizedVersion = rawVersion.startsWith('v')
        ? rawVersion.replace(/\.Emscripten\.clang$/, '')
        : `v${rawVersion.replace(/\.Emscripten\.clang$/, '')}`;

      const rawArgs = (body.constructorArguments || '').trim().replace(/^0x/i, '');
      if (rawArgs && (!/^[0-9a-fA-F]+$/.test(rawArgs) || rawArgs.length % 2 !== 0)) {
        res.status(400).json({
          success: false,
          error: 'Constructor arguments must be valid even-length hex bytes.',
        });
        return;
      }

      const chainId = Math.max(1, Number(body.chainId ?? 1) || 1);

      const form = new URLSearchParams({
        module: 'contract',
        action: 'verifysourcecode',
        contractaddress: contractAddress,
        sourceCode: JSON.stringify(parsedStandardJson),
        codeformat: 'solidity-standard-json-input',
        contractname: contractName,
        compilerversion: normalizedVersion,
        constructorArguements: rawArgs,
        apikey: etherscanKey,
      });

      const verifyRes = await fetch(
        `https://api.etherscan.io/v2/api?chainid=${chainId}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
        }
      );

      const verifyJson = (await verifyRes.json()) as {
        status?: string;
        message?: string;
        result?: string;
      };

      if (verifyJson.status === '1') {
        res.json({
          success: true,
          guid: verifyJson.result || null,
          message: verifyJson.message || 'Verification submitted to Etherscan queue.',
          chainId,
          contractAddress,
          etherscanUrl: `https://etherscan.io/address/${contractAddress}#code`,
        });
      } else {
        res.status(400).json({
          success: false,
          error: verifyJson.result || verifyJson.message || 'Etherscan rejected verification.',
        });
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Etherscan verification request failed.';
      res.status(500).json({ success: false, error: message });
    }
  });

  app.get('/api/etherscan/status', async (req, res) => {
    try {
      const etherscanKey = process.env.ETHERSCAN_API_KEY?.trim() || '';
      if (!etherscanKey || etherscanKey.includes('YOUR_ETHERSCAN_API_KEY')) {
        res.status(400).json({
          success: false,
          error: 'Missing ETHERSCAN_API_KEY in server environment (.env).',
        });
        return;
      }

      const guid = String(req.query.guid || '').trim();
      if (!guid) {
        res.status(400).json({ success: false, error: 'Missing verification guid.' });
        return;
      }

      const chainId = Math.max(1, Number(req.query.chainId ?? 1) || 1);
      const url = `https://api.etherscan.io/v2/api?chainid=${chainId}&module=contract&action=checkverifystatus&guid=${encodeURIComponent(
        guid
      )}&apikey=${encodeURIComponent(etherscanKey)}`;

      const statusRes = await fetch(url);
      const statusJson = (await statusRes.json()) as {
        status?: string;
        message?: string;
        result?: string;
      };

      res.json({
        success: statusJson.status === '1',
        status: statusJson.status,
        message: statusJson.message,
        result: statusJson.result,
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to check Etherscan verification status.';
      res.status(500).json({ success: false, error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

createApp();
