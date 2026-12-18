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
    <header className="sticky top-0 z-40 bg-zinc-900/95 backdrop-blur border-b border-zinc-800 shadow-xl">
      <div className={fullWidth ? 'w-full max-w-none px-2 sm:px-4' : 'max-w-7xl mx-auto px-3 sm:px-6 lg:px-8'}>
        <div className={`flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 ${fullWidth ? 'py-1.5 lg:py-0 lg:h-14' : 'py-2 lg:py-0 lg:h-16'}`}>
          {/* Top Row on Mobile / Left Brand on Desktop */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center space-x-3 cursor-pointer min-w-0" onClick={() => setActiveTab('bulk')}>
              <img
                src="/icon.svg"
                alt="Spidey Jersey logo"
                className="w-8 h-8 lg:w-9 lg:h-9 rounded-lg shadow-[0_0_12px_rgba(239,68,68,0.28)] shrink-0 object-contain"
              />
              <div className="min-w-0">
                <div className="flex items-center space-x-2">
                  <span className="font-black tracking-tighter text-base lg:text-lg text-white uppercase truncate">
                    SPIDEY JERSEY
                  </span>
                  <span className="text-[10px] font-mono tracking-widest px-1.5 lg:px-2 py-0.5 bg-red-600/10 text-red-400 border border-red-500/30 rounded shrink-0">
                    DTF PRO v2.4
                  </span>
                </div>
                <p className="text-[11px] text-zinc-500 font-mono uppercase tracking-wider hidden sm:block">
                  {rollWidthInches}" Roll DTF Print Sheet Automation & Nesting Engine
                </p>
              </div>
            </div>

            {/* Mobile Install App Button */}
            <div className="lg:hidden shrink-0">
              <PWAInstallButton />
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="flex space-x-1 sm:space-x-1.5 bg-zinc-950 p-1 rounded-xl border border-zinc-800 overflow-x-auto max-w-full min-w-0">
            <button
              onClick={() => setActiveTab('bulk')}
              className={`flex items-center space-x-1.5 sm:space-x-2 px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold uppercase tracking-wider transition-all whitespace-nowrap shrink-0 ${
                activeTab === 'bulk'
                  ? 'bg-red-600 text-white shadow-lg shadow-red-900/30'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800/80'
              }`}
            >
              <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span>1. Bulk Orders</span>
              {ordersCount > 0 && (
                <span className="ml-1 text-[10px] font-mono px-1.5 py-0.2 bg-black/40 text-white rounded">
                  {ordersCount}
                </span>
              )}
            </button>

            <button
              onClick={() => setActiveTab('canvas')}
              className={`flex items-center space-x-1.5 sm:space-x-2 px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold uppercase tracking-wider transition-all whitespace-nowrap shrink-0 ${
                activeTab === 'canvas'
                  ? 'bg-red-600 text-white shadow-lg shadow-red-900/30'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800/80'
              }`}
            >
              <Layers className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span>2. {rollWidthInches}" Nesting Canvas</span>
            </button>

            <button
              onClick={() => setActiveTab('database')}
              className={`flex items-center space-x-1.5 sm:space-x-2 px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold uppercase tracking-wider transition-all whitespace-nowrap shrink-0 ${
                activeTab === 'database'
                  ? 'bg-red-600 text-white shadow-lg shadow-red-900/30'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800/80'
              }`}
            >
              <Database className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span>Design Presets</span>
              <span className="text-[10px] font-mono px-1.5 py-0.2 bg-zinc-800 text-zinc-300 rounded border border-zinc-700">
                {presetsCount}
              </span>
            </button>

            <button
              onClick={() => setActiveTab('export')}
              className={`flex items-center space-x-1.5 sm:space-x-2 px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold uppercase tracking-wider transition-all whitespace-nowrap shrink-0 ${
                activeTab === 'export'
                  ? 'bg-red-600 text-white shadow-lg shadow-red-900/30'
                  : 'text-zinc-300 hover:text-white hover:bg-zinc-800/80'
              }`}
            >
              <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span>Export DTF File</span>
            </button>
          </nav>

          {/* Desktop Right Group: Quick Metrics + Install App */}
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            <div className="flex items-center space-x-3 text-xs font-mono bg-zinc-950 px-3 py-1.5 rounded-xl border border-zinc-800">
              <div className="flex items-center space-x-1.5 text-zinc-300">
                <Ruler className="w-3.5 h-3.5 text-red-400" />
                <span>
                  {rollWidthInches}" x <strong className="text-white">{metrics.totalRollLengthInches}"</strong>
                </span>
              </div>
              <div className="h-3 w-px bg-zinc-800" />
              <div className="flex items-center space-x-1 text-emerald-400">
                <Percent className="w-3.5 h-3.5" />
                <span>Eff: <strong>{metrics.efficiencyPercentage}%</strong></span>
              </div>
              <div className="h-3 w-px bg-zinc-800" />
              <div className="flex items-center space-x-1 text-amber-400">
                <Clock className="w-3.5 h-3.5" />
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
