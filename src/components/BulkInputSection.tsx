import React, { useRef, useState } from 'react';
import {
  FileText,
  LayoutGrid,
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
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
      {/* Title & Description */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#DEDEDE] flex items-center gap-2.5">
            <span className="p-2 rounded-2xl bg-[#2A2A2A] border border-white/[0.06] text-[#F25623] shadow-sm">
              <FileText className="w-5 h-5" strokeWidth={1.75} />
            </span>
            <span>Bulk Order Data Input</span>
          </h1>
          <p className="text-xs sm:text-[13px] text-[#9E9E9E] mt-1.5">
            Paste comma-separated order lists. Each line is automatically matched with your team design database specifications.
          </p>
        </div>
      </div>

      {/* Connected Bento Workspace Container */}
      <div className="bento-shell p-3 sm:p-4 lg:p-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-5 items-stretch">
          {/* Left Column: Text Area Input + Batch Sizing */}
          <div className="lg:col-span-6 flex flex-col gap-4">
            {/* Paste Order Lines Card */}
            <div className="bento-card p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-[#DEDEDE] flex flex-wrap items-center gap-2">
                  <span>Paste Order Lines</span>
                  <span className="text-[11px] text-[#8E8E8E] font-mono font-normal">
                    ([Design Code], [Name], [Number], [Optional Size])
                  </span>
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleLoadSample(1)}
                    title="Load Sample Batch — Fill editor with sample jersey orders"
                    className="text-xs font-semibold px-3 py-1.5 bg-[#363636] hover:bg-[#4D4D4D] text-[#DEDEDE] border border-white/[0.08] rounded-xl transition-all duration-200 cursor-pointer active:scale-[0.98]"
                  >
                    Load Sample Batch
                  </button>
                </div>
              </div>

              <textarea
                rows={13}
                value={rawText}
                onChange={handleTextChange}
                placeholder={`[DESIGN_CODE], RONALDO, 7\n[DESIGN_CODE], MESSI, 10\n[DESIGN_CODE], NEYMAR, 11, Adult\n[DESIGN_CODE], MBAPPE, 7, Youth`}
                className="w-full bg-[#171717] text-[#DEDEDE] font-mono text-xs p-4 rounded-2xl border border-white/[0.06] focus:border-[#F25623]/60 focus:outline-none placeholder:text-[#666666] leading-relaxed resize-none transition-colors"
              />

              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5 text-xs">
                <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-xs">
                  <button
                    type="button"
                    onClick={() => handleSelectFilter('all')}
                    className={`px-3 py-1.5 rounded-xl border transition-all duration-200 cursor-pointer ${
                      statusFilter === 'all'
                        ? 'bg-[#4D4D4D] text-white border-white/15 font-semibold'
                        : 'bg-[#1E1E1E] text-[#A8A8A8] border-white/[0.06] hover:text-[#DEDEDE]'
                    }`}
                    title="Show all parsed orders"
                  >
                    Total Items: <strong className="text-[#DEDEDE]">{parsedOrders.length}</strong>
                  </button>

                  {matchedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => handleSelectFilter('matched')}
                      className={`px-3 py-1.5 rounded-xl border font-mono flex items-center gap-1.5 transition-all duration-200 cursor-pointer ${
                        statusFilter === 'matched'
                          ? 'bg-[#6FCF97]/20 text-[#98E2B7] border-[#6FCF97]/40 font-semibold'
                          : 'bg-[#6FCF97]/10 text-[#7CD4A0] border-[#6FCF97]/20 hover:bg-[#6FCF97]/18'
                      }`}
                      title="Click to filter only Matched orders"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>{matchedCount} Matched</span>
                    </button>
                  )}

                  {unmatchedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => handleSelectFilter('unmatched')}
                      className={`px-3 py-1.5 rounded-xl border font-mono flex items-center gap-1.5 transition-all duration-200 cursor-pointer ${
                        statusFilter === 'unmatched'
                          ? 'bg-[#E2B93B] text-[#171717] border-[#E2B93B] font-bold'
                          : 'bg-[#E2B93B]/12 text-[#E8C468] border-[#E2B93B]/25 hover:bg-[#E2B93B]/20'
                      }`}
                      title="Click to show only Unmatched orders"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>{unmatchedCount} Unmatched</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <label
                    title="Import CSV or TXT order list file"
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#353535] hover:bg-[#4D4D4D] text-[#DEDEDE] cursor-pointer text-xs font-medium border border-white/[0.06] transition-all duration-200"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#F25623]" strokeWidth={1.75} />
                    <span>Import CSV/TXT</span>
                    <input type="file" accept=".txt,.csv" onChange={handleFileUpload} className="hidden" />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setRawText('');
                      setParsedOrders([]);
                      setStatusFilter('all');
                    }}
                    className="p-2 rounded-xl bg-[#1E1E1E] hover:bg-[#EB5757]/15 text-[#9E9E9E] hover:text-[#EB5757] border border-white/[0.06] transition-colors cursor-pointer"
                    title="Clear Input — Remove all order lines"
                    aria-label="Clear Input"
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                </div>
              </div>
            </div>

            {/* Sizing & Batch Options */}
            <div className="bento-card p-5 space-y-4">
              <div>
                <h3 className="text-xs font-semibold text-[#DEDEDE] mb-3">
                  Batch Scale &amp; Garment Sizing Preset
                </h3>
                <div className="grid grid-cols-3 gap-2.5">
                  {(['Adult', 'Youth', 'Infant'] as const).map((sz) => (
                    <button
                      type="button"
                      key={sz}
                      onClick={() => setDefaultGarmentSize(sz)}
                      title={`Select ${sz} garment scale preset`}
                      className={`p-3 rounded-2xl border text-center transition-all duration-200 cursor-pointer active:scale-[0.98] ${
                        defaultGarmentSize === sz
                          ? 'bg-[#3C3C3C] border-[#F25623]/60 text-white font-semibold shadow-sm'
                          : 'bg-[#1D1D1D] border-white/[0.05] text-[#A8A8A8] hover:text-[#DEDEDE] hover:bg-[#2E2E2E]'
                      }`}
                    >
                      <div className="text-xs font-bold flex items-center justify-center gap-1.5">
                        {defaultGarmentSize === sz && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#F25623]" />
                        )}
                        <span>{sz} Size</span>
                      </div>
                      <div className="text-[10px] text-[#8E8E8E] mt-1 font-mono">
                        {sz === 'Adult' ? '100% (12" / 9.5")' : sz === 'Youth' ? '80% (9.6" / 7.6")' : '65% (7.8" / 6.1")'}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Small / Chest Numbers (World Cup Style Front Number) Batch Controls */}
              <div className="pt-3.5 border-t border-white/[0.06]">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-2">
                    <Shirt className="w-4 h-4 text-[#7CD4A0]" strokeWidth={1.75} />
                    <span className="text-xs font-semibold text-[#DEDEDE]">
                      Front / Chest Numbers (World Cup Style)
                    </span>
                  </div>
                  <span className="text-[10px] font-mono font-semibold text-[#7CD4A0] bg-[#6FCF97]/10 border border-[#6FCF97]/25 px-2.5 py-0.5 rounded-lg">
                    {batchChestMode === 'on' ? `All ON (${batchChestHeight.toFixed(1)}″)` : batchChestMode === 'off' ? 'All OFF' : 'Preset Defaults'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setBatchChestMode('preset');
                      setParsedOrders((prev) => applyBatchChestToOrders(prev, 'preset', batchChestHeight));
                    }}
                    title="Use each preset's chest number setting"
                    className={`flex-1 py-2 px-2.5 text-[11px] font-semibold rounded-xl border transition-all duration-200 cursor-pointer ${
                      batchChestMode === 'preset'
                        ? 'bg-[#4D4D4D] text-white border-white/15'
                        : 'bg-[#1D1D1D] text-[#A8A8A8] border-white/[0.05] hover:text-[#DEDEDE]'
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
                    title="Enable front chest numbers for all orders"
                    className={`flex-1 py-2 px-2.5 text-[11px] font-semibold rounded-xl border transition-all duration-200 cursor-pointer ${
                      batchChestMode === 'on'
                        ? 'bg-[#6FCF97]/20 text-[#98E2B7] border-[#6FCF97]/40'
                        : 'bg-[#1D1D1D] text-[#A8A8A8] border-white/[0.05] hover:text-[#7CD4A0]'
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
                    title="Disable front chest numbers for all orders"
                    className={`flex-1 py-2 px-2.5 text-[11px] font-semibold rounded-xl border transition-all duration-200 cursor-pointer ${
                      batchChestMode === 'off'
                        ? 'bg-[#EB5757]/18 text-[#F29B9B] border-[#EB5757]/35'
                        : 'bg-[#1D1D1D] text-[#A8A8A8] border-white/[0.05] hover:text-[#DEDEDE]'
                    }`}
                  >
                    Force All OFF
                  </button>

                  {batchChestMode === 'on' && (
                    <div className="flex items-center gap-1.5 pl-2 border-l border-white/[0.08]">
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
                        title="Chest number height in inches"
                        className="w-16 bg-[#171717] text-[#7CD4A0] px-2 py-1.5 rounded-xl border border-[#6FCF97]/35 text-xs font-mono font-bold text-center focus:outline-none"
                      />
                      <span className="text-[11px] font-mono text-[#9E9E9E]">in</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Parsed Orders Table & Process Button */}
          <div ref={ordersTableCardRef} className="lg:col-span-6 flex flex-col">
            <div className="bento-card p-5 flex-1 flex flex-col justify-between min-h-[500px]">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3.5">
                  <h3 className="text-sm font-bold text-[#DEDEDE] flex items-center gap-2">
                    <ListFilter className="w-4 h-4 text-[#F25623]" strokeWidth={1.75} />
                    <span>
                      {statusFilter === 'unmatched'
                        ? `Unmatched Orders (${filteredOrderEntries.length})`
                        : statusFilter === 'matched'
                        ? `Matched Orders (${filteredOrderEntries.length})`
                        : `Parsed Orders Table (${parsedOrders.length})`}
                    </span>
                  </h3>

                  <div className="flex items-center gap-2 text-xs font-mono">
                    <span className="text-[#9E9E9E]">Target Roll:</span>
                    {setLayoutSettings ? (
                      <div className="flex items-center gap-1 bg-[#1B1B1B] p-1 rounded-xl border border-white/[0.06]">
                        <button
                          type="button"
                          onClick={() => setLayoutSettings((prev) => ({ ...prev, rollWidthInches: 23.0 }))}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all duration-200 cursor-pointer ${
                            activeRollWidth === 23.0
                              ? 'bg-[#F25623] text-white shadow-sm'
                              : 'text-[#A8A8A8] hover:text-[#DEDEDE]'
                          }`}
                          title="23-inch Standard DTF Roll (60cm)"
                        >
                          23" (Standard)
                        </button>
                        <button
                          type="button"
                          onClick={() => setLayoutSettings((prev) => ({ ...prev, rollWidthInches: 39.0 }))}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all duration-200 cursor-pointer ${
                            activeRollWidth === 39.0
                              ? 'bg-[#F25623] text-white shadow-sm'
                              : 'text-[#A8A8A8] hover:text-[#DEDEDE]'
                          }`}
                          title="39-inch Wide DTF Roll (100cm)"
                        >
                          39" (Wide)
                        </button>
                      </div>
                    ) : (
                      <strong className="text-[#DEDEDE]">{activeRollWidth}" Roll Width</strong>
                    )}
                  </div>
                </div>

                {parsedOrders.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5 bg-[#1B1B1B] p-1.5 rounded-2xl border border-white/[0.06] font-mono text-[11px]">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setStatusFilter('all')}
                        title="Show all parsed orders"
                        className={`px-3 py-1.5 rounded-xl transition-all duration-200 cursor-pointer ${
                          statusFilter === 'all'
                            ? 'bg-[#4D4D4D] text-white font-semibold'
                            : 'text-[#A8A8A8] hover:text-[#DEDEDE]'
                        }`}
                      >
                        All ({parsedOrders.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setStatusFilter('matched')}
                        title="Filter matched orders"
                        className={`px-3 py-1.5 rounded-xl transition-all duration-200 cursor-pointer ${
                          statusFilter === 'matched'
                            ? 'bg-[#6FCF97]/20 text-[#98E2B7] border border-[#6FCF97]/35 font-semibold'
                            : 'text-[#A8A8A8] hover:text-[#7CD4A0]'
                        }`}
                      >
                        Matched ({matchedCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setStatusFilter('unmatched')}
                        title="Filter unmatched orders"
                        className={`px-3 py-1.5 rounded-xl flex items-center gap-1.5 transition-all duration-200 cursor-pointer ${
                          statusFilter === 'unmatched'
                            ? 'bg-[#E2B93B] text-[#171717] font-bold'
                            : unmatchedCount > 0
                            ? 'text-[#E8C468] hover:bg-[#E2B93B]/15'
                            : 'text-[#777777]'
                        }`}
                      >
                        {unmatchedCount > 0 && <AlertTriangle className="w-3 h-3" strokeWidth={1.75} />}
                        <span>Unmatched ({unmatchedCount})</span>
                      </button>
                    </div>

                    {statusFilter !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setStatusFilter('all')}
                        className="text-[11px] text-[#A8A8A8] hover:text-[#DEDEDE] px-2.5 py-1 underline cursor-pointer"
                      >
                        Show All
                      </button>
                    )}
                  </div>
                )}

                {parsedOrders.length === 0 ? (
                  <div className="bg-[#1B1B1B] rounded-2xl border border-dashed border-white/[0.1] p-12 text-center flex flex-col items-center justify-center">
                    <Layers className="w-10 h-10 text-[#666666] mb-3" strokeWidth={1.6} />
                    <p className="text-[#DEDEDE] text-xs font-semibold">No Orders Parsed Yet</p>
                    <p className="text-[#8E8E8E] text-xs mt-1.5 max-w-sm">
                      Paste your order lines in the box on the left or click &quot;Load Sample Batch&quot; to test auto-nesting.
                    </p>
                  </div>
                ) : filteredOrderEntries.length === 0 ? (
                  <div className="bg-[#1B1B1B] rounded-2xl border border-dashed border-[#6FCF97]/25 p-10 text-center flex flex-col items-center justify-center space-y-3">
                    <CheckCircle2 className="w-9 h-9 text-[#7CD4A0]" strokeWidth={1.75} />
                    <div>
                      <p className="text-[#98E2B7] text-xs font-semibold">
                        {statusFilter === 'unmatched'
                          ? 'No Unmatched Orders Remaining'
                          : 'No Orders Match This Filter'}
                      </p>
                      <p className="text-[#9E9E9E] text-xs mt-1">
                        {statusFilter === 'unmatched'
                          ? 'Every order line has a valid matched design preset.'
                          : 'Switch back to All orders to inspect the full batch.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setStatusFilter('all')}
                      className="px-3.5 py-1.5 bg-[#383838] hover:bg-[#4D4D4D] text-[#DEDEDE] text-xs font-semibold rounded-xl border border-white/[0.08] cursor-pointer"
                    >
                      Show All {parsedOrders.length} Orders
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[400px] overflow-y-auto rounded-2xl border border-white/[0.06] bg-[#1B1B1B]">
                    <table className="w-full text-left text-[11px] text-[#DEDEDE]">
                      <thead className="bg-[#212121] text-[#8E8E8E] font-mono text-[10px] sticky top-0 border-b border-white/[0.06] z-10">
                        <tr>
                          <th className="px-1.5 py-2.5 font-semibold">#</th>
                          <th className="px-1.5 py-2.5 font-semibold">Code</th>
                          <th className="px-1.5 py-2.5 font-semibold">Name</th>
                          <th className="px-1.5 py-2.5 font-semibold">Num</th>
                          <th className="px-1.5 py-2.5 font-semibold">Size</th>
                          <th className="px-1.5 py-2.5 font-semibold">Dimensions</th>
                          <th className="px-1.5 py-2.5 font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                        {filteredOrderEntries.map(({ ord, originalIndex }) => (
                          <tr
                            key={ord.id}
                            className={`transition-colors ${
                              ord.status === 'unmatched_code'
                                ? 'bg-[#E2B93B]/[0.07] hover:bg-[#E2B93B]/[0.12]'
                                : 'hover:bg-white/[0.03]'
                            }`}
                          >
                            <td className="px-1.5 py-2 text-[#7F7F7F] font-semibold">{originalIndex + 1}</td>
                            <td className="px-1.5 py-2 font-semibold">
                              {ord.status === 'matched' ? (
                                <span className="text-[#DEDEDE] whitespace-nowrap">{ord.designCode}</span>
                              ) : (
                                <div className="space-y-1">
                                  {ord.designCode && (
                                    <div className="text-[10px] text-[#E8C468] font-mono truncate max-w-[115px]">
                                      Unknown: <span className="underline">{ord.designCode}</span>
                                    </div>
                                  )}
                                  <select
                                    value=""
                                    onChange={(e) => handleRemapDesignCode(ord.id, e.target.value)}
                                    title="Select a matching design preset"
                                    className="bg-[#262116] text-[#E8C468] border border-[#E2B93B]/40 rounded-xl px-1.5 py-1 text-[10px] focus:outline-none max-w-[118px]"
                                  >
                                    <option value="">Fix ({ord.designCode || 'Empty'})...</option>
                                    {presets.map((p) => (
                                      <option key={p.id} value={p.code}>
                                        {p.code} ({p.teamName})
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            </td>
                            <td className="px-1.5 py-2 text-white font-semibold tracking-wide uppercase whitespace-nowrap">{ord.customerName}</td>
                            <td className="px-1.5 py-2 text-[#F25623] font-bold text-xs whitespace-nowrap">
                              <div className="flex items-center gap-1">
                                <span>{ord.number}</span>
                                {Boolean(ord.hasSmallChestNumber ?? ord.matchedPreset?.hasSmallChestNumber) && (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleRowChest(ord.id)}
                                    title="Chest number enabled for front of jersey. Click to toggle."
                                    className="text-[9px] font-mono font-semibold px-1 py-0.5 rounded-md bg-[#6FCF97]/15 text-[#98E2B7] border border-[#6FCF97]/30 hover:bg-[#6FCF97]/25 transition-all flex items-center gap-0.5 cursor-pointer"
                                  >
                                    <Shirt className="w-2.5 h-2.5" strokeWidth={1.75} />
                                    <span>Front</span>
                                  </button>
                                )}
                                {!Boolean(ord.hasSmallChestNumber ?? ord.matchedPreset?.hasSmallChestNumber) && ord.number && (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleRowChest(ord.id)}
                                    title="Add small chest number for front of jersey"
                                    className="text-[9px] font-mono text-[#7F7F7F] hover:text-[#DEDEDE] px-1 py-0.5 rounded-md border border-dashed border-white/10 hover:border-white/25 transition-all cursor-pointer"
                                  >
                                    +Front
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="px-1.5 py-2 text-[#A8A8A8] whitespace-nowrap">{ord.garmentSize}</td>
                            <td className="px-1.5 py-2 text-[#A8A8A8] text-[10px] whitespace-nowrap">
                              <div>{Number(ord.nameWidthInches || 0).toFixed(2).replace(/\.?0+$/, '')}"×{Number(ord.nameHeightInches || 0).toFixed(2).replace(/\.?0+$/, '')}" Name</div>
                              <div>{Number(ord.numberWidthInches || 0).toFixed(2).replace(/\.?0+$/, '')}"×{Number(ord.numberHeightInches || 0).toFixed(2).replace(/\.?0+$/, '')}" Num</div>
                              {Boolean(ord.hasSmallChestNumber ?? ord.matchedPreset?.hasSmallChestNumber) && (
                                <div className="text-[#7CD4A0] font-semibold flex items-center gap-1 mt-0.5">
                                  <Shirt className="w-2.5 h-2.5 shrink-0" strokeWidth={1.75} />
                                  <span>{(ord.smallChestNumberHeightInches || ord.matchedPreset?.smallChestNumberHeightInches || 3.0).toFixed(1)}″ Front</span>
                                </div>
                              )}
                            </td>
                            <td className="px-1.5 py-2 whitespace-nowrap">
                              {ord.status === 'matched' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold bg-[#6FCF97]/15 text-[#98E2B7] border border-[#6FCF97]/25">
                                  <CheckCircle2 className="w-3 h-3" strokeWidth={1.75} />
                                  <span>Matched</span>
                                </span>
                              ) : (
                                <div className="flex items-center gap-1">
                                  <span className="inline-flex items-center gap-1 px-1.5 py-1 rounded-lg text-[10px] font-semibold bg-[#E2B93B]/15 text-[#E8C468] border border-[#E2B93B]/30">
                                    <AlertTriangle className="w-3 h-3" strokeWidth={1.75} />
                                    <span>Unmatched</span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteUnmatchedOrder(ord.id)}
                                    title="Delete this unmatched order and remove its line from Paste Order Lines"
                                    aria-label={`Delete unmatched order ${ord.customerName || ord.designCode || originalIndex + 1}`}
                                    className="p-1 rounded-lg text-[#9E9E9E] hover:text-[#EB5757] hover:bg-[#EB5757]/15 transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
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
              <div className="pt-4 mt-4 border-t border-white/[0.06]">
                <button
                  type="button"
                  disabled={parsedOrders.length === 0}
                  onClick={() => onGenerateLayout(parsedOrders)}
                  title={`Generate Sheet & ${activeRollWidth}" DTF Roll Layout`}
                  className={`w-full py-3.5 px-6 rounded-2xl font-semibold text-xs sm:text-sm flex items-center justify-center gap-2.5 transition-all duration-200 active:scale-[0.99] ${
                    parsedOrders.length > 0
                      ? 'bg-[#F25623] hover:bg-[#FF6B3D] text-white shadow-md cursor-pointer'
                      : 'bg-[#353535] text-[#777777] cursor-not-allowed'
                  }`}
                >
                  <LayoutGrid className="w-4 h-4 text-white" strokeWidth={1.75} />
                  <span>Generate Sheet &amp; {activeRollWidth}" DTF Roll Layout</span>
                  <ArrowRight className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
