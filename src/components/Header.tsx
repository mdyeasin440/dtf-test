import React from 'react';
import {
  Database,
  Layers,
  FileText,
  Download,
  Ruler,
  Percent,
  Clock,
} from 'lucide-react';
import { RollMetrics } from '../types';
import { PWAInstallButton } from './PWAInstallButton';

interface HeaderProps {
  activeTab: 'bulk' | 'canvas' | 'database' | 'export';
  setActiveTab: (tab: 'bulk' | 'canvas' | 'database' | 'export') => void;
  metrics: RollMetrics;
  ordersCount: number;
  presetsCount: number;
  fullWidth?: boolean;
  rollWidthInches?: number;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  metrics,
  ordersCount,
  presetsCount,
  fullWidth = false,
  rollWidthInches = 23.0,
}) => {
  return (
    <header className="sticky top-0 z-40 bg-[#171717]/95 backdrop-blur-md border-b border-white/[0.06] shadow-[0_10px_30px_-15px_rgba(0,0,0,0.7)]">
      <div className={fullWidth ? 'w-full max-w-none px-2 sm:px-4' : 'max-w-7xl mx-auto px-3 sm:px-6 lg:px-8'}>
        <div className={`flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 ${fullWidth ? 'py-2 lg:py-0 lg:h-16' : 'py-2.5 lg:py-0 lg:h-[72px]'}`}>
          {/* Top Row on Mobile / Left Brand on Desktop */}
          <div className="flex items-center justify-between gap-2 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('bulk')}
              title="Go to Bulk Orders Home"
              className="flex items-center space-x-2.5 cursor-pointer min-w-0 text-left group transition-transform duration-200 active:scale-[0.98]"
            >
              <img
                src="/icon.svg"
                alt="Spidey Jersey astronaut heat press logo"
                className="w-9 h-9 rounded-xl shadow-md shrink-0 object-contain transition-transform duration-200 group-hover:scale-105"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-bold tracking-tight text-[15px] xl:text-[17px] text-[#DEDEDE] whitespace-nowrap">
                    SPIDEY JERSEY
                  </span>
                </div>
                <p className="text-[10px] xl:text-[11px] text-[#9A9A9A] tracking-wide hidden 2xl:block whitespace-nowrap">
                  {rollWidthInches}" Roll DTF Print Sheet &amp; Auto-Nesting
                </p>
              </div>
            </button>

            {/* Mobile Install App Button */}
            <div className="lg:hidden shrink-0">
              <PWAInstallButton />
            </div>
          </div>

          {/* Connected Bento Navigation Tabs */}
          <nav
            aria-label="Primary Workspace Navigation"
            className="flex items-center gap-1 bg-[#242424] p-1 rounded-2xl border border-white/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] overflow-x-auto max-w-full min-w-0 lg:shrink-0"
          >
            <button
              type="button"
              onClick={() => setActiveTab('bulk')}
              title="1. Bulk Orders — Paste lists & match jersey presets"
              className={`flex items-center gap-1.5 px-2.5 xl:px-3.5 py-2 rounded-xl text-[11px] xl:text-xs font-semibold transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'bulk'
                  ? 'bg-[#F25623] text-white shadow-sm'
                  : 'text-[#BDBDBD] hover:text-[#DEDEDE] hover:bg-[#353535]'
              }`}
            >
              <FileText className="w-3.5 h-3.5 xl:w-4 xl:h-4 shrink-0" strokeWidth={1.75} />
              <span>1. Bulk Orders</span>
              {ordersCount > 0 && (
                <span
                  className={`ml-0.5 text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded-md ${
                    activeTab === 'bulk'
                      ? 'bg-black/25 text-white'
                      : 'bg-[#1A1A1A] text-[#DEDEDE]'
                  }`}
                >
                  {ordersCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('canvas')}
              title={`2. ${rollWidthInches}" Nesting Canvas — Interactive print sheet editor`}
              className={`flex items-center gap-1.5 px-2.5 xl:px-3.5 py-2 rounded-xl text-[11px] xl:text-xs font-semibold transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'canvas'
                  ? 'bg-[#F25623] text-white shadow-sm'
                  : 'text-[#BDBDBD] hover:text-[#DEDEDE] hover:bg-[#353535]'
              }`}
            >
              <Layers className="w-3.5 h-3.5 xl:w-4 xl:h-4 shrink-0" strokeWidth={1.75} />
              <span>2. {rollWidthInches}" Nesting Canvas</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('database')}
              title="Design Presets — Fonts, team styles, numbers & letters"
              className={`flex items-center gap-1.5 px-2.5 xl:px-3.5 py-2 rounded-xl text-[11px] xl:text-xs font-semibold transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'database'
                  ? 'bg-[#F25623] text-white shadow-sm'
                  : 'text-[#BDBDBD] hover:text-[#DEDEDE] hover:bg-[#353535]'
              }`}
            >
              <Database className="w-3.5 h-3.5 xl:w-4 xl:h-4 shrink-0" strokeWidth={1.75} />
              <span>Design Presets</span>
              <span
                className={`text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded-md ${
                  activeTab === 'database'
                    ? 'bg-black/25 text-white'
                    : 'bg-[#1A1A1A] text-[#BDBDBD]'
                }`}
              >
                {presetsCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('export')}
              title="Export DTF File — 300 DPI transparent PNG, ZIP, PDF"
              className={`flex items-center gap-1.5 px-2.5 xl:px-3.5 py-2 rounded-xl text-[11px] xl:text-xs font-semibold transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'export'
                  ? 'bg-[#F25623] text-white shadow-sm'
                  : 'text-[#BDBDBD] hover:text-[#DEDEDE] hover:bg-[#353535]'
              }`}
            >
              <Download className="w-3.5 h-3.5 xl:w-4 xl:h-4 shrink-0" strokeWidth={1.75} />
              <span>Export DTF File</span>
            </button>
          </nav>

          {/* Desktop Right Group: Quick Metrics + Install App */}
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-2 xl:gap-2.5 text-[11px] xl:text-xs font-mono tabular-nums bg-[#242424] px-2.5 xl:px-3 py-2 rounded-2xl border border-white/[0.06]">
              <div className="flex items-center gap-1 text-[#DEDEDE] whitespace-nowrap" title="Active Roll Sheet Dimensions">
                <Ruler className="w-3.5 h-3.5 text-[#F25623] shrink-0" strokeWidth={1.75} />
                <span>
                  {rollWidthInches}"×<strong className="text-white">{metrics.totalRollLengthInches}"</strong>
                </span>
              </div>
              <div className="h-3.5 w-px bg-white/10" />
              <div className="flex items-center gap-1 text-[#7CD4A0] whitespace-nowrap" title="Film Packing Efficiency">
                <Percent className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span><strong>{metrics.efficiencyPercentage}%</strong></span>
              </div>
              <div className="h-3.5 w-px bg-white/10" />
              <div className="flex items-center gap-1 text-[#E8C468] whitespace-nowrap" title="Estimated Print Time">
                <Clock className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span>~{metrics.estimatedPrintTimeMinutes}m</span>
              </div>
            </div>

            <PWAInstallButton />
          </div>
        </div>
      </div>
    </header>
  );
};
