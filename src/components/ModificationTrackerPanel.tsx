import React, { useState } from 'react';
import {
  Split,
  MapPin,
  Link,
  Sparkles,
  Info,
  CheckCircle2,
  Layers,
  ArrowRight,
  TrendingDown,
  Search,
  Filter,
  RefreshCw,
  Eye,
  Sliders,
} from 'lucide-react';
import { CanvasItem, DigitSplitLogEntry, LayoutSettings } from '../types';

interface ModificationTrackerPanelProps {
  modificationLogs: DigitSplitLogEntry[];
  canvasItems: CanvasItem[];
  selectedItemIds: string[];
  onSelectItems: (ids: string[]) => void;
  onMergeDigits: (logEntry: DigitSplitLogEntry) => void;
  onUnbundleNumber: (item: CanvasItem) => void;
  layoutSettings: LayoutSettings;
  onChangeLayoutSettings: (settings: LayoutSettings) => void;
  onRePack: () => void;
}

export const ModificationTrackerPanel: React.FC<ModificationTrackerPanelProps> = ({
  modificationLogs,
  canvasItems,
  selectedItemIds,
  onSelectItems,
  onMergeDigits,
  onUnbundleNumber,
  layoutSettings,
  onChangeLayoutSettings,
  onRePack,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [filterReason, setFilterReason] = useState<string>('all');

  // Filter logs based on search & filter
  const filteredLogs = modificationLogs.filter((log) => {
    const matchSearch =
      log.originalNumber.includes(searchTerm) ||
      log.customerName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      log.orderId.toLowerCase().includes(searchTerm.toLowerCase());

    const matchFilter =
      filterReason === 'all' || log.reason === filterReason;

    return matchSearch && matchFilter;
  });

  // Calculate live statistics
  const totalSplitCount = modificationLogs.length;
  const totalDigitsCreated = modificationLogs.reduce(
    (acc, log) => acc + log.digits.length,
    0
  );
  const totalSpaceSaved = modificationLogs.reduce(
    (acc, log) => acc + (log.spaceSavedInches || 0),
    0
  );

  // Multi-digit numbers that are currently intact on canvas
  const intactMultiDigitNumbers = canvasItems.filter(
    (it) => it.itemType === 'number' && it.number.replace(/\D/g, '').length > 1
  );

  const getReasonBadge = (reason: string) => {
    switch (reason) {
      case 'shelf_end_fill':
        return {
          label: 'Shelf End Fill',
          bg: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
          desc: 'Tucked into remaining row gap space before wrap',
        };
      case 'smart_pocket_fill':
        return {
          label: 'Smart Pocket Fit',
          bg: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
          desc: 'Scanned from candidate pool to fill an empty void',
        };
      case 'manual_unbundle':
        return {
          label: 'Manual Unbundle',
          bg: 'bg-purple-500/20 text-purple-300 border-purple-500/40',
          desc: 'Independently split by operator or full unbundle mode',
        };
      case 'smart_name_split':
        return {
          label: 'Smart Name Split',
          bg: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
          desc: 'Automatically divided name into parts to fill unused film gaps',
        };
      case 'manual_name_ungroup':
        return {
          label: 'Name Ungrouped',
          bg: 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/40',
          desc: 'Name ungrouped into individual editable letters',
        };
      case 'interlock_7_pair':
        return {
          label: '180° 7-Pair Nested',
          bg: 'bg-teal-500/20 text-teal-300 border-teal-500/40',
          desc: 'Paired upright & upside-down 7s along diagonal contour to save width',
        };
      case 'interlock_ap_pair':
        return {
          label: "180° A'-Pair Nested",
          bg: 'bg-teal-500/20 text-teal-300 border-teal-500/40',
          desc: "Paired upright & upside-down A' items to tuck apostrophe overhangs tightly",
        };
      default:
        return {
          label: 'Gap Optimization',
          bg: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
          desc: 'Space optimization adjustment',
        };
    }
  };

  return (
    <div className="space-y-4 font-sans text-[#DEDEDE]">
      {/* Header & Stats Banner */}
      <div className="bg-[#232323] p-4 rounded-2xl border border-white/[0.06] shadow-md space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#E2B93B]/15 border border-[#E2B93B]/25 flex items-center justify-center">
              <Split className="w-4 h-4 text-[#E8C468]" strokeWidth={1.75} />
            </div>
            <div>
              <h3 className="text-xs font-bold text-[#DEDEDE] flex items-center gap-2">
                <span>Modification Tracker</span>
                {totalSplitCount > 0 && (
                  <span className="text-[10px] px-2 py-0.5 rounded-lg bg-[#E2B93B]/18 text-[#E8C468] border border-[#E2B93B]/30 font-mono tabular-nums">
                    {totalSplitCount} Active
                  </span>
                )}
              </h3>
              <p className="text-[11px] text-[#9E9E9E]">
                Live audit of unbundled double digits and relocations
              </p>
            </div>
          </div>
        </div>

        {/* Metrics Summary Strip */}
        <div className="grid grid-cols-3 gap-2 pt-1 font-mono tabular-nums">
          <div className="bg-[#1B1B1B] p-2.5 rounded-xl border border-white/[0.05]">
            <span className="text-[10px] text-[#8E8E8E] uppercase block">
              Split Numbers
            </span>
            <span className="text-sm font-bold text-[#E8C468]">
              {totalSplitCount}
            </span>
          </div>

          <div className="bg-[#1B1B1B] p-2.5 rounded-xl border border-white/[0.05]">
            <span className="text-[10px] text-[#8E8E8E] uppercase block">
              Digits Created
            </span>
            <span className="text-sm font-bold text-[#DEDEDE]">
              {totalDigitsCreated}
            </span>
          </div>

          <div className="bg-[#1B1B1B] p-2.5 rounded-xl border border-white/[0.05]">
            <span className="text-[10px] text-[#8E8E8E] uppercase block">
              Width Saved
            </span>
            <span className="text-sm font-bold text-[#7CD4A0]">
              +{totalSpaceSaved.toFixed(1)}"
            </span>
          </div>
        </div>

        {/* Unbundling Mode Controller */}
        <div className="bg-[#1B1B1B] p-2.5 rounded-xl border border-white/[0.05] space-y-2 font-mono">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#9E9E9E] uppercase font-semibold flex items-center gap-1.5">
              <Sliders className="w-3 h-3 text-[#F25623]" strokeWidth={1.75} />
              <span>Nesting Optimization Mode</span>
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-[10px]">
            <button
              type="button"
              onClick={() => {
                const upd: LayoutSettings = {
                  ...layoutSettings,
                  digitNestingMode: 'smart_unbundle',
                  splitDigitsForNesting: true,
                };
                onChangeLayoutSettings(upd);
              }}
              className={`py-1.5 px-2 rounded-xl font-semibold transition-all flex flex-col items-center justify-center text-center cursor-pointer ${
                layoutSettings.digitNestingMode === 'smart_unbundle' ||
                (!layoutSettings.digitNestingMode && layoutSettings.splitDigitsForNesting)
                  ? 'bg-[#F25623] text-white shadow-sm'
                  : 'bg-[#262626] text-[#A8A8A8] hover:text-[#DEDEDE] border border-white/[0.05]'
              }`}
              title="Keeps double digits intact by default, and unbundles only when it fills an empty gap to save film."
            >
              <span>Smart Gap Fill</span>
              <span className="text-[8px] opacity-85">(Recommended)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const upd: LayoutSettings = {
                  ...layoutSettings,
                  digitNestingMode: 'split_all',
                  splitDigitsForNesting: true,
                };
                onChangeLayoutSettings(upd);
              }}
              className={`py-1.5 px-2 rounded-xl font-semibold transition-all flex flex-col items-center justify-center text-center cursor-pointer ${
                layoutSettings.digitNestingMode === 'split_all'
                  ? 'bg-[#4D4D4D] text-white shadow-sm border border-white/15'
                  : 'bg-[#262626] text-[#A8A8A8] hover:text-[#DEDEDE] border border-white/[0.05]'
              }`}
              title="Separates all double-digit numbers into independent single digits upfront for tightest nesting."
            >
              <span>Split All</span>
              <span className="text-[8px] opacity-85">(Max Density)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const upd: LayoutSettings = {
                  ...layoutSettings,
                  digitNestingMode: 'intact',
                  splitDigitsForNesting: false,
                };
                onChangeLayoutSettings(upd);
              }}
              className={`py-1.5 px-2 rounded-xl font-semibold transition-all flex flex-col items-center justify-center text-center cursor-pointer ${
                layoutSettings.digitNestingMode === 'intact'
                  ? 'bg-[#4D4D4D] text-white shadow-sm border border-white/15'
                  : 'bg-[#262626] text-[#A8A8A8] hover:text-[#DEDEDE] border border-white/[0.05]'
              }`}
              title="Locks double-digit numbers strictly together inside rigid bounding boxes."
            >
              <span>Keep Intact</span>
              <span className="text-[8px] opacity-85">(No Split)</span>
            </button>
          </div>
        </div>
      </div>

      {/* Search and Filters */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-[#8E8E8E] absolute left-3 top-2.5" strokeWidth={1.75} />
          <input
            type="text"
            placeholder="Search number or player..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-8 pr-3 py-2 bg-[#1B1B1B] border border-white/[0.06] rounded-xl text-xs text-[#DEDEDE] placeholder-[#777777] focus:outline-none focus:border-[#F25623]/60 font-mono"
          />
        </div>

        <select
          value={filterReason}
          onChange={(e) => setFilterReason(e.target.value)}
          title="Filter modifications by reason"
          className="bg-[#1B1B1B] border border-white/[0.06] rounded-xl px-2.5 py-2 text-xs text-[#DEDEDE] focus:outline-none font-mono"
        >
          <option value="all">All Adjustments</option>
          <option value="shelf_end_fill">Shelf End Fills</option>
          <option value="smart_pocket_fill">Smart Pockets</option>
          <option value="manual_unbundle">Manual Unbundled</option>
          <option value="smart_name_split">Smart Name Splits</option>
          <option value="manual_name_ungroup">Ungrouped Names</option>
          <option value="interlock_7_pair">180° 7-Pairs</option>
          <option value="interlock_ap_pair">180° A&apos;-Pairs</option>
        </select>
      </div>

      {/* Log Entries List */}
      <div className="space-y-3 max-h-[480px] overflow-y-auto pr-1">
        {filteredLogs.length === 0 ? (
          <div className="bg-[#1B1B1B] border border-dashed border-white/[0.08] rounded-2xl p-6 text-center space-y-3">
            <div className="w-10 h-10 rounded-2xl bg-[#2A2A2A] flex items-center justify-center mx-auto text-[#8E8E8E]">
              <CheckCircle2 className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <div>
              <p className="text-xs font-semibold text-[#DEDEDE]">
                {searchTerm
                  ? 'No unbundled digits match your search filter'
                  : 'No unbundled double-digit modifications on this layout'}
              </p>
              <p className="text-[11px] text-[#8E8E8E] mt-1">
                Double digits were either kept intact or fit naturally within roll width.
              </p>
            </div>

            {intactMultiDigitNumbers.length > 0 && (
              <div className="pt-2 border-t border-white/[0.06]">
                <span className="text-[10px] text-[#9E9E9E] block mb-2 font-mono">
                  {intactMultiDigitNumbers.length} intact multi-digit numbers available to unbundle:
                </span>
                <button
                  type="button"
                  onClick={onRePack}
                  className="px-3.5 py-2 bg-[#F25623] hover:bg-[#FF6B3D] text-white text-xs font-semibold rounded-xl shadow-sm flex items-center justify-center gap-1.5 mx-auto transition-all cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Run Smart Unbundle Packing</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          filteredLogs.map((log) => {
            const badge = getReasonBadge(log.reason);
            const isCurrentlySelected = log.digits.some((d) =>
              selectedItemIds.includes(d.itemId)
            );

            return (
              <div
                key={log.id}
                className={`p-3.5 rounded-2xl border transition-all space-y-2.5 ${
                  isCurrentlySelected
                    ? 'bg-[#2C251C] border-[#F25623]/60 shadow-md'
                    : 'bg-[#232323] border-white/[0.06] hover:border-white/[0.12]'
                }`}
              >
                {/* Top Row: Original Number + Player + Reason Tag */}
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="px-2.5 py-1 rounded-xl bg-[#171717] border border-white/[0.08] text-[#F25623] font-bold text-sm font-mono">
                      {log.entryType === 'name' ? log.originalNumber : `#${log.originalNumber}`}
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-[#DEDEDE]">
                        {log.customerName || 'Standard Order'}
                      </div>
                      <span className="text-[10px] text-[#8E8E8E] font-mono">
                        Order ID: {log.orderId}
                      </span>
                    </div>
                  </div>

                  <span
                    className={`text-[9px] font-semibold uppercase font-mono px-2 py-0.5 rounded-lg border ${badge.bg}`}
                    title={badge.desc}
                  >
                    {badge.label}
                  </span>
                </div>

                {/* Relocated Parts/Digits Breakdown */}
                <div className="bg-[#191919] p-2.5 rounded-xl border border-white/[0.05] space-y-1.5 font-mono text-[11px]">
                  <div className="flex items-center justify-between text-[10px] text-[#9E9E9E] font-semibold uppercase border-b border-white/[0.05] pb-1">
                    <span>{log.entryType === 'name' ? 'Split Name Parts' : log.entryType === 'interlock' ? 'Interlocked Pair' : 'Relocated Digits'}</span>
                    <span className="text-[#7CD4A0]">
                      +{log.spaceSavedInches.toFixed(1)}" Width Saved
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-0.5">
                    {log.digits.map((digitLoc, dIdx) => (
                      <div
                        key={`${digitLoc.itemId}-${dIdx}`}
                        className="bg-[#242424] p-2 rounded-xl border border-white/[0.05] flex items-center justify-between"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="w-5 h-5 rounded-lg bg-[#E2B93B]/15 text-[#E8C468] font-bold flex items-center justify-center text-xs">
                            {digitLoc.digit}
                          </span>
                          <div>
                            <span className="text-[10px] font-semibold text-[#DEDEDE] block">
                              Row #{digitLoc.shelfRowIndex}
                            </span>
                            <span className="text-[9px] text-[#8E8E8E]">
                              X: {digitLoc.x.toFixed(1)}" · Y: {digitLoc.y.toFixed(1)}"
                            </span>
                          </div>
                        </div>

                        <span className="text-[9px] text-[#9E9E9E]">
                          {digitLoc.width.toFixed(1)}"w
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Actions: Locate on Canvas & Re-Merge */}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const itemIds = log.digits.map((d) => d.itemId);
                      onSelectItems(itemIds);
                    }}
                    className={`flex-1 py-1.5 px-2.5 rounded-xl text-xs font-semibold font-mono transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      isCurrentlySelected
                        ? 'bg-[#F25623] text-white shadow-sm'
                        : 'bg-[#353535] hover:bg-[#4D4D4D] text-[#DEDEDE] border border-white/[0.06]'
                    }`}
                    title="Highlight and focus these unbundled digits on the canvas"
                  >
                    <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>
                      {isCurrentlySelected ? 'Selected on Canvas' : 'Locate on Canvas'}
                    </span>
                  </button>

                  {log.reason !== 'interlock_7_pair' && log.reason !== 'interlock_ap_pair' && (
                    <button
                      type="button"
                      onClick={() => onMergeDigits(log)}
                      className="py-1.5 px-2.5 bg-[#353535] hover:bg-[#6FCF97]/25 hover:text-[#98E2B7] text-[#DEDEDE] text-xs font-semibold font-mono rounded-xl border border-white/[0.06] transition-all flex items-center gap-1 cursor-pointer"
                      title={log.entryType === 'name' ? 'Re-merge these letters/parts back into one grouped name' : 'Re-merge these digits back into a single compound number block'}
                    >
                      <Link className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>Re-Merge</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Auxiliary Help Note */}
      <div className="bg-[#1B1B1B] p-3 rounded-xl border border-white/[0.05] text-[10px] text-[#9E9E9E] flex items-start gap-2">
        <Info className="w-4 h-4 text-[#E8C468] shrink-0 mt-0.5" strokeWidth={1.75} />
        <div>
          <span className="text-[#DEDEDE] font-semibold block">
            Automated Smart Void Packing
          </span>
          Unbundled digits are placed independently into DTF gap pockets to eliminate empty film voids. Re-merging or dragging them manually is fully supported at any time.
        </div>
      </div>
    </div>
  );
};
