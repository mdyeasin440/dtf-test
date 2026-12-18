import React, { useRef, useState } from 'react';
import {
  FileText,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Upload,
  Trash2,
  ListFilter,
  Layers,
  Shirt,
} from 'lucide-react';
import { DesignPreset, LayoutSettings, OrderItem } from '../types';
import { parseBulkInput } from '../utils/nestingEngine';
import { calculateTightTextDimensions } from '../utils/textMeasurement';

interface BulkInputSectionProps {
  presets: DesignPreset[];
  rawText: string;
  setRawText: (text: string) => void;
  parsedOrders: OrderItem[];
  setParsedOrders: React.Dispatch<React.SetStateAction<OrderItem[]>>;
  onGenerateLayout: (orders: OrderItem[]) => void;
  layoutSettings?: LayoutSettings;
  setLayoutSettings?: React.Dispatch<React.SetStateAction<LayoutSettings>>;
}

export const BulkInputSection: React.FC<BulkInputSectionProps> = ({
  presets,
  rawText,
  setRawText,
  parsedOrders,
  setParsedOrders,
  onGenerateLayout,
  layoutSettings,
  setLayoutSettings,
}) => {
  const activeRollWidth = layoutSettings?.rollWidthInches || 23.0;
  const [defaultGarmentSize, setDefaultGarmentSize] = useState<'Adult' | 'Youth' | 'Infant'>('Adult');
  const [batchChestMode, setBatchChestMode] = useState<'preset' | 'on' | 'off'>('preset');
  const [batchChestHeight, setBatchChestHeight] = useState<number>(3.0);
  const [statusFilter, setStatusFilter] = useState<'all' | 'matched' | 'unmatched'>('all');
  const ordersTableCardRef = useRef<HTMLDivElement>(null);

  const presetsMap = new Map<string, DesignPreset>(presets.map((p) => [p.code.toUpperCase(), p]));

  const applyBatchChestToOrders = (orders: OrderItem[], mode: 'preset' | 'on' | 'off', height: number): OrderItem[] => {
    return orders.map((ord) => {
      if (mode === 'on') {
        return { ...ord, hasSmallChestNumber: true, smallChestNumberHeightInches: height };
      }
      if (mode === 'off') {
        return { ...ord, hasSmallChestNumber: false };
      }
      // preset default
      return {
        ...ord,
        hasSmallChestNumber: Boolean(ord.matchedPreset?.hasSmallChestNumber),
        smallChestNumberHeightInches: ord.matchedPreset?.smallChestNumberHeightInches || 3.0,
      };
    });
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setRawText(val);
    const parsed = parseBulkInput(val, presetsMap);
    setParsedOrders(applyBatchChestToOrders(parsed, batchChestMode, batchChestHeight));
  };

  const handleToggleRowChest = (orderId: string) => {
    setParsedOrders((prev) =>
      prev.map((ord) => {
        if (ord.id === orderId) {
          const currentEnabled = Boolean(ord.hasSmallChestNumber ?? ord.matchedPreset?.hasSmallChestNumber);
          return {
            ...ord,
            hasSmallChestNumber: !currentEnabled,
            smallChestNumberHeightInches: ord.smallChestNumberHeightInches || ord.matchedPreset?.smallChestNumberHeightInches || 3.0,
          };
        }
        return ord;
      })
    );
  };

  const handleLoadSample = (sampleNum: number) => {
    let sampleContent = '';
    const sampleNames = ['RONALDO', 'MESSI', 'NEYMAR', 'MBAPPE', 'BELLINGHAM', 'HAALAND', 'SALAH', 'MODRIC', 'KANE', 'DE BRUYNE'];
    const sampleNumbers = ['7', '10', '11', '9', '5', '9', '11', '10', '9', '17'];
    
    if (presets.length > 0) {
      sampleContent = sampleNames.map((name, i) => {
        const p = presets[i % presets.length];
        const num = sampleNumbers[i % sampleNumbers.length];
        const size = i % 4 === 2 ? ', Youth' : i % 4 === 3 ? ', Infant' : '';
        return `${p.code}, ${name}, ${num}${size}`;
      }).join('\n');
    } else {
      sampleContent = `MY-CODE-01, RONALDO, 7\nMY-CODE-01, MESSI, 10\nMY-CODE-02, NEYMAR, 11, Adult\nMY-CODE-02, MBAPPE, 7, Youth`;
    }

    setRawText(sampleContent);
    const parsed = parseBulkInput(sampleContent, presetsMap);
    setParsedOrders(parsed);
    setStatusFilter('all');
  };

  const handleRemapDesignCode = (orderId: string, newPresetCode: string) => {
    const matched = presets.find((p) => p.code === newPresetCode);
    const targetOrder = parsedOrders.find((o) => o.id === orderId);
    const lineMatch = orderId.match(/^order-(\d+)-(\d+)-/);
    const lineIdx = lineMatch ? parseInt(lineMatch[1], 10) : -1;

    // Sync corrected design code back to rawText when updating a single-qty line
    if (matched && lineIdx >= 0 && targetOrder) {
      const siblingCount = parsedOrders.filter((o) => o.id.startsWith(`order-${lineIdx}-`)).length;
      if (siblingCount <= 1) {
        const lines = rawText.split('\n');
        const targetLine = lines[lineIdx];
        if (typeof targetLine === 'string' && targetLine.trim()) {
          const updatedLine = targetLine.replace(/^(\s*)([^,;\t]+)/, `$1${newPresetCode}`);
          if (updatedLine !== targetLine) {
            lines[lineIdx] = updatedLine;
            setRawText(lines.join('\n'));
          }
        }
      }
    }

    setParsedOrders((prev) =>
      prev.map((ord) => {
        if (ord.id === orderId) {
          let scale = 1.0;
          if (ord.garmentSize === 'Youth') scale = 0.8;
          else if (ord.garmentSize === 'Infant') scale = 0.65;

          const activePreset = matched || ord.matchedPreset;
          const nameHeight = (activePreset?.defaultNameHeightInches || 2.2) * scale;
          const numHeight = (activePreset?.defaultNumberHeightInches || 9.5) * scale;
          const tightName = calculateTightTextDimensions(ord.customerName, 'name', activePreset, nameHeight);
          const tightNum = calculateTightTextDimensions(ord.number, 'number', activePreset, numHeight);

          const hasSmallChestNumber =
            batchChestMode === 'on'
              ? true
              : batchChestMode === 'off'
              ? false
              : Boolean(matched?.hasSmallChestNumber);

          return {
            ...ord,
            designCode: newPresetCode || ord.designCode,
            matchedPreset: matched,
            nameWidthInches: tightName.widthInches,
            nameHeightInches: tightName.heightInches,
            numberWidthInches: tightNum.widthInches,
            numberHeightInches: tightNum.heightInches,
            hasSmallChestNumber,
            smallChestNumberHeightInches:
              batchChestMode === 'on'
                ? batchChestHeight
                : matched?.smallChestNumberHeightInches || 3.0,
            status: matched ? 'matched' : 'unmatched_code',
            errorMessage: matched ? undefined : 'Preset not found',
          };
        }
        return ord;
      })
    );
  };

  const handleDeleteUnmatchedOrder = (orderId: string) => {
    const targetOrder = parsedOrders.find((o) => o.id === orderId);
    if (!targetOrder) return;

    const lineMatch = orderId.match(/^order-(\d+)-(\d+)-(.*)$/);
    const parsedLineIdx = lineMatch ? parseInt(lineMatch[1], 10) : -1;
    const lines = rawText.split('\n');

    let removedLineIdx = -1;
    let updatedMultiQtyRawLine: string | null = null;
    const siblingsForLine =
      parsedLineIdx >= 0
        ? parsedOrders.filter((o) => o.id.startsWith(`order-${parsedLineIdx}-`))
        : [];

    if (siblingsForLine.length > 1 && parsedLineIdx >= 0 && typeof lines[parsedLineIdx] === 'string') {
      // Multi-quantity line: decrement the quantity in rawText instead of deleting sibling orders
      const nextQty = siblingsForLine.length - 1;
      const lineParts = lines[parsedLineIdx].split(/([,;\t]+)/);
      // Parts with separators captured: col0=0, sep=1, col1=2, sep=3, col2=4, sep=5, col3=6, sep=7, col4=8
      if (lineParts.length >= 9) {
        lineParts[8] = ` ${nextQty}`;
        lines[parsedLineIdx] = lineParts.join('');
        updatedMultiQtyRawLine = lines[parsedLineIdx].trim();
        setRawText(lines.join('\n'));
      }
    } else {
      // Single-quantity line: remove the matching line from rawText
      if (parsedLineIdx >= 0 && lines[parsedLineIdx]?.trim() === targetOrder.rawLine) {
        removedLineIdx = parsedLineIdx;
      } else {
        removedLineIdx = lines.findIndex((line) => line.trim() === targetOrder.rawLine);
      }

      if (removedLineIdx >= 0) {
        lines.splice(removedLineIdx, 1);
        setRawText(lines.join('\n'));
      }
    }

    setParsedOrders((prev) =>
      prev
        .filter((ord) => ord.id !== orderId)
        .map((ord) => {
          let nextOrd = ord;
          if (
            updatedMultiQtyRawLine !== null &&
            parsedLineIdx >= 0 &&
            ord.id.startsWith(`order-${parsedLineIdx}-`)
          ) {
            nextOrd = { ...nextOrd, rawLine: updatedMultiQtyRawLine };
          }
          if (removedLineIdx >= 0) {
            const m = nextOrd.id.match(/^order-(\d+)-(\d+)-(.*)$/);
            if (m) {
              const idx = parseInt(m[1], 10);
              if (idx > removedLineIdx) {
                nextOrd = {
                  ...nextOrd,
                  id: `order-${idx - 1}-${m[2]}-${m[3]}`,
                };
              }
            }
          }
          return nextOrd;
        })
    );
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      setRawText(content);
      const parsed = parseBulkInput(content, presetsMap);
      setParsedOrders(parsed);
      setStatusFilter('all');
    };
    reader.readAsText(file);
  };

  const handleSelectFilter = (nextFilter: 'all' | 'matched' | 'unmatched') => {
    setStatusFilter((prev) => (prev === nextFilter && nextFilter !== 'all' ? 'all' : nextFilter));
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      ordersTableCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const matchedCount = parsedOrders.filter((o) => o.status === 'matched').length;
  const unmatchedCount = parsedOrders.filter((o) => o.status === 'unmatched_code').length;

  const filteredOrderEntries = parsedOrders
    .map((ord, index) => ({ ord, originalIndex: index }))
    .filter(({ ord }) => {
      if (statusFilter === 'matched') return ord.status === 'matched';
      if (statusFilter === 'unmatched') return ord.status === 'unmatched_code';
      return true;
    });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      {/* Title & Description */}
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tighter text-white uppercase flex items-center space-x-2">
            <FileText className="w-6 h-6 text-red-500" />
            <span>Bulk Order Data Input</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-1 font-mono">
            Paste comma-separated order lists. Each line is automatically matched with your team design database specifications.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left Column: Text Area Input */}
        <div className="lg:col-span-6 space-y-4">
          <div className="bg-zinc-900/50 rounded-xl border border-zinc-800 p-5 shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <label className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 flex items-center space-x-2">
                <span>Paste Order Lines</span>
                <span className="text-[10px] text-zinc-500 font-mono font-normal">
                  ([Design Code], [Name], [Number], [Optional Size])
                </span>
              </label>

              <div className="flex items-center space-x-2">
                <button
                  onClick={() => handleLoadSample(1)}
                  className="text-xs font-semibold px-2.5 py-1 bg-red-600/10 text-red-400 border border-red-500/30 rounded hover:bg-red-600/20 transition-all uppercase tracking-wider text-[10px]"
                >
                  Load Sample Batch
                </button>
              </div>
            </div>

            <textarea
              rows={14}
              value={rawText}
              onChange={handleTextChange}
              placeholder={`[DESIGN_CODE], RONALDO, 7\n[DESIGN_CODE], MESSI, 10\n[DESIGN_CODE], NEYMAR, 11, Adult\n[DESIGN_CODE], MBAPPE, 7, Youth`}
              className="w-full bg-zinc-950 text-zinc-300 font-mono text-xs p-4 rounded-lg border border-zinc-800 focus:border-zinc-600 focus:outline-none placeholder:text-zinc-600 leading-relaxed resize-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 mt-3 text-xs text-zinc-400">
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                <button
                  type="button"
                  onClick={() => handleSelectFilter('all')}
                  className={`px-2 py-1 rounded border transition-all cursor-pointer ${
                    statusFilter === 'all'
                      ? 'bg-zinc-800 text-white border-zinc-600 font-bold'
                      : 'bg-zinc-950/60 text-zinc-400 border-zinc-800 hover:text-white'
                  }`}
                  title="Show all parsed orders"
                >
                  Total Items: <strong className="text-white">{parsedOrders.length}</strong>
                </button>

                {matchedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleSelectFilter('matched')}
                    className={`px-2 py-1 rounded border font-mono flex items-center space-x-1 transition-all cursor-pointer ${
                      statusFilter === 'matched'
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400 font-bold shadow'
                        : 'bg-emerald-950/20 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/15'
                    }`}
                    title="Click to filter only Matched orders"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{matchedCount} Matched</span>
                  </button>
                )}

                {unmatchedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleSelectFilter('unmatched')}
                    className={`px-2 py-1 rounded border font-mono flex items-center space-x-1 transition-all cursor-pointer ${
                      statusFilter === 'unmatched'
                        ? 'bg-amber-500 text-zinc-950 border-amber-400 font-extrabold shadow'
                        : 'bg-amber-500/10 text-amber-400 border-amber-500/40 hover:bg-amber-500/20'
                    }`}
                    title="Click to show only Unmatched orders"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>{unmatchedCount} Unmatched</span>
                  </button>
                )}
              </div>

              <div className="flex items-center space-x-2">
                <label className="flex items-center space-x-1 text-zinc-400 hover:text-white cursor-pointer text-xs">
                  <Upload className="w-3.5 h-3.5 text-red-400" />
                  <span>Import CSV/TXT</span>
                  <input type="file" accept=".txt,.csv" onChange={handleFileUpload} className="hidden" />
                </label>
                <button
                  onClick={() => {
                    setRawText('');
                    setParsedOrders([]);
                    setStatusFilter('all');
                  }}
                  className="text-zinc-500 hover:text-red-400 p-1"
                  title="Clear Input"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Sizing & Batch Options */}
          <div className="bg-zinc-900/50 rounded-xl border border-zinc-800 p-5 shadow-xl space-y-4">
            <div>
              <h3 className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-3">
                Batch Scale & Garment Sizing Preset
              </h3>
              <div className="grid grid-cols-3 gap-3">
                {(['Adult', 'Youth', 'Infant'] as const).map((sz) => (
                  <button
                    key={sz}
                    onClick={() => setDefaultGarmentSize(sz)}
                    className={`p-3 rounded-lg border text-center transition-all ${
                      defaultGarmentSize === sz
                        ? 'bg-red-600/10 border-red-500/30 text-red-400 font-bold'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-white'
                    }`}
                  >
                    <div className="text-xs font-bold uppercase tracking-wider">{sz} Size</div>
                    <div className="text-[10px] text-zinc-500 mt-0.5 font-mono">
                      {sz === 'Adult' ? '100% (12" Name / 9.5" Num)' : sz === 'Youth' ? '80% (9.6" Name / 7.6" Num)' : '65% (7.8" Name / 6.1" Num)'}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Small / Chest Numbers (World Cup Style Front Number) Batch Controls */}
            <div className="pt-3 border-t border-zinc-800/80">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center space-x-2">
                  <Shirt className="w-4 h-4 text-emerald-400" />
                  <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-300">
                    Front / Chest Numbers (World Cup Style)
                  </span>
                </div>
                <span className="text-[9px] font-mono font-bold text-emerald-400 bg-emerald-950/60 border border-emerald-500/40 px-2 py-0.5 rounded">
                  {batchChestMode === 'on' ? `All ON (${batchChestHeight.toFixed(1)}″)` : batchChestMode === 'off' ? 'All OFF' : 'Preset Defaults'}
                </span>
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => {
                    setBatchChestMode('preset');
                    setParsedOrders((prev) => applyBatchChestToOrders(prev, 'preset', batchChestHeight));
                  }}
                  className={`flex-1 py-1.5 px-2 text-[10px] font-mono font-bold uppercase rounded border transition-all ${
                    batchChestMode === 'preset'
                      ? 'bg-zinc-800 text-white border-zinc-600'
                      : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-white'
                  }`}
                >
                  Preset Auto
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setBatchChestMode('on');
                    setParsedOrders((prev) => applyBatchChestToOrders(prev, 'on', batchChestHeight));
                  }}
                  className={`flex-1 py-1.5 px-2 text-[10px] font-mono font-bold uppercase rounded border transition-all ${
                    batchChestMode === 'on'
                      ? 'bg-emerald-600 text-white border-emerald-500 shadow'
                      : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-emerald-400'
                  }`}
                >
                  Force All ON
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setBatchChestMode('off');
                    setParsedOrders((prev) => applyBatchChestToOrders(prev, 'off', batchChestHeight));
                  }}
                  className={`flex-1 py-1.5 px-2 text-[10px] font-mono font-bold uppercase rounded border transition-all ${
                    batchChestMode === 'off'
                      ? 'bg-red-600/30 text-red-300 border-red-500/60 shadow'
                      : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-white'
                  }`}
                >
                  Force All OFF
                </button>

                {batchChestMode === 'on' && (
                  <div className="flex items-center space-x-1 pl-2 border-l border-zinc-800">
                    <input
                      type="number"
                      step="0.1"
                      min="1.5"
                      max="5.0"
                      value={batchChestHeight}
                      onChange={(e) => {
                        const h = parseFloat(e.target.value) || 3.0;
                        setBatchChestHeight(h);
                        setParsedOrders((prev) => applyBatchChestToOrders(prev, 'on', h));
                      }}
                      className="w-16 bg-zinc-950 text-emerald-400 px-2 py-1 rounded border border-emerald-500/50 text-xs font-mono font-bold text-center"
                    />
                    <span className="text-[10px] font-mono text-zinc-400">Inches</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Parsed Orders Table & Process Button */}
        <div ref={ordersTableCardRef} className="lg:col-span-6 space-y-4">
          <div className="bg-zinc-900/50 rounded-xl border border-zinc-800 p-5 shadow-xl flex flex-col justify-between min-h-[480px]">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center space-x-2">
                  <ListFilter className="w-4 h-4 text-red-400" />
                  <span>
                    {statusFilter === 'unmatched'
                      ? `Unmatched Orders (${filteredOrderEntries.length})`
                      : statusFilter === 'matched'
                      ? `Matched Orders (${filteredOrderEntries.length})`
                      : `Parsed Orders Table (${parsedOrders.length})`}
                  </span>
                </h3>

                <div className="flex items-center space-x-2 text-xs font-mono">
                  <span className="text-zinc-400">Target Roll:</span>
                  {setLayoutSettings ? (
                    <div className="flex items-center space-x-1 bg-zinc-950 p-0.5 rounded border border-zinc-800">
                      <button
                        type="button"
                        onClick={() => setLayoutSettings((prev) => ({ ...prev, rollWidthInches: 23.0 }))}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold transition-all ${
                          activeRollWidth === 23.0
                            ? 'bg-red-600 text-white shadow'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                        title="23-inch Standard DTF Roll (60cm)"
                      >
                        23" (Standard)
                      </button>
                      <button
                        type="button"
                        onClick={() => setLayoutSettings((prev) => ({ ...prev, rollWidthInches: 39.0 }))}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold transition-all ${
                          activeRollWidth === 39.0
                            ? 'bg-red-600 text-white shadow'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                        title="39-inch Wide DTF Roll (100cm)"
                      >
                        39" (Wide)
                      </button>
                    </div>
                  ) : (
                    <strong className="text-white">{activeRollWidth}" Roll Width</strong>
                  )}
                </div>
              </div>

              {parsedOrders.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3 bg-zinc-950/70 p-1.5 rounded-lg border border-zinc-800 font-mono text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setStatusFilter('all')}
                      className={`px-2.5 py-1 rounded transition-all ${
                        statusFilter === 'all'
                          ? 'bg-zinc-800 text-white font-bold shadow'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      All ({parsedOrders.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setStatusFilter('matched')}
                      className={`px-2.5 py-1 rounded transition-all ${
                        statusFilter === 'matched'
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold'
                          : 'text-zinc-400 hover:text-emerald-300'
                      }`}
                    >
                      Matched ({matchedCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setStatusFilter('unmatched')}
                      className={`px-2.5 py-1 rounded flex items-center space-x-1 transition-all ${
                        statusFilter === 'unmatched'
                          ? 'bg-amber-500 text-zinc-950 font-extrabold shadow'
                          : unmatchedCount > 0
                          ? 'text-amber-400 hover:bg-amber-500/15'
                          : 'text-zinc-500'
                      }`}
                    >
                      {unmatchedCount > 0 && <AlertTriangle className="w-3 h-3" />}
                      <span>Unmatched ({unmatchedCount})</span>
                    </button>
                  </div>

                  {statusFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setStatusFilter('all')}
                      className="text-[10px] text-zinc-400 hover:text-white px-2 py-0.5 underline"
                    >
                      Show All
                    </button>
                  )}
                </div>
              )}

              {parsedOrders.length === 0 ? (
                <div className="bg-zinc-950 rounded-xl border border-dashed border-zinc-800 p-12 text-center flex flex-col items-center justify-center">
                  <Layers className="w-10 h-10 text-zinc-600 mb-3" />
                  <p className="text-zinc-400 text-xs font-bold uppercase tracking-wider">No Orders Parsed Yet</p>
                  <p className="text-zinc-500 text-xs mt-1 max-w-sm font-mono">
                    Paste your order lines in the box on the left or click "Load Sample Batch" to test auto-nesting.
                  </p>
                </div>
              ) : filteredOrderEntries.length === 0 ? (
                <div className="bg-zinc-950 rounded-xl border border-dashed border-emerald-500/30 p-10 text-center flex flex-col items-center justify-center space-y-3">
                  <CheckCircle2 className="w-9 h-9 text-emerald-400" />
                  <div>
                    <p className="text-emerald-300 text-xs font-bold uppercase tracking-wider">
                      {statusFilter === 'unmatched'
                        ? 'No Unmatched Orders Remaining'
                        : 'No Orders Match This Filter'}
                    </p>
                    <p className="text-zinc-400 text-xs mt-1 font-mono">
                      {statusFilter === 'unmatched'
                        ? 'Every order line has a valid matched design preset.'
                        : 'Switch back to All orders to inspect the full batch.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('all')}
                    className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-mono font-bold rounded border border-zinc-700"
                  >
                    Show All {parsedOrders.length} Orders
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[380px] overflow-y-auto rounded-lg border border-zinc-800">
                  <table className="w-full text-left text-xs text-zinc-300">
                    <thead className="bg-zinc-950 text-zinc-500 uppercase font-mono text-[10px] sticky top-0 border-b border-zinc-800 z-10">
                      <tr>
                        <th className="p-3">#</th>
                        <th className="p-3">Design Code</th>
                        <th className="p-3">Name</th>
                        <th className="p-3">Num</th>
                        <th className="p-3">Size</th>
                        <th className="p-3">Dimensions</th>
                        <th className="p-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/60 font-mono bg-zinc-950/60">
                      {filteredOrderEntries.map(({ ord, originalIndex }) => (
                        <tr
                          key={ord.id}
                          className={`transition-colors ${
                            ord.status === 'unmatched_code'
                              ? 'bg-amber-950/20 hover:bg-amber-950/35'
                              : 'hover:bg-zinc-800/50'
                          }`}
                        >
                          <td className="p-3 text-zinc-500 font-bold">{originalIndex + 1}</td>
                          <td className="p-3 font-bold">
                            {ord.status === 'matched' ? (
                              <span className="text-red-400">{ord.designCode}</span>
                            ) : (
                              <div className="space-y-1">
                                {ord.designCode && (
                                  <div className="text-[10px] text-amber-300/90 font-mono">
                                    Unknown: <span className="underline">{ord.designCode}</span>
                                  </div>
                                )}
                                <select
                                  value=""
                                  onChange={(e) => handleRemapDesignCode(ord.id, e.target.value)}
                                  className="bg-amber-950 text-amber-200 border border-amber-500/60 rounded px-1.5 py-1 text-xs focus:outline-none max-w-[190px]"
                                >
                                  <option value="">Fix Code ({ord.designCode || 'Empty'})...</option>
                                  {presets.map((p) => (
                                     <option key={p.id} value={p.code}>
                                       {p.code} ({p.teamName})
                                     </option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </td>
                          <td className="p-3 text-white font-bold tracking-wider uppercase">{ord.customerName}</td>
                          <td className="p-3 text-red-500 font-black text-sm">
                            <div className="flex items-center space-x-1.5">
                              <span>{ord.number}</span>
                              {Boolean(ord.hasSmallChestNumber ?? ord.matchedPreset?.hasSmallChestNumber) && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleRowChest(ord.id)}
                                  title="Chest number enabled for front of jersey. Click to toggle."
                                  className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/30 transition-all flex items-center space-x-1"
                                >
                                  <Shirt className="w-2.5 h-2.5" />
                                  <span>Front</span>
                                </button>
                              )}
                              {!Boolean(ord.hasSmallChestNumber ?? ord.matchedPreset?.hasSmallChestNumber) && ord.number && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleRowChest(ord.id)}
                                  title="Add small chest number for front of jersey"
                                  className="text-[9px] font-mono text-zinc-600 hover:text-zinc-400 px-1 py-0.5 rounded border border-dashed border-zinc-800 hover:border-zinc-600 transition-all"
                                >
                                  +Front
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="p-3 text-zinc-400">{ord.garmentSize}</td>
                          <td className="p-3 text-zinc-400 text-[11px]">
                            <div>{ord.nameWidthInches}" x {ord.nameHeightInches}" Name</div>
                            <div>{ord.numberWidthInches}" x {ord.numberHeightInches}" Back Num</div>
                            {Boolean(ord.hasSmallChestNumber ?? ord.matchedPreset?.hasSmallChestNumber) && (
                              <div className="text-emerald-400 font-bold flex items-center space-x-1 mt-0.5">
                                <Shirt className="w-3 h-3 text-emerald-400 shrink-0" />
                                <span>{(ord.smallChestNumberHeightInches || ord.matchedPreset?.smallChestNumberHeightInches || 3.0).toFixed(1)}″ Front Chest Num</span>
                              </div>
                            )}
                          </td>
                          <td className="p-3">
                            {ord.status === 'matched' ? (
                              <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Matched</span>
                              </span>
                            ) : (
                              <div className="flex items-center gap-2">
                                <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-amber-500/10 text-amber-400 border border-amber-500/30">
                                  <AlertTriangle className="w-3 h-3" />
                                  <span>Unmatched</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUnmatchedOrder(ord.id)}
                                  title="Delete this unmatched order and remove its line from Paste Order Lines"
                                  aria-label={`Delete unmatched order ${ord.customerName || ord.designCode || originalIndex + 1}`}
                                  className="p-1.5 rounded text-zinc-400 hover:text-red-400 hover:bg-red-500/15 border border-transparent hover:border-red-500/30 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Bottom Generate Layout Action Bar */}
            <div className="pt-4 border-t border-zinc-800">
              <button
                disabled={parsedOrders.length === 0}
                onClick={() => onGenerateLayout(parsedOrders)}
                className={`w-full py-3 px-6 rounded-lg font-bold text-xs uppercase tracking-wider flex items-center justify-center space-x-3 transition-all ${
                  parsedOrders.length > 0
                    ? 'bg-red-600 hover:bg-red-500 text-white shadow-lg shadow-red-900/30 cursor-pointer'
                    : 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
                }`}
              >
                <Sparkles className="w-4 h-4 text-white" />
                <span>Generate Sheet & {activeRollWidth}" DTF Roll Layout</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
