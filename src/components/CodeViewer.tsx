import { useState } from 'react';
import { Check, Copy, Download, RotateCcw } from 'lucide-react';
import type { ProjectFile } from '../lib/hardhatBundle';

interface CodeViewerProps {
  files: ProjectFile[];
  selectedPath: string;
  onSelectPath: (path: string) => void;
  customSolidity: string | null;
  onChangeCustomSolidity: (code: string | null) => void;
  onCompileSolidity: () => void;
  isCompiling: boolean;
}

export function CodeViewer({
  files,
  selectedPath,
  onSelectPath,
  customSolidity,
  onChangeCustomSolidity,
  onCompileSolidity,
  isCompiling,
}: CodeViewerProps) {
  const [copied, setCopied] = useState(false);
  const [editMode, setEditMode] = useState(false);

  const activeFile = files.find((f) => f.path === selectedPath) || files[0];
  const isSolidity = activeFile.language === 'solidity';
  const displayContent =
    isSolidity && customSolidity !== null ? customSolidity : activeFile.content;

  const lines = displayContent.split('\n');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(displayContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted contexts
    }
  };

  const handleDownloadSingle = () => {
    const blob = new Blob([displayContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile.path.split('/').pop() || 'file.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 border border-slate-200 bg-white rounded-lg overflow-hidden">
      <div className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/70">
        <div className="px-4 py-3 border-b border-slate-200">
          <h2 className="text-xs font-semibold text-slate-700 tracking-wide">
            Hardhat Workspace Files
          </h2>
        </div>
        <nav aria-label="Project files" className="divide-y divide-slate-100">
          {files.map((file) => {
            const isActive = file.path === activeFile.path;
            return (
              <button
                key={file.path}
                type="button"
                onClick={() => {
                  onSelectPath(file.path);
                  setEditMode(false);
                }}
                className={`w-full text-left px-4 py-2.5 text-xs font-mono transition-colors flex items-center justify-between gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  isActive
                    ? 'bg-blue-50/80 text-blue-800 font-medium'
                    : 'text-slate-700 hover:bg-slate-100/80'
                }`}
              >
                <span className="truncate">{file.path}</span>
                {file.language === 'solidity' && customSolidity !== null && (
                  <span className="text-[11px] font-sans text-amber-700 shrink-0">
                    Edited
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="lg:col-span-9 flex flex-col min-w-0">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-white">
          <div className="min-w-0">
            <div className="text-sm font-mono font-medium text-slate-900 truncate">
              {activeFile.path}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">{activeFile.description}</p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isSolidity && (
              <>
                <button
                  type="button"
                  onClick={() => setEditMode((prev) => !prev)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  {editMode ? 'View Formatted' : 'Edit Solidity'}
                </button>
                {customSolidity !== null && (
                  <button
                    type="button"
                    onClick={() => onChangeCustomSolidity(null)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onCompileSolidity}
                  disabled={isCompiling}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  {isCompiling ? 'Compiling...' : 'Compile Contract'}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleCopy}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownloadSingle}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Save</span>
            </button>
          </div>
        </div>

        {editMode && isSolidity ? (
          <textarea
            value={displayContent}
            onChange={(e) => onChangeCustomSolidity(e.target.value)}
            spellCheck={false}
            aria-label="Solidity contract editor"
            className="w-full h-[560px] p-5 bg-slate-900 text-slate-100 font-mono text-xs leading-6 focus:outline-none resize-none"
          />
        ) : (
          <div className="bg-slate-900 text-slate-100 overflow-x-auto max-h-[560px] overflow-y-auto">
            <table className="w-full border-collapse font-mono text-xs leading-6">
              <tbody>
                {lines.map((line, index) => (
                  <tr key={index} className="hover:bg-slate-800/60">
                    <td className="select-none text-right pr-4 pl-4 text-slate-500 w-12 align-top tabular-nums">
                      {index + 1}
                    </td>
                    <td className="pr-6 text-slate-100 whitespace-pre">{line || ' '}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
