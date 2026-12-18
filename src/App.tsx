import React, { useState, useEffect } from 'react';
import { Header } from './components/Header';
import { DatabaseManager } from './components/DatabaseManager';
import { BulkInputSection } from './components/BulkInputSection';
import { CanvasEngine } from './components/CanvasEngine';
import { ExportModal } from './components/ExportModal';
import { CanvasItem, DesignPreset, DigitSplitLogEntry, LayoutSettings, OrderItem, RollMetrics } from './types';
import { generateAutoNestingLayout, parseBulkInput } from './utils/nestingEngine';
import { getLocalPresets, saveLocalPresets, fetchPresetsFromD1, saveOrdersToD1 } from './utils/d1Api';
import { calculateRollCostTk, DEFAULT_RATE_PER_39_INCHES_TK, getRatePer39InchesTk } from './utils/pricing';
import { preloadAssetImage } from './utils/textMeasurement';

const STORAGE_KEYS = {
  RAW_TEXT: 'spidey_raw_text_v2',
  ACTIVE_TAB: 'spidey_active_tab_v2',
  LAYOUT_SETTINGS: 'spidey_layout_settings_v2',
  PARSED_ORDERS: 'spidey_parsed_orders_v2',
  CANVAS_ITEMS: 'spidey_canvas_items_v2',
  METRICS: 'spidey_roll_metrics_v2',
  ROLL_WIDTH_23_MIGRATED: 'spidey_roll_width_23_migrated_v1',
};

const DEFAULT_SAMPLE_TEXT = `SJ-Y5EMT, KAKA, 22
SJ-S6NGQ, MESSI, 10
BARCELONA 2016-17, NEYMAR, 11
REAL MADRID 2023-24, RONALDO, 7
ARGENTINA 2022, MESSI, 10
MAN UNITED 2008, RONALDO, 7, Adult
INTER MIAMI 2023, MESSI, 10, Youth
PSG 2021-22, MBAPPE, 7, Adult
ARSENAL 2003-04, HENRY, 14, Adult
BRAZIL 2002, RONALDINHO, 11, Adult`;

export default function App() {
  // 1. Presets State (Local Storage + Cloudflare D1)
  const [presets, setPresets] = useState<DesignPreset[]>(() => {
    return getLocalPresets();
  });

  // 2. Active Tab State Persistence
  const [activeTab, setActiveTab] = useState<'bulk' | 'canvas' | 'database' | 'export'>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.ACTIVE_TAB);
      if (saved && ['bulk', 'canvas', 'database', 'export'].includes(saved)) {
        return saved as any;
      }
    } catch (_) {}
    return 'bulk';
  });

  // 3. Raw Text Persistence
  const [rawText, setRawText] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.RAW_TEXT);
      if (saved && saved.trim().length > 0) {
        return saved;
      }
    } catch (_) {}
    return DEFAULT_SAMPLE_TEXT;
  });

  // 4. Layout Settings Persistence (migrate legacy 39" cached default to 23.0" once, StrictMode-pure)
  const [needs23Migration, setNeeds23Migration] = useState<boolean>(() => {
    try {
      return !localStorage.getItem(STORAGE_KEYS.ROLL_WIDTH_23_MIGRATED);
    } catch (_) {
      return false;
    }
  });
  const [layoutSettings, setLayoutSettings] = useState<LayoutSettings>(() => {
    try {
      const shouldMigrate = !localStorage.getItem(STORAGE_KEYS.ROLL_WIDTH_23_MIGRATED);
      const saved = localStorage.getItem(STORAGE_KEYS.LAYOUT_SETTINGS);
      if (saved) {
        const parsed = JSON.parse(saved);
        const rawWidth = parsed?.rollWidthInches ? Number(parsed.rollWidthInches) : 23.0;
        const resolvedWidth = shouldMigrate ? 23.0 : rawWidth;
        return {
          ...parsed,
          rollWidthInches: resolvedWidth,
          costPer39InchesTk: getRatePer39InchesTk(parsed?.costPer39InchesTk),
        };
      }
    } catch (_) {}
    return {
      rollWidthInches: 23.0,
      marginInches: 0.20, // Clean, safe cut spacing
      nestingStrategy: 'compact',
      packingMode: 'row_by_row_structured',
      showCutLines: true,
      cutLineColor: '#38bdf8',
      dpi: 300,
      zoomLevel: 1.0,
      autoRotateLongNames: false,
      groupDistanceInches: 0.2,
      costPer39InchesTk: DEFAULT_RATE_PER_39_INCHES_TK,
    };
  });

  // 5. Parsed Orders Persistence
  const [parsedOrders, setParsedOrders] = useState<OrderItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.PARSED_ORDERS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (_) {}
    return [];
  });

  // 6. Canvas Items Persistence
  const [canvasItems, setCanvasItems] = useState<CanvasItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.CANVAS_ITEMS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (_) {}
    return [];
  });

  const [modificationLogs, setModificationLogs] = useState<DigitSplitLogEntry[]>([]);

  // 7. Metrics Persistence
  const [metrics, setMetrics] = useState<RollMetrics>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.METRICS);
      if (saved) {
        const parsed = JSON.parse(saved);
        const len = typeof parsed?.totalRollLengthInches === 'number' ? parsed.totalRollLengthInches : 24.0;
        return {
          ...parsed,
          estimatedFilmCostTk:
            typeof parsed?.estimatedFilmCostTk === 'number'
              ? parsed.estimatedFilmCostTk
              : calculateRollCostTk(len, layoutSettings.costPer39InchesTk),
        };
      }
    } catch (_) {}
    return {
      totalRollLengthInches: 24.0,
      totalRollLengthMeters: 0.61,
      usedAreaSquareInches: 420,
      totalCapacitySquareInches: 552,
      wastePercentage: 20,
      efficiencyPercentage: 80,
      totalNamesCount: 10,
      totalNumbersCount: 10,
      totalOrdersCount: 10,
      estimatedPrintTimeMinutes: 2,
      estimatedFilmCostTk: calculateRollCostTk(24.0, layoutSettings.costPer39InchesTk),
    };
  });

  // Fetch updated presets from Cloudflare D1 on initial mount & on focus / tab visibility
  useEffect(() => {
    let isMounted = true;

    const syncWithCloud = () => {
      fetchPresetsFromD1().then((d1Presets) => {
        if (isMounted && d1Presets && d1Presets.length > 0) {
          setPresets(d1Presets);
        }
      });
    };

    // Initial mount sync
    syncWithCloud();

    // Cross-tab sync within same browser
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'spidey_jersey_presets_v2' || e.key === 'spidey_user_custom_presets_v2' || e.key === 'spidey_deleted_preset_codes_v2') {
        const local = getLocalPresets();
        if (isMounted) setPresets(local);
      }
    };

    // Cross-device sync when user switches back to this browser window / tab
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        syncWithCloud();
      }
    };

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      isMounted = false;
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, []);

  // Save Presets to Local Storage and preload asset crop/aspect ratios whenever updated
  useEffect(() => {
    saveLocalPresets(presets);
    presets.forEach((p) => {
      if (p.numberAssets) {
        Object.values(p.numberAssets).forEach((url) => {
          if (url) preloadAssetImage(url);
        });
      }
      if (p.letterAssets) {
        Object.values(p.letterAssets).forEach((url) => {
          if (url) preloadAssetImage(url);
        });
      }
    });
  }, [presets]);

  // Persist rawText, activeTab, layoutSettings, canvasItems, parsedOrders to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.RAW_TEXT, rawText);
    } catch (_) {}
  }, [rawText]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.ACTIVE_TAB, activeTab);
    } catch (_) {}
  }, [activeTab]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.LAYOUT_SETTINGS, JSON.stringify(layoutSettings));
    } catch (_) {}
  }, [layoutSettings]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.PARSED_ORDERS, JSON.stringify(parsedOrders));
    } catch (_) {}
  }, [parsedOrders]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.CANVAS_ITEMS, JSON.stringify(canvasItems));
    } catch (_) {}
  }, [canvasItems]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.METRICS, JSON.stringify(metrics));
    } catch (_) {}
  }, [metrics]);

  // Initial parse on mount or re-nest when migrating cached 39" layouts to 23"
  useEffect(() => {
    const presetsMap = new Map<string, DesignPreset>(presets.map((p) => [p.code.toUpperCase(), p]));
    if (parsedOrders.length === 0) {
      const initialOrders = parseBulkInput(rawText, presetsMap);
      setParsedOrders(initialOrders);

      const targetRollW = layoutSettings.rollWidthInches || 23.0;
      const hasLegacy39Overflow =
        targetRollW <= 23.5 &&
        canvasItems.some((it) => it.x >= 0 && it.x < 39.0 && it.x + it.width > 23.1);

      if (initialOrders.length > 0 && (canvasItems.length === 0 || needs23Migration || hasLegacy39Overflow)) {
        const result = generateAutoNestingLayout(initialOrders, {
          ...layoutSettings,
          rollWidthInches: targetRollW <= 23.5 ? 23.0 : targetRollW,
        });
        setCanvasItems(result.items);
        setMetrics(result.metrics);
        setModificationLogs(result.modificationLogs || []);
      }
    } else {
      // Re-link presets to existing parsed orders in case presets were updated from D1
      const relinkedOrders = parsedOrders.map((ord) => {
        const matched = presetsMap.get(ord.designCode.toUpperCase());
        if (!matched) {
          return ord;
        }
        const wasUnmatched = ord.status !== 'matched' || !ord.matchedPreset;
        return {
          ...ord,
          matchedPreset: matched,
          status: 'matched' as const,
          errorMessage: undefined,
          nameHeightInches: wasUnmatched ? (matched.defaultNameHeightInches || ord.nameHeightInches) : ord.nameHeightInches,
          numberHeightInches: wasUnmatched ? (matched.defaultNumberHeightInches || ord.numberHeightInches) : ord.numberHeightInches,
          hasSmallChestNumber: wasUnmatched ? Boolean(matched.hasSmallChestNumber) : ord.hasSmallChestNumber,
          smallChestNumberHeightInches: wasUnmatched ? (matched.smallChestNumberHeightInches || ord.smallChestNumberHeightInches) : ord.smallChestNumberHeightInches,
        };
      });
      setParsedOrders(relinkedOrders);

      const targetRollW = layoutSettings.rollWidthInches || 23.0;
      const hasLegacy39Overflow =
        targetRollW <= 23.5 &&
        canvasItems.some((it) => it.x >= 0 && it.x < 39.0 && it.x + it.width > 23.1);
      const hasMatchedOrders = relinkedOrders.some((o) => o.status === 'matched');

      if ((needs23Migration || hasLegacy39Overflow || (canvasItems.length === 0 && hasMatchedOrders)) && relinkedOrders.length > 0) {
        const result = generateAutoNestingLayout(relinkedOrders, {
          ...layoutSettings,
          rollWidthInches: targetRollW <= 23.5 ? 23.0 : targetRollW,
        });
        setCanvasItems(result.items);
        setMetrics(result.metrics);
        setModificationLogs(result.modificationLogs || []);
      }
    }

    if (needs23Migration && presets.length > 0) {
      setNeeds23Migration(false);
      try {
        localStorage.setItem(STORAGE_KEYS.ROLL_WIDTH_23_MIGRATED, '1');
      } catch (_) {}
    }
  }, [presets]);

  // Process & Generate 39" Roll Layout
  const handleGenerateLayout = (ordersToProcess: OrderItem[]) => {
    const result = generateAutoNestingLayout(ordersToProcess, layoutSettings);
    setCanvasItems(result.items);
    setMetrics(result.metrics);
    setModificationLogs(result.modificationLogs || []);
    setActiveTab('canvas');

    // Async sync orders with Cloudflare D1
    saveOrdersToD1(ordersToProcess);
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }, [activeTab]);

  return (
    <div className="min-h-screen bg-[#171717] text-[#DEDEDE] flex flex-col font-sans selection:bg-[#F25623] selection:text-white">
      {/* Top Header & Navigation */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        metrics={metrics}
        ordersCount={parsedOrders.length}
        presetsCount={presets.length}
        fullWidth={activeTab === 'canvas'}
        rollWidthInches={layoutSettings.rollWidthInches || 23.0}
      />

      {/* Main Content Area */}
      <main className="flex-1">
        {activeTab === 'bulk' && (
          <BulkInputSection
            presets={presets}
            rawText={rawText}
            setRawText={setRawText}
            parsedOrders={parsedOrders}
            setParsedOrders={setParsedOrders}
            onGenerateLayout={handleGenerateLayout}
            layoutSettings={layoutSettings}
            setLayoutSettings={setLayoutSettings}
          />
        )}

        {activeTab === 'canvas' && (
          <CanvasEngine
            canvasItems={canvasItems}
            setCanvasItems={setCanvasItems}
            layoutSettings={layoutSettings}
            setLayoutSettings={setLayoutSettings}
            metrics={metrics}
            setMetrics={setMetrics}
            orders={parsedOrders}
            setOrders={setParsedOrders}
            presets={presets}
            rawText={rawText}
            setRawText={setRawText}
            externalModificationLogs={modificationLogs}
            setExternalModificationLogs={setModificationLogs}
          />
        )}

        {activeTab === 'database' && (
          <DatabaseManager
            presets={presets}
            setPresets={setPresets}
            onSelectPresetForTesting={(code) => {
              setRawText((prev) => `${code}, MESSI, 10\n` + prev);
              setActiveTab('bulk');
            }}
          />
        )}

        {activeTab === 'export' && (
          <ExportModal
            canvasItems={canvasItems}
            layoutSettings={layoutSettings}
            metrics={metrics}
            orders={parsedOrders}
          />
        )}
      </main>

      {/* Footer */}
      <footer className={`border-t border-white/[0.06] bg-[#1D1D1D] px-6 text-center text-xs text-[#9E9E9E] ${activeTab === 'canvas' ? 'py-2' : 'py-4'}`}>
        <span>Spidey Jersey DTF Print Automation · {layoutSettings.rollWidthInches || 23.0}" Roll Engine · 300 DPI High-Resolution Export</span>
      </footer>
    </div>
  );
}
