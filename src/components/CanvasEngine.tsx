import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  RefreshCw,
  RotateCw,
  Trash2,
  Copy,
  Sliders,
  Ruler,
  Scissors,
  Move,
  Grid,
  Layers,
  Sparkles,
  MousePointer,
  BoxSelect,
  Split,
  Link,
  Unlink,
  Eye,
  CheckCircle2,
  Undo2,
  Redo2,
  History,
  Shirt,
  Hand,
  CheckSquare,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  X,
  Plus,
  Check,
  Type,
  Minimize2,
  Expand,
  PanelRightClose,
  PanelRightOpen,
  Settings,
} from 'lucide-react';
import {
  CanvasItem,
  DesignPreset,
  DigitNestingMode,
  DigitSplitLogEntry,
  GarmentSize,
  LayoutSettings,
  OrderItem,
  RollMetrics,
} from '../types';
import { renderItemToCanvas, addImageLoadListener, getLoadedImage } from '../utils/canvasRenderer';
import { checkCollisions, generateAutoNestingLayout } from '../utils/nestingEngine';
import {
  calculateTightTextDimensions,
  computeCurvedTextLayout,
  CurvedGlyphExtent,
  getAssetInkCropBox,
  getCachedAssetAspectRatio,
  getDefaultLetterRatio,
  isPresetCurved,
  measureCalibratedFontInkMetrics,
  scanTextInkAtFontSize,
  tokenizeNameCharacters,
} from '../utils/textMeasurement';
import { DOT_HEIGHT_RATIO } from '../utils/letterAssetHelper';
import {
  calculateRollCostTk,
  DEFAULT_RATE_PER_39_INCHES_TK,
  getRatePer39InchesTk,
} from '../utils/pricing';
import { ModificationTrackerPanel } from './ModificationTrackerPanel';

interface CanvasEngineProps {
  canvasItems: CanvasItem[];
  setCanvasItems: React.Dispatch<React.SetStateAction<CanvasItem[]>>;
  layoutSettings: LayoutSettings;
  setLayoutSettings: React.Dispatch<React.SetStateAction<LayoutSettings>>;
  metrics: RollMetrics;
  setMetrics: (metrics: RollMetrics) => void;
  orders: OrderItem[];
  setOrders?: React.Dispatch<React.SetStateAction<OrderItem[]>>;
  presets?: DesignPreset[];
  rawText?: string;
  setRawText?: React.Dispatch<React.SetStateAction<string>> | ((text: string) => void);
  externalModificationLogs?: DigitSplitLogEntry[];
  setExternalModificationLogs?: React.Dispatch<React.SetStateAction<DigitSplitLogEntry[]>>;
}

function getItemBoundingBox(item: CanvasItem) {
  const rad = ((item.rotation || 0) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));

  const w = item.width;
  const h = item.height;

  const aabbW = w * cos + h * sin;
  const aabbH = w * sin + h * cos;

  const cx = item.x + w / 2;
  const cy = item.y + h / 2;

  return {
    x: cx - aabbW / 2,
    y: cy - aabbH / 2,
    width: aabbW,
    height: aabbH,
    cx,
    cy,
  };
}

function getGroupBoundingBox(items: CanvasItem[]) {
  if (items.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  items.forEach((it) => {
    const bbox = getItemBoundingBox(it);
    if (bbox.x < minX) minX = bbox.x;
    if (bbox.y < minY) minY = bbox.y;
    if (bbox.x + bbox.width > maxX) maxX = bbox.x + bbox.width;
    if (bbox.y + bbox.height > maxY) maxY = bbox.y + bbox.height;
  });

  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

function normalizeAngleDeg(deg: number): number {
  return ((Math.round(deg) % 360) + 360) % 360;
}

function inferSelectionRotation(itemsList: CanvasItem[], fallbackAngle: number = 0): number {
  if (itemsList.length === 0) return 0;
  const firstRot = normalizeAngleDeg(itemsList[0].rotation || 0);
  if (itemsList.length === 1) return firstRot;
  const allUniform = itemsList.every((it) => {
    const r = normalizeAngleDeg(it.rotation || 0);
    const diff = Math.abs(r - firstRot);
    return diff <= 1 || diff >= 359;
  });
  return allUniform ? firstRot : normalizeAngleDeg(fallbackAngle);
}

interface RotationItemSnapshot {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

function computeGroupRotatedItems(
  sourceItems: CanvasItem[],
  targetIdSet: Set<string>,
  deltaDeg: number,
  groupCx: number,
  groupCy: number,
  initialMap?: Map<string, RotationItemSnapshot>
): CanvasItem[] {
  const rad = (deltaDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const multi = targetIdSet.size > 1;

  return sourceItems.map((it) => {
    if (!targetIdSet.has(it.id)) return it;
    const base = initialMap?.get(it.id) ?? {
      x: it.x,
      y: it.y,
      width: it.width,
      height: it.height,
      rotation: it.rotation || 0,
    };
    const nextRot = normalizeAngleDeg((base.rotation || 0) + deltaDeg);

    if (!multi) {
      return {
        ...it,
        rotation: nextRot,
      };
    }

    const itemCx = base.x + base.width / 2;
    const itemCy = base.y + base.height / 2;
    const dx = itemCx - groupCx;
    const dy = itemCy - groupCy;
    const newCx = groupCx + (dx * cos - dy * sin);
    const newCy = groupCy + (dx * sin + dy * cos);

    return {
      ...it,
      x: parseFloat((newCx - base.width / 2).toFixed(2)),
      y: parseFloat((newCy - base.height / 2).toFixed(2)),
      rotation: nextRot,
    };
  });
}

function findOpenSpotOnSheet(
  existingItems: CanvasItem[],
  itemW: number,
  itemH: number,
  rotationDeg: number,
  rollWidthInches: number,
  cutGap: number
): { x: number; y: number } {
  const safeGap = Math.max(0.05, cutGap || 0.1);
  const edgePad = Math.max(0.15, safeGap);
  const rad = ((rotationDeg || 0) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const aabbW = itemW * cos + itemH * sin;
  const aabbH = itemW * sin + itemH * cos;

  const existingBBoxes = existingItems
    .filter((it) => it.x + it.width > 0 && it.x < rollWidthInches)
    .map((it) => getItemBoundingBox(it));

  const yCandidatesSet = new Set<number>([edgePad]);
  const xCandidatesSet = new Set<number>([edgePad]);

  existingBBoxes.forEach((b) => {
    yCandidatesSet.add(parseFloat(Math.max(edgePad, b.y).toFixed(2)));
    yCandidatesSet.add(parseFloat((b.y + b.height + safeGap).toFixed(2)));
    xCandidatesSet.add(parseFloat((b.x + b.width + safeGap).toFixed(2)));
  });

  const maxBottom = existingBBoxes.reduce((acc, b) => Math.max(acc, b.y + b.height), 0);
  yCandidatesSet.add(parseFloat((maxBottom > 0 ? maxBottom + safeGap : edgePad).toFixed(2)));

  const sortedYs = Array.from(yCandidatesSet).sort((a, b) => a - b);
  const maxValidX = Math.max(edgePad, rollWidthInches - edgePad - aabbW);
  const sortedXs = Array.from(xCandidatesSet)
    .filter((x) => x >= edgePad - 0.001 && x <= maxValidX + 0.001)
    .sort((a, b) => a - b);

  const halfPad = Math.max(0.02, safeGap * 0.85);

  for (const candY of sortedYs) {
    for (const candX of sortedXs) {
      const clampedX = Math.min(maxValidX, Math.max(edgePad, candX));
      const overlaps = existingBBoxes.some(
        (b) =>
          clampedX < b.x + b.width + halfPad &&
          clampedX + aabbW + halfPad > b.x &&
          candY < b.y + b.height + halfPad &&
          candY + aabbH + halfPad > b.y
      );
      if (!overlaps) {
        return {
          x: parseFloat((clampedX + (aabbW - itemW) / 2).toFixed(2)),
          y: parseFloat((candY + (aabbH - itemH) / 2).toFixed(2)),
        };
      }
    }
  }

  return {
    x: parseFloat(edgePad.toFixed(2)),
    y: parseFloat((maxBottom > 0 ? maxBottom + safeGap : edgePad).toFixed(2)),
  };
}

export type ResizeHandleType = 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e';

export const CanvasEngine: React.FC<CanvasEngineProps> = ({
  canvasItems,
  setCanvasItems,
  layoutSettings,
  setLayoutSettings,
  metrics,
  setMetrics,
  orders,
  setOrders,
  presets = [],
  rawText,
  setRawText,
  externalModificationLogs,
  setExternalModificationLogs,
}) => {
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [internalModificationLogs, setInternalModificationLogs] = useState<DigitSplitLogEntry[]>([]);
  const modificationLogs = externalModificationLogs ?? internalModificationLogs;
  const setModificationLogs = setExternalModificationLogs ?? setInternalModificationLogs;
  const [activeSideTab, setActiveSideTab] = useState<'inspector' | 'tracker'>('inspector');
  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [activeResizeHandle, setActiveResizeHandle] = useState<ResizeHandleType | null>(null);
  const [hoveredHandle, setHoveredHandle] = useState<string | null>(null);
  const [dragStartPos, setDragStartPos] = useState<{ x: number; y: number } | null>(null);
  const [initialItemPositions, setInitialItemPositions] = useState<Map<string, { x: number; y: number }>>(
    new Map()
  );
  const [initialResizeState, setInitialResizeState] = useState<{
    singleItem?: { id: string; x: number; y: number; width: number; height: number; letterCapHeightInches?: number };
    groupItems?: { id: string; x: number; y: number; width: number; height: number; letterCapHeightInches?: number }[];
    groupBBox?: { x: number; y: number; width: number; height: number };
  } | null>(null);

  const [selectionBox, setSelectionBox] = useState<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
  } | null>(null);

  const [zoom, setZoom] = useState<number>(0.65); // Scale factor
  const [zoomInput, setZoomInput] = useState<string>('65%');
  const [isEditingZoom, setIsEditingZoom] = useState<boolean>(false);
  const [fontTick, setFontTick] = useState<number>(0);

  // Direct Inline Text Editing, Add New Item Modal & Pricing Rate Settings State
  const [inlineEditText, setInlineEditText] = useState<string>('');
  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const [addMode, setAddMode] = useState<'name' | 'number' | 'both'>('both');
  const [addPresetCode, setAddPresetCode] = useState<string>('');
  const [addNameText, setAddNameText] = useState<string>('');
  const [addNumberText, setAddNumberText] = useState<string>('');
  const [isEditingCostRate, setIsEditingCostRate] = useState<boolean>(false);
  const [costRateDraft, setCostRateDraft] = useState<string>(() =>
    String(getRatePer39InchesTk(layoutSettings.costPer39InchesTk))
  );
  const [addGarmentSize, setAddGarmentSize] = useState<GarmentSize>('Adult');
  const [addChestNumber, setAddChestNumber] = useState<boolean>(false);
  const [addFormError, setAddFormError] = useState<string>('');
  const [groupRotationAngle, setGroupRotationAngle] = useState<number>(0);
  const [isRightPanelOpen, setIsRightPanelOpen] = useState<boolean>(true);
  const [isFullScreen, setIsFullScreen] = useState<boolean>(false);
  const [isSpacePressed, setIsSpacePressed] = useState<boolean>(false);
  const [isSpacePanning, setIsSpacePanning] = useState<boolean>(false);
  const [alignTargetMode, setAlignTargetMode] = useState<'selection' | 'sheet'>('selection');
  const [hoveredAlignLabel, setHoveredAlignLabel] = useState<string | null>(null);

  // Mobile / Touch Editing State (Desktop mouse behavior remains unchanged)
  const [touchMode, setTouchMode] = useState<'select' | 'pan'>('select');
  const [mobileMultiSelect, setMobileMultiSelect] = useState<boolean>(false);
  const [isDraggingVScroll, setIsDraggingVScroll] = useState<boolean>(false);
  const [isDraggingHScroll, setIsDraggingHScroll] = useState<boolean>(false);
  const [mobileScrollMetrics, setMobileScrollMetrics] = useState({
    scrollTop: 0,
    scrollHeight: 1,
    clientHeight: 1,
    scrollLeft: 0,
    scrollWidth: 1,
    clientWidth: 1,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollWrapperRef = useRef<HTMLDivElement | null>(null);
  const inspectorSectionRef = useRef<HTMLDivElement | null>(null);
  const inlineQuickInputRef = useRef<HTMLInputElement | null>(null);
  const skipNextBlurCommitRef = useRef<boolean>(false);
  const vTrackInnerRef = useRef<HTMLDivElement | null>(null);
  const hTrackInnerRef = useRef<HTMLDivElement | null>(null);

  // Touch, Pinch Zoom & Scrollbar gesture tracking refs
  const zoomRef = useRef<number>(zoom);
  zoomRef.current = zoom;
  const activeTouchPointersRef = useRef<Map<number, { clientX: number; clientY: number }>>(new Map());
  const pinchStateRef = useRef<{
    startDist: number;
    startZoom: number;
    lastMidX: number;
    lastMidY: number;
  } | null>(null);
  const pendingPinchScrollRef = useRef<{ left: number; top: number } | null>(null);
  const pendingCursorZoomRef = useRef<{
    canvasX: number;
    canvasY: number;
    clientX: number;
    clientY: number;
  } | null>(null);
  const isSpacePressedRef = useRef<boolean>(false);
  const fitSheetToScreenRef = useRef<() => void>(() => {});
  const drawViewportRef = useRef<() => void>(() => {});
  const spacePanSessionRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
  } | null>(null);
  const gestureWasMultiTouchRef = useRef<boolean>(false);
  const vScrollDragOffsetRef = useRef<number>(0);
  const hScrollDragOffsetRef = useRef<number>(0);
  const touchTapCandidateRef = useRef<{
    pointerId: number;
    itemId: string;
    wasAlreadySelected: boolean;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const marqueeBaseSelectionRef = useRef<string[]>([]);
  const activeInteractionPointerTypeRef = useRef<string>('mouse');

  // Initialize modification logs on mount or orders update if empty
  useEffect(() => {
    if (orders.length > 0 && modificationLogs.length === 0) {
      const result = generateAutoNestingLayout(orders, layoutSettings);
      if (result.modificationLogs && result.modificationLogs.length > 0) {
        setModificationLogs(result.modificationLogs);
      }
    }
  }, [orders]);

  // Listen for dynamic custom font (.ttf/.woff) and remote R2 images loading completion to refresh canvas immediately
  useEffect(() => {
    if (document.fonts) {
      document.fonts.ready.then(() => {
        setFontTick((prev) => prev + 1);
      });
      const handleLoadingDone = () => setFontTick((prev) => prev + 1);
      document.fonts.addEventListener('loadingdone', handleLoadingDone);

      const unsubscribeImg = addImageLoadListener(() => {
        setFontTick((prev) => prev + 1);
      });

      return () => {
        document.fonts.removeEventListener('loadingdone', handleLoadingDone);
        unsubscribeImg();
      };
    } else {
      const unsubscribeImg = addImageLoadListener(() => {
        setFontTick((prev) => prev + 1);
      });
      return () => unsubscribeImg();
    }
  }, []);

  const canvasItemsRef = useRef<CanvasItem[]>(canvasItems);
  useEffect(() => {
    canvasItemsRef.current = canvasItems;
  }, [canvasItems]);

  // History stack for Undo / Redo (up to 60 snapshots)
  const [history, setHistory] = useState<CanvasItem[][]>(() => [canvasItems]);
  const [historyIndex, setHistoryIndex] = useState<number>(0);
  const dragStartSnapshotRef = useRef<CanvasItem[] | null>(null);
  const rotationSliderSessionRef = useRef<{
    baseAngle: number;
    groupCx: number;
    groupCy: number;
    initialItems: Map<string, RotationItemSnapshot>;
    startSnapshot: CanvasItem[];
  } | null>(null);

  // Sync initial canvasItems into history if history only had empty state on first real load
  useEffect(() => {
    if (history.length === 1 && history[0].length === 0 && canvasItems.length > 0) {
      setHistory([canvasItems]);
      setHistoryIndex(0);
    }
  }, [canvasItems, history]);

  // Record a new state to history
  const recordHistoryState = useCallback((newItems: CanvasItem[]) => {
    setHistory((prevHistory) => {
      const truncated = prevHistory.slice(0, historyIndex + 1);
      const currentTop = truncated[truncated.length - 1];
      if (currentTop && JSON.stringify(currentTop) === JSON.stringify(newItems)) {
        return prevHistory;
      }
      const updated = [...truncated, newItems];
      if (updated.length > 60) {
        return updated.slice(updated.length - 60);
      }
      return updated;
    });
    setHistoryIndex((prevIndex) => Math.min(prevIndex + 1, 59));
  }, [historyIndex]);

  // Apply state change and record to history outside React state updaters
  const applyCanvasItemsWithHistory = useCallback((
    updater: CanvasItem[] | ((prev: CanvasItem[]) => CanvasItem[])
  ) => {
    const next = typeof updater === 'function' ? updater(canvasItemsRef.current) : updater;
    canvasItemsRef.current = next;
    setCanvasItems(next);
    recordHistoryState(next);
  }, [recordHistoryState, setCanvasItems]);

  // Undo Handler
  const handleUndo = useCallback(() => {
    rotationSliderSessionRef.current = null;
    if (historyIndex > 0) {
      const nextIdx = historyIndex - 1;
      const targetState = history[nextIdx];
      if (targetState) {
        canvasItemsRef.current = targetState;
        setCanvasItems(targetState);
        setHistoryIndex(nextIdx);
        const existingIds = new Set(targetState.map((i) => i.id));
        const survivingIds = selectedItemIds.filter((id) => existingIds.has(id));
        setSelectedItemIds(survivingIds);
        const survivingItems = targetState.filter((i) => survivingIds.includes(i.id));
        setGroupRotationAngle(inferSelectionRotation(survivingItems, 0));
      }
    }
  }, [history, historyIndex, selectedItemIds, setCanvasItems]);

  // Redo Handler
  const handleRedo = useCallback(() => {
    rotationSliderSessionRef.current = null;
    if (historyIndex < history.length - 1) {
      const nextIdx = historyIndex + 1;
      const targetState = history[nextIdx];
      if (targetState) {
        canvasItemsRef.current = targetState;
        setCanvasItems(targetState);
        setHistoryIndex(nextIdx);
        const existingIds = new Set(targetState.map((i) => i.id));
        const survivingIds = selectedItemIds.filter((id) => existingIds.has(id));
        setSelectedItemIds(survivingIds);
        const survivingItems = targetState.filter((i) => survivingIds.includes(i.id));
        setGroupRotationAngle(inferSelectionRotation(survivingItems, 0));
      }
    }
  }, [history, historyIndex, selectedItemIds, setCanvasItems]);

  // Keyboard Arrow Key Nudging, Space+Drag Panning, Fit (Ctrl+0) & Undo/Redo Listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if typing inside text inputs, textareas, or selects
      const activeTag = document.activeElement?.tagName?.toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select') {
        return;
      }

      if (e.code === 'Space' || e.key === ' ') {
        if (!isAddModalOpen) {
          e.preventDefault();
          if (!isSpacePressedRef.current) {
            isSpacePressedRef.current = true;
            setIsSpacePressed(true);
          }
        }
        return;
      }

      const isCtrlOrCmd = e.ctrlKey || e.metaKey;

      // Undo: Ctrl+Z or Cmd+Z (without Shift)
      if (isCtrlOrCmd && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }

      // Redo: Ctrl+Shift+Z or Cmd+Shift+Z or Ctrl+Y or Cmd+Y
      if (
        (isCtrlOrCmd && e.key.toLowerCase() === 'z' && e.shiftKey) ||
        (isCtrlOrCmd && e.key.toLowerCase() === 'y')
      ) {
        e.preventDefault();
        handleRedo();
        return;
      }

      // Fit to Screen: Ctrl+0 or Cmd+0
      if (isCtrlOrCmd && e.key === '0') {
        e.preventDefault();
        fitSheetToScreenRef.current();
        return;
      }

      // Select All: Ctrl+A or Cmd+A
      if (isCtrlOrCmd && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedItemIds(canvasItemsRef.current.map((i) => i.id));
        return;
      }

      if (selectedItemIds.length === 0) {
        if (e.key === 'Escape' && isFullScreen && !isAddModalOpen) {
          e.preventDefault();
          setIsFullScreen(false);
        }
        return;
      }

      // Nudge amount: Default 0.10" (fine adjustment), Shift + Arrow: 0.50" (faster nudge)
      const nudgeAmount = e.shiftKey ? 0.50 : 0.10;

      switch (e.key) {
        case 'ArrowUp':
          e.preventDefault();
          applyCanvasItemsWithHistory((prev) =>
            prev.map((it) =>
              selectedItemIds.includes(it.id)
                ? { ...it, y: Math.max(0, parseFloat((it.y - nudgeAmount).toFixed(2))) }
                : it
            )
          );
          break;

        case 'ArrowDown':
          e.preventDefault();
          applyCanvasItemsWithHistory((prev) =>
            prev.map((it) =>
              selectedItemIds.includes(it.id)
                ? { ...it, y: parseFloat((it.y + nudgeAmount).toFixed(2)) }
                : it
            )
          );
          break;

        case 'ArrowLeft':
          e.preventDefault();
          applyCanvasItemsWithHistory((prev) =>
            prev.map((it) =>
              selectedItemIds.includes(it.id)
                ? { ...it, x: Math.max(-PASTEBOARD_MARGIN_X, parseFloat((it.x - nudgeAmount).toFixed(2))) }
                : it
            )
          );
          break;

        case 'ArrowRight':
          e.preventDefault();
          applyCanvasItemsWithHistory((prev) =>
            prev.map((it) =>
              selectedItemIds.includes(it.id)
                ? { ...it, x: parseFloat((it.x + nudgeAmount).toFixed(2)) }
                : it
            )
          );
          break;

        case 'Delete':
        case 'Backspace':
          e.preventDefault();
          applyCanvasItemsWithHistory((prev) => prev.filter((it) => !selectedItemIds.includes(it.id)));
          setSelectedItemIds([]);
          break;

        case 'Escape':
          e.preventDefault();
          setSelectedItemIds([]);
          break;
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.key === ' ') {
        const activeTag = document.activeElement?.tagName?.toLowerCase();
        if (activeTag !== 'input' && activeTag !== 'textarea' && activeTag !== 'select' && !isAddModalOpen) {
          e.preventDefault();
        }
        isSpacePressedRef.current = false;
        setIsSpacePressed(false);
        if (spacePanSessionRef.current) {
          spacePanSessionRef.current = null;
          setIsSpacePanning(false);
        }
      }
    };

    const handleWindowBlur = () => {
      isSpacePressedRef.current = false;
      setIsSpacePressed(false);
      spacePanSessionRef.current = null;
      setIsSpacePanning(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [selectedItemIds, isAddModalOpen, isFullScreen, handleUndo, handleRedo, applyCanvasItemsWithHistory]);

  const MIN_ZOOM = 0.15;
  const MAX_ZOOM = 32.0; // Adobe Illustrator style 3200% maximum zoom
  const ZOOM_STOPS = [0.15, 0.25, 0.3333, 0.5, 0.6667, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];

  const PASTEBOARD_MARGIN_X = 10; // 10 inches left and right pasteboard workspace
  const PASTEBOARD_MARGIN_Y = 3;  // 3 inches top and bottom pasteboard workspace

  const pixelsPerInch = 20 * zoom; // Scale factor for screen display
  const rollWidthInches = layoutSettings.rollWidthInches || 23.0;
  const totalRollHeightInches = metrics.totalRollLengthInches || 24.0;
  const workspaceWidthInches = rollWidthInches + PASTEBOARD_MARGIN_X * 2;
  const workspaceHeightInches = totalRollHeightInches + PASTEBOARD_MARGIN_Y * 2;
  const canvasWidthPx = Math.round(workspaceWidthInches * pixelsPerInch);
  const canvasHeightPx = Math.round(workspaceHeightInches * pixelsPerInch);

  const syncMobileScrollMetrics = useCallback(() => {
    const wrapper = scrollWrapperRef.current;
    if (!wrapper) return;
    setMobileScrollMetrics({
      scrollTop: wrapper.scrollTop,
      scrollHeight: Math.max(1, wrapper.scrollHeight),
      clientHeight: Math.max(1, wrapper.clientHeight),
      scrollLeft: wrapper.scrollLeft,
      scrollWidth: Math.max(1, wrapper.scrollWidth),
      clientWidth: Math.max(1, wrapper.clientWidth),
    });
  }, []);

  // Mobile-only initial auto-fit & horizontal scroll centering on the 39" active print sheet
  const centerSheetHorizontally = useCallback((targetZoom: number) => {
    const wrapper = scrollWrapperRef.current;
    if (!wrapper) return;
    const ppi = 20 * targetZoom;
    const sheetLeftPx = PASTEBOARD_MARGIN_X * ppi;
    const sheetWidthPx = rollWidthInches * ppi;
    const availW = wrapper.clientWidth;
    if (sheetWidthPx <= availW) {
      wrapper.scrollLeft = Math.max(0, sheetLeftPx - (availW - sheetWidthPx) / 2);
    } else {
      wrapper.scrollLeft = Math.max(0, sheetLeftPx - 6);
    }
    syncMobileScrollMetrics();
  }, [rollWidthInches, syncMobileScrollMetrics]);

  const fitSheetForMobile = useCallback(() => {
    const wrapper = scrollWrapperRef.current;
    const docW = typeof document !== 'undefined' ? document.documentElement.clientWidth : 360;
    const winW = typeof window !== 'undefined' ? window.innerWidth : 360;
    const realScreenW = Math.min(docW || winW, winW || docW);
    const availW = wrapper && wrapper.clientWidth > 0 && wrapper.clientWidth <= realScreenW
      ? wrapper.clientWidth
      : Math.max(240, realScreenW - 56);
    const idealZoom = parseFloat(
      Math.max(0.15, Math.min(0.85, (availW - 10) / (rollWidthInches * 20))).toFixed(2)
    );
    zoomRef.current = idealZoom;
    setZoom(idealZoom);
    requestAnimationFrame(() => {
      setTimeout(() => centerSheetHorizontally(idealZoom), 60);
    });
  }, [rollWidthInches, centerSheetHorizontally]);

  const applyZoomAtViewportPoint = useCallback((nextZoomRaw: number, clientX?: number, clientY?: number) => {
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, parseFloat(nextZoomRaw.toFixed(4))));
    const prevZoom = zoomRef.current;
    if (Math.abs(nextZoom - prevZoom) < 0.0005) return;

    const container = containerRef.current;
    const wrapper = scrollWrapperRef.current;
    if (container && wrapper) {
      const wRect = wrapper.getBoundingClientRect();
      const anchorX = clientX ?? wRect.left + wRect.width / 2;
      const anchorY = clientY ?? wRect.top + wRect.height / 2;

      // Preserve the original DOM anchor if multiple wheel ticks fire before React commits
      if (!pendingCursorZoomRef.current) {
        const cRect = container.getBoundingClientRect();
        pendingCursorZoomRef.current = {
          canvasX: (anchorX - cRect.left) / prevZoom,
          canvasY: (anchorY - cRect.top) / prevZoom,
          clientX: anchorX,
          clientY: anchorY,
        };
      } else {
        pendingCursorZoomRef.current.clientX = anchorX;
        pendingCursorZoomRef.current.clientY = anchorY;
      }
    }

    zoomRef.current = nextZoom;
    setZoom(nextZoom);
  }, []);

  const stepZoomIn = useCallback(() => {
    const cur = zoomRef.current;
    const next = ZOOM_STOPS.find((s) => s > cur + 0.005) ?? MAX_ZOOM;
    applyZoomAtViewportPoint(next);
  }, [applyZoomAtViewportPoint]);

  const stepZoomOut = useCallback(() => {
    const cur = zoomRef.current;
    const prev = [...ZOOM_STOPS].reverse().find((s) => s < cur - 0.005) ?? MIN_ZOOM;
    applyZoomAtViewportPoint(prev);
  }, [applyZoomAtViewportPoint]);

  const commitZoomInput = useCallback((rawValue?: string) => {
    const text = (rawValue ?? zoomInput).replace(/[^0-9.]/g, '');
    const parsed = parseFloat(text);
    if (!Number.isNaN(parsed) && parsed > 0) {
      const clampedPct = Math.max(MIN_ZOOM * 100, Math.min(MAX_ZOOM * 100, parsed));
      applyZoomAtViewportPoint(clampedPct / 100);
      setZoomInput(`${Math.round(clampedPct)}%`);
    } else {
      setZoomInput(`${Math.round(zoomRef.current * 100)}%`);
    }
    setIsEditingZoom(false);
  }, [zoomInput, applyZoomAtViewportPoint]);

  useEffect(() => {
    if (!isEditingZoom) {
      setZoomInput(`${Math.round(zoom * 100)}%`);
    }
  }, [zoom, isEditingZoom]);

  const fitSheetToScreen = useCallback(() => {
    const wrapper = scrollWrapperRef.current;
    if (!wrapper) return;
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      fitSheetForMobile();
      return;
    }

    const availW = Math.max(280, wrapper.clientWidth - 28);
    const availH = Math.max(260, wrapper.clientHeight - 36);
    const totalHeightInches = metrics.totalRollLengthInches || 24.0;

    const widthFit = availW / ((rollWidthInches + 1.5) * 20);
    const heightFit = availH / ((totalHeightInches + 1.5) * 20);
    const rawIdeal =
      totalHeightInches <= rollWidthInches * 1.85 ? Math.min(widthFit, heightFit) : widthFit;
    const idealZoom = parseFloat(Math.max(MIN_ZOOM, Math.min(2.5, rawIdeal)).toFixed(2));

    pendingCursorZoomRef.current = null;
    pendingPinchScrollRef.current = null;
    zoomRef.current = idealZoom;
    setZoom(idealZoom);

    requestAnimationFrame(() => {
      setTimeout(() => {
        centerSheetHorizontally(idealZoom);
        if (scrollWrapperRef.current) {
          const ppi = 20 * idealZoom;
          scrollWrapperRef.current.scrollTop = Math.max(0, PASTEBOARD_MARGIN_Y * ppi - 24);
          syncMobileScrollMetrics();
          drawViewportRef.current();
        }
      }, 40);
    });
  }, [centerSheetHorizontally, fitSheetForMobile, metrics.totalRollLengthInches, rollWidthInches, syncMobileScrollMetrics]);
  fitSheetToScreenRef.current = fitSheetToScreen;

  // Prevent Chrome whole-page zoom & perform Illustrator-style cursor-centered Ctrl/Alt + Scroll zoom
  useEffect(() => {
    const wrapper = scrollWrapperRef.current;
    if (!wrapper) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        const clampedDelta = Math.max(-240, Math.min(240, e.deltaY));
        const zoomFactor = Math.exp(-clampedDelta * 0.0021);
        applyZoomAtViewportPoint(zoomRef.current * zoomFactor, e.clientX, e.clientY);
      }
    };

    const handleMultiTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        e.preventDefault();
      }
    };

    wrapper.addEventListener('wheel', handleWheel, { passive: false });
    wrapper.addEventListener('touchmove', handleMultiTouchMove, { passive: false });
    return () => {
      wrapper.removeEventListener('wheel', handleWheel);
      wrapper.removeEventListener('touchmove', handleMultiTouchMove);
    };
  }, [applyZoomAtViewportPoint]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const realW = Math.min(document.documentElement.clientWidth || window.innerWidth, window.innerWidth);
      if (realW < 1024) {
        requestAnimationFrame(() => fitSheetForMobile());
      }
    }
  }, [fitSheetForMobile]);

  // Apply anchored scroll offset synchronously right after cursor zoom or pinch zoom updates virtual workspace dimensions
  useLayoutEffect(() => {
    const wrapper = scrollWrapperRef.current;
    const container = containerRef.current;
    if (wrapper && container && pendingCursorZoomRef.current) {
      const anchor = pendingCursorZoomRef.current;
      pendingCursorZoomRef.current = null;
      const cRect = container.getBoundingClientRect();
      const newScreenX = cRect.left + anchor.canvasX * zoom;
      const newScreenY = cRect.top + anchor.canvasY * zoom;
      wrapper.scrollLeft = Math.max(0, wrapper.scrollLeft + (newScreenX - anchor.clientX));
      wrapper.scrollTop = Math.max(0, wrapper.scrollTop + (newScreenY - anchor.clientY));
    } else if (wrapper && pendingPinchScrollRef.current) {
      wrapper.scrollLeft = Math.max(0, pendingPinchScrollRef.current.left);
      wrapper.scrollTop = Math.max(0, pendingPinchScrollRef.current.top);
      pendingPinchScrollRef.current = null;
    }
    syncMobileScrollMetrics();
    drawViewportRef.current();
  }, [zoom, metrics.totalRollLengthInches, canvasItems.length, isFullScreen, isRightPanelOpen, syncMobileScrollMetrics]);

  // Detect collisions
  const collisionsMap = checkCollisions(canvasItems, layoutSettings.marginInches);

  // Re-calculate roll metrics when items or settings change
  useEffect(() => {
    const printableItems = canvasItems.filter((it) => {
      const bbox = getItemBoundingBox(it);
      return bbox.x + bbox.width > 0.01 && bbox.x < rollWidthInches;
    });

    const marginGap = typeof layoutSettings.marginInches === 'number' ? layoutSettings.marginInches : 0.2;
    let maxY = 0;
    let totalUsedArea = 0;
    printableItems.forEach((it) => {
      const bbox = getItemBoundingBox(it);
      if (bbox.y + bbox.height > maxY) maxY = bbox.y + bbox.height;
      totalUsedArea += it.width * it.height;
    });

    const totalRollHeight = printableItems.length > 0 ? Math.max(1.0, maxY + marginGap) : 12.0;
    const capacityArea = rollWidthInches * totalRollHeight;
    const efficiency = Math.min(100, parseFloat(((totalUsedArea / (capacityArea || 1)) * 100).toFixed(1)));
    const waste = parseFloat((100 - efficiency).toFixed(1));

    setMetrics({
      totalRollLengthInches: parseFloat(totalRollHeight.toFixed(2)),
      totalRollLengthMeters: parseFloat((totalRollHeight * 0.0254).toFixed(2)),
      usedAreaSquareInches: parseFloat(totalUsedArea.toFixed(1)),
      totalCapacitySquareInches: parseFloat(capacityArea.toFixed(1)),
      wastePercentage: waste,
      efficiencyPercentage: efficiency,
      totalNamesCount: printableItems.filter((i) => i.itemType === 'name').length,
      totalNumbersCount: printableItems.filter((i) => i.itemType === 'number').length,
      totalOrdersCount: orders.length,
      estimatedPrintTimeMinutes: Math.ceil(totalRollHeight / 12.5),
      estimatedFilmCostTk: calculateRollCostTk(totalRollHeight, layoutSettings.costPer39InchesTk),
    });
  }, [canvasItems, layoutSettings, orders.length, rollWidthInches, setMetrics]);

  // Viewport-Virtualized Main Canvas Renderer (Sharp vectors & constant VRAM up to 3200% zoom)
  const drawCanvasViewport = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const wrapper = scrollWrapperRef.current;
    if (!canvas || !container || !wrapper) return;

    const totalHeightInches = totalRollHeightInches;
    const wRect = wrapper.getBoundingClientRect();
    const cRect = container.getBoundingClientRect();

    // Exact visible intersection between the virtual workspace container and scroll viewport
    const rawLeft = Math.max(0, wRect.left - cRect.left);
    const rawTop = Math.max(0, wRect.top - cRect.top);
    const viewLeft = Math.max(0, Math.min(Math.max(0, canvasWidthPx - 1), Math.floor(rawLeft)));
    const viewTop = Math.max(0, Math.min(Math.max(0, canvasHeightPx - 1), Math.floor(rawTop)));
    const visW = Math.max(
      1,
      Math.min(
        Math.max(1, canvasWidthPx - viewLeft),
        Math.ceil(wRect.right - Math.max(wRect.left, cRect.left)) + 2
      )
    );
    const visH = Math.max(
      1,
      Math.min(
        Math.max(1, canvasHeightPx - viewTop),
        Math.ceil(wRect.bottom - Math.max(wRect.top, cRect.top)) + 2
      )
    );

    const dpr = Math.min(2.5, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const bufW = Math.max(1, Math.round(visW * dpr));
    const bufH = Math.max(1, Math.round(visH * dpr));

    canvas.style.left = `${viewLeft}px`;
    canvas.style.top = `${viewTop}px`;
    canvas.style.width = `${visW}px`;
    canvas.style.height = `${visH}px`;

    if (canvas.width !== bufW || canvas.height !== bufH) {
      canvas.width = bufW;
      canvas.height = bufH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.translate(-viewLeft, -viewTop);

    // 1. Fill visible workspace slice with soft studio charcoal (#1E1E1E)
    ctx.fillStyle = '#1E1E1E';
    ctx.fillRect(viewLeft, viewTop, visW, visH);

    // Left & Right Pasteboard text watermark labels
    if (viewTop < 48) {
      ctx.save();
      ctx.fillStyle = 'rgba(222, 222, 222, 0.16)';
      ctx.font = `700 ${Math.max(8, Math.round(9 * Math.min(1.15, zoom)))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';

      const leftPasteboardCenterPx = (PASTEBOARD_MARGIN_X / 2) * pixelsPerInch;
      const rightPasteboardCenterPx = (PASTEBOARD_MARGIN_X + rollWidthInches + PASTEBOARD_MARGIN_X / 2) * pixelsPerInch;

      ctx.fillText('PARKED PASTEBOARD', leftPasteboardCenterPx, 22);
      ctx.fillText('PARKED PASTEBOARD', rightPasteboardCenterPx, 22);
      ctx.restore();
    }

    // 2. Draw Active Printable Sheet Artboard (skip expensive shadow when zoomed deep inside)
    const artboardXPx = PASTEBOARD_MARGIN_X * pixelsPerInch;
    const artboardYPx = PASTEBOARD_MARGIN_Y * pixelsPerInch;
    const artboardWPx = rollWidthInches * pixelsPerInch;
    const artboardHPx = totalHeightInches * pixelsPerInch;

    const abLeft = Math.max(viewLeft, artboardXPx);
    const abTop = Math.max(viewTop, artboardYPx);
    const abRight = Math.min(viewLeft + visW, artboardXPx + artboardWPx);
    const abBottom = Math.min(viewTop + visH, artboardYPx + artboardHPx);

    if (artboardWPx < 8000 && artboardHPx < 8000) {
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 10;
      ctx.fillStyle = '#565656';
      ctx.fillRect(artboardXPx, artboardYPx, artboardWPx, artboardHPx);
      ctx.restore();
    } else if (abRight > abLeft && abBottom > abTop) {
      ctx.fillStyle = '#565656';
      ctx.fillRect(abLeft, abTop, abRight - abLeft, abBottom - abTop);
    }

    // Outer Artboard Printable Sheet Edge Border (#F25623)
    ctx.strokeStyle = '#F25623';
    ctx.lineWidth = 2;
    ctx.strokeRect(artboardXPx, artboardYPx, artboardWPx, artboardHPx);

    // Artboard Sheet Title Badge (rounded top pill tab)
    if (
      artboardXPx + 208 >= viewLeft &&
      artboardXPx <= viewLeft + visW &&
      artboardYPx >= viewTop &&
      artboardYPx - 24 <= viewTop + visH
    ) {
      ctx.save();
      ctx.fillStyle = '#F25623';
      ctx.beginPath();
      ctx.roundRect(artboardXPx, artboardYPx - 22, 208, 22, [8, 8, 0, 0]);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 10px "JetBrains Mono", monospace';
      ctx.fillText(`${rollWidthInches.toFixed(1)}" ACTIVE PRINT SHEET`, artboardXPx + 10, artboardYPx - 7);
      ctx.restore();
    }

    // 3. Render visible Canvas Items inside Artboard coordinate system (culled for 60fps at 3200%)
    const viewLeftIn = viewLeft / pixelsPerInch - PASTEBOARD_MARGIN_X;
    const viewRightIn = (viewLeft + visW) / pixelsPerInch - PASTEBOARD_MARGIN_X;
    const viewTopIn = viewTop / pixelsPerInch - PASTEBOARD_MARGIN_Y;
    const viewBottomIn = (viewTop + visH) / pixelsPerInch - PASTEBOARD_MARGIN_Y;
    const cullPadIn = 1.0;

    ctx.save();
    ctx.translate(artboardXPx, artboardYPx);

    canvasItems.forEach((item) => {
      const itemBBox = getItemBoundingBox(item);
      if (
        itemBBox.x + itemBBox.width < viewLeftIn - cullPadIn ||
        itemBBox.x > viewRightIn + cullPadIn ||
        itemBBox.y + itemBBox.height < viewTopIn - cullPadIn ||
        itemBBox.y > viewBottomIn + cullPadIn
      ) {
        return;
      }

      // Check if item is parked on the pasteboard outside active printable sheet
      const isOutside = itemBBox.x < 0 || itemBBox.x + itemBBox.width > rollWidthInches || itemBBox.y < 0;

      renderItemToCanvas(ctx, item, pixelsPerInch, {
        showCutLines: layoutSettings.showCutLines,
        cutLineColor: layoutSettings.cutLineColor,
        isSelected: selectedItemIds.includes(item.id),
        hasCollision: collisionsMap.has(item.id),
        hoveredHandle: selectedItemIds.length === 1 && selectedItemIds.includes(item.id) ? hoveredHandle : null,
        screenZoomMode: true,
      });

      // Render Soft Amber Parked Tag for Pasteboard items
      if (isOutside) {
        const itemXPx = item.x * pixelsPerInch;
        const itemYPx = item.y * pixelsPerInch;

        ctx.save();
        ctx.strokeStyle = '#E8C468';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(itemXPx - 2, itemYPx - 2, item.width * pixelsPerInch + 4, item.height * pixelsPerInch + 4);

        ctx.fillStyle = '#E8C468';
        ctx.font = '700 9px "JetBrains Mono", monospace';
        ctx.fillText('PARKED ON PASTEBOARD (NON-PRINTING)', itemXPx, Math.max(10, itemYPx - 4));
        ctx.restore();
      }
    });

    // Render Unified Group Selection Box
    if (selectedItemIds.length > 1) {
      const selected = canvasItems.filter((i) => selectedItemIds.includes(i.id));
      const gBox = getGroupBoundingBox(selected);
      if (gBox) {
        const gx = gBox.x * pixelsPerInch;
        const gy = gBox.y * pixelsPerInch;
        const gw = gBox.width * pixelsPerInch;
        const gh = gBox.height * pixelsPerInch;
        const midX = gx + gw / 2;
        const midY = gy + gh / 2;

        ctx.save();
        ctx.strokeStyle = '#06b6d4';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([6, 3]);
        ctx.strokeRect(gx - 4, gy - 4, gw + 8, gh + 8);

        const handleSize = Math.max(8, Math.min(11, pixelsPerInch * 0.15));
        const halfH = handleSize / 2;

        const handles: { id: string; x: number; y: number }[] = [
          { id: 'nw', x: gx - 4, y: gy - 4 },
          { id: 'ne', x: gx + gw + 4, y: gy - 4 },
          { id: 'sw', x: gx - 4, y: gy + gh + 4 },
          { id: 'se', x: gx + gw + 4, y: gy + gh + 4 },
          { id: 'n', x: midX, y: gy - 4 },
          { id: 's', x: midX, y: gy + gh + 4 },
          { id: 'w', x: gx - 4, y: midY },
          { id: 'e', x: gx + gw + 4, y: midY },
        ];

        handles.forEach((h) => {
          const isHov = hoveredHandle === h.id;
          ctx.fillStyle = isHov ? '#ec4899' : '#ffffff';
          ctx.strokeStyle = isHov ? '#ffffff' : '#06b6d4';
          ctx.lineWidth = 1.5;
          ctx.fillRect(h.x - halfH, h.y - halfH, handleSize, handleSize);
          ctx.strokeRect(h.x - halfH, h.y - halfH, handleSize, handleSize);
        });

        // If edge path hovered, show Illustrator-style "path" tooltip badge
        if (hoveredHandle && ['w', 'e', 'n', 's'].includes(hoveredHandle)) {
          let bX = midX;
          let bY = midY;
          if (hoveredHandle === 'w') { bX = gx - 4; bY = midY; }
          else if (hoveredHandle === 'e') { bX = gx + gw + 4; bY = midY; }
          else if (hoveredHandle === 'n') { bX = midX; bY = gy - 4; }
          else if (hoveredHandle === 's') { bX = midX; bY = gy + gh + 4; }

          ctx.save();
          ctx.font = 'bold 9px sans-serif';
          ctx.fillStyle = 'rgba(236, 72, 153, 0.95)';
          ctx.beginPath();
          ctx.roundRect(bX + 6, bY - 6.5, 32, 13, 2);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.fillText('path', bX + 10, bY + 3);
          ctx.restore();
        }

        ctx.fillStyle = '#06b6d4';
        ctx.font = '700 11px monospace';
        ctx.fillText(`UNIFIED GROUP SELECTION (${selectedItemIds.length} ITEMS)`, gx - 4, gy - 10);
        ctx.restore();
      }
    }

    // Render Drag Selection Marquee Box
    if (selectionBox) {
      const minX = Math.min(selectionBox.startX, selectionBox.currentX) * pixelsPerInch;
      const minY = Math.min(selectionBox.startY, selectionBox.currentY) * pixelsPerInch;
      const boxW = Math.abs(selectionBox.currentX - selectionBox.startX) * pixelsPerInch;
      const boxH = Math.abs(selectionBox.currentY - selectionBox.startY) * pixelsPerInch;

      ctx.save();
      ctx.fillStyle = 'rgba(6, 182, 212, 0.15)';
      ctx.fillRect(minX, minY, boxW, boxH);
      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(minX, minY, boxW, boxH);
      ctx.restore();
    }

    ctx.restore();
  }, [
    canvasItems,
    canvasWidthPx,
    canvasHeightPx,
    collisionsMap,
    hoveredHandle,
    layoutSettings,
    pixelsPerInch,
    rollWidthInches,
    selectedItemIds,
    selectionBox,
    totalRollHeightInches,
    zoom,
  ]);
  drawViewportRef.current = drawCanvasViewport;

  useEffect(() => {
    drawCanvasViewport();
  }, [drawCanvasViewport, fontTick]);

  // Redraw visible slice when scroll container resizes (panel toggle, fullscreen, window resize)
  useEffect(() => {
    const wrapper = scrollWrapperRef.current;
    if (!wrapper || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      syncMobileScrollMetrics();
      drawViewportRef.current();
    });
    ro.observe(wrapper);
    return () => ro.disconnect();
  }, [syncMobileScrollMetrics]);

  // Helper to check if click/touch hit an 8-direction handle or edge boundary path
  const getHitResizeHandle = (
    clickX: number,
    clickY: number,
    isTouch: boolean = false
  ): { handle: ResizeHandleType; item?: CanvasItem; gBox?: any } | null => {
    const handleHitRadius = isTouch
      ? Math.max(0.65, 26 / pixelsPerInch)
      : Math.max(0.40, 12 / pixelsPerInch);
    const edgeTolerance = isTouch
      ? Math.max(0.36, 16 / pixelsPerInch)
      : Math.max(0.24, 9 / pixelsPerInch);

    if (selectedItemIds.length === 1) {
      const it = canvasItems.find((i) => i.id === selectedItemIds[0]);
      if (!it || it.locked) return null;

      const midX = it.x + it.width / 2;
      const midY = it.y + it.height / 2;

      // 1. Check Corner Handles First
      const corners: { handle: ResizeHandleType; x: number; y: number }[] = [
        { handle: 'nw', x: it.x, y: it.y },
        { handle: 'ne', x: it.x + it.width, y: it.y },
        { handle: 'sw', x: it.x, y: it.y + it.height },
        { handle: 'se', x: it.x + it.width, y: it.y + it.height },
      ];

      for (const c of corners) {
        if (Math.hypot(clickX - c.x, clickY - c.y) <= handleHitRadius) {
          return { handle: c.handle, item: it };
        }
      }

      // 2. Check Midpoint Edge Handles
      const midpoints: { handle: ResizeHandleType; x: number; y: number }[] = [
        { handle: 'n', x: midX, y: it.y },
        { handle: 's', x: midX, y: it.y + it.height },
        { handle: 'w', x: it.x, y: midY },
        { handle: 'e', x: it.x + it.width, y: midY },
      ];

      for (const m of midpoints) {
        if (Math.hypot(clickX - m.x, clickY - m.y) <= handleHitRadius) {
          return { handle: m.handle, item: it };
        }
      }

      // 3. Check Edge Boundary Paths (Adobe Illustrator path edge hover)
      // Left edge path
      if (
        Math.abs(clickX - it.x) <= edgeTolerance &&
        clickY >= it.y - 0.1 &&
        clickY <= it.y + it.height + 0.1
      ) {
        return { handle: 'w', item: it };
      }
      // Right edge path
      if (
        Math.abs(clickX - (it.x + it.width)) <= edgeTolerance &&
        clickY >= it.y - 0.1 &&
        clickY <= it.y + it.height + 0.1
      ) {
        return { handle: 'e', item: it };
      }
      // Top edge path
      if (
        Math.abs(clickY - it.y) <= edgeTolerance &&
        clickX >= it.x - 0.1 &&
        clickX <= it.x + it.width + 0.1
      ) {
        return { handle: 'n', item: it };
      }
      // Bottom edge path
      if (
        Math.abs(clickY - (it.y + it.height)) <= edgeTolerance &&
        clickX >= it.x - 0.1 &&
        clickX <= it.x + it.width + 0.1
      ) {
        return { handle: 's', item: it };
      }
    } else if (selectedItemIds.length > 1) {
      const selectedList = canvasItems.filter((i) => selectedItemIds.includes(i.id));
      const gBox = getGroupBoundingBox(selectedList);
      if (!gBox) return null;

      const midX = gBox.x + gBox.width / 2;
      const midY = gBox.y + gBox.height / 2;

      // Corners
      const corners: { handle: ResizeHandleType; x: number; y: number }[] = [
        { handle: 'nw', x: gBox.x, y: gBox.y },
        { handle: 'ne', x: gBox.x + gBox.width, y: gBox.y },
        { handle: 'sw', x: gBox.x, y: gBox.y + gBox.height },
        { handle: 'se', x: gBox.x + gBox.width, y: gBox.y + gBox.height },
      ];

      for (const c of corners) {
        if (Math.hypot(clickX - c.x, clickY - c.y) <= handleHitRadius) {
          return { handle: c.handle, gBox };
        }
      }

      // Midpoints
      const midpoints: { handle: ResizeHandleType; x: number; y: number }[] = [
        { handle: 'n', x: midX, y: gBox.y },
        { handle: 's', x: midX, y: gBox.y + gBox.height },
        { handle: 'w', x: gBox.x, y: midY },
        { handle: 'e', x: gBox.x + gBox.width, y: midY },
      ];

      for (const m of midpoints) {
        if (Math.hypot(clickX - m.x, clickY - m.y) <= handleHitRadius) {
          return { handle: m.handle, gBox };
        }
      }

      // Edge Paths
      if (
        Math.abs(clickX - gBox.x) <= edgeTolerance &&
        clickY >= gBox.y - 0.1 &&
        clickY <= gBox.y + gBox.height + 0.1
      ) {
        return { handle: 'w', gBox };
      }
      if (
        Math.abs(clickX - (gBox.x + gBox.width)) <= edgeTolerance &&
        clickY >= gBox.y - 0.1 &&
        clickY <= gBox.y + gBox.height + 0.1
      ) {
        return { handle: 'e', gBox };
      }
      if (
        Math.abs(clickY - gBox.y) <= edgeTolerance &&
        clickX >= gBox.x - 0.1 &&
        clickX <= gBox.x + gBox.width + 0.1
      ) {
        return { handle: 'n', gBox };
      }
      if (
        Math.abs(clickY - (gBox.y + gBox.height)) <= edgeTolerance &&
        clickX >= gBox.x - 0.1 &&
        clickX <= gBox.x + gBox.width + 0.1
      ) {
        return { handle: 's', gBox };
      }
    }

    return null;
  };

  // Unified Pointer Down Handler (Preserves exact mouse behavior while adding Canva-style finger touch + drag-box selection)
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const isTouch = e.pointerType === 'touch' || e.pointerType === 'pen';
    activeInteractionPointerTypeRef.current = e.pointerType;

    if (isTouch) {
      activeTouchPointersRef.current.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });

      // Two-finger pinch zoom + pan gesture on mobile (always zooms/pans cleanly without editing objects)
      if (activeTouchPointersRef.current.size >= 2) {
        gestureWasMultiTouchRef.current = true;
        const pts = Array.from(activeTouchPointersRef.current.values());
        const dist = Math.hypot(pts[1].clientX - pts[0].clientX, pts[1].clientY - pts[0].clientY);
        pinchStateRef.current = {
          startDist: Math.max(12, dist),
          startZoom: zoomRef.current,
          lastMidX: (pts[0].clientX + pts[1].clientX) / 2,
          lastMidY: (pts[0].clientY + pts[1].clientY) / 2,
        };
        // Cancel any 1-finger interaction started by first finger
        setIsDragging(false);
        setIsResizing(false);
        setActiveResizeHandle(null);
        setInitialResizeState(null);
        setSelectionBox(null);
        marqueeBaseSelectionRef.current = [];
        setDragStartPos(null);
        dragStartSnapshotRef.current = null;
        touchTapCandidateRef.current = null;
        return;
      }

      if (gestureWasMultiTouchRef.current || touchMode === 'pan') {
        return;
      }
    } else {
      // Space + Drag (or Middle Mouse Button) hand panning like Illustrator
      if ((isSpacePressedRef.current && e.button === 0) || e.button === 1) {
        e.preventDefault();
        const wrapper = scrollWrapperRef.current;
        if (wrapper) {
          if (typeof canvas.setPointerCapture === 'function') {
            try { canvas.setPointerCapture(e.pointerId); } catch {}
          }
          spacePanSessionRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            startScrollLeft: wrapper.scrollLeft,
            startScrollTop: wrapper.scrollTop,
          };
          setIsSpacePanning(true);
        }
        return;
      }

      // Only handle primary mouse button
      if (e.button !== 0) return;
    }

    const rect = (containerRef.current || canvas).getBoundingClientRect();
    const clickX = (e.clientX - rect.left) / pixelsPerInch - PASTEBOARD_MARGIN_X;
    const clickY = (e.clientY - rect.top) / pixelsPerInch - PASTEBOARD_MARGIN_Y;

    // 1. Check if user hit a resize handle or edge path of an active selection
    const hitHandle = getHitResizeHandle(clickX, clickY, isTouch);
    if (hitHandle) {
      if (typeof canvas.setPointerCapture === 'function') {
        try { canvas.setPointerCapture(e.pointerId); } catch {}
      }
      dragStartSnapshotRef.current = canvasItemsRef.current;
      setIsResizing(true);
      setActiveResizeHandle(hitHandle.handle);
      if (hitHandle.item) {
        setInitialResizeState({
          singleItem: {
            id: hitHandle.item.id,
            x: hitHandle.item.x,
            y: hitHandle.item.y,
            width: hitHandle.item.width,
            height: hitHandle.item.height,
            letterCapHeightInches: hitHandle.item.letterCapHeightInches,
          },
        });
      } else if (hitHandle.gBox) {
        const selectedList = canvasItems.filter((i) => selectedItemIds.includes(i.id));
        setInitialResizeState({
          groupBBox: hitHandle.gBox,
          groupItems: selectedList.map((i) => ({
            id: i.id,
            x: i.x,
            y: i.y,
            width: i.width,
            height: i.height,
            letterCapHeightInches: i.letterCapHeightInches,
          })),
        });
      }
      return;
    }

    // 2. Find top-most clicked/tapped item (reverse z-order), with slight finger tolerance for small objects/dots on touch
    let clickedItem = [...canvasItems].reverse().find((it) => {
      const bbox = getItemBoundingBox(it);
      return (
        clickX >= bbox.x &&
        clickX <= bbox.x + bbox.width &&
        clickY >= bbox.y &&
        clickY <= bbox.y + bbox.height
      );
    });

    if (!clickedItem && isTouch) {
      const touchPad = Math.max(0.16, 10 / pixelsPerInch);
      clickedItem = [...canvasItems].reverse().find((it) => {
        const bbox = getItemBoundingBox(it);
        return (
          clickX >= bbox.x - touchPad &&
          clickX <= bbox.x + bbox.width + touchPad &&
          clickY >= bbox.y - touchPad &&
          clickY <= bbox.y + bbox.height + touchPad
        );
      });
    }

    // Or check if clicked inside existing multi-selection group bounding box
    const selectedList = canvasItems.filter((i) => selectedItemIds.includes(i.id));
    const groupBBox = selectedItemIds.length > 1 ? getGroupBoundingBox(selectedList) : null;
    const clickedInGroup =
      groupBBox &&
      clickX >= groupBBox.x &&
      clickX <= groupBBox.x + groupBBox.width &&
      clickY >= groupBBox.y &&
      clickY <= groupBBox.y + groupBBox.height;

    if (clickedItem || clickedInGroup) {
      const targetItem = clickedItem || selectedList[0];
      if (targetItem?.locked) return;

      if (typeof canvas.setPointerCapture === 'function') {
        try { canvas.setPointerCapture(e.pointerId); } catch {}
      }

      const additiveMode = e.shiftKey || (isTouch && mobileMultiSelect);
      const wasAlreadySelected = clickedItem ? selectedItemIds.includes(clickedItem.id) : false;

      let newSelectedIds = [...selectedItemIds];
      if (additiveMode) {
        if (clickedItem) {
          if (isTouch) {
            if (!newSelectedIds.includes(clickedItem.id)) {
              newSelectedIds.push(clickedItem.id);
            }
          } else {
            if (newSelectedIds.includes(clickedItem.id)) {
              newSelectedIds = newSelectedIds.filter((id) => id !== clickedItem.id);
            } else {
              newSelectedIds.push(clickedItem.id);
            }
          }
        }
      } else {
        if (clickedItem && !newSelectedIds.includes(clickedItem.id)) {
          newSelectedIds = [clickedItem.id];
        }
      }

      touchTapCandidateRef.current =
        isTouch && clickedItem
          ? {
              pointerId: e.pointerId,
              itemId: clickedItem.id,
              wasAlreadySelected,
              startX: e.clientX,
              startY: e.clientY,
              moved: false,
            }
          : null;

      dragStartSnapshotRef.current = canvasItemsRef.current;
      setSelectedItemIds(newSelectedIds);
      setIsDragging(true);
      setDragStartPos({ x: clickX, y: clickY });

      const initialMap = new Map<string, { x: number; y: number }>();
      canvasItems.forEach((it) => {
        if (newSelectedIds.includes(it.id)) {
          initialMap.set(it.id, { x: it.x, y: it.y });
        }
      });
      setInitialItemPositions(initialMap);
    } else {
      if (typeof canvas.setPointerCapture === 'function') {
        try { canvas.setPointerCapture(e.pointerId); } catch {}
      }
      const keepExisting = e.shiftKey || (isTouch && mobileMultiSelect);
      marqueeBaseSelectionRef.current = keepExisting ? [...selectedItemIds] : [];
      if (!keepExisting) {
        setSelectedItemIds([]);
      }
      setSelectionBox({
        startX: clickX,
        startY: clickY,
        currentX: clickX,
        currentY: clickY,
      });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (spacePanSessionRef.current && spacePanSessionRef.current.pointerId === e.pointerId) {
      const wrapper = scrollWrapperRef.current;
      if (wrapper) {
        const dx = e.clientX - spacePanSessionRef.current.startX;
        const dy = e.clientY - spacePanSessionRef.current.startY;
        wrapper.scrollLeft = Math.max(0, spacePanSessionRef.current.startScrollLeft - dx);
        wrapper.scrollTop = Math.max(0, spacePanSessionRef.current.startScrollTop - dy);
        syncMobileScrollMetrics();
      }
      canvas.style.cursor = 'grabbing';
      return;
    }

    const isTouch = e.pointerType === 'touch' || e.pointerType === 'pen';

    if (isTouch) {
      if (activeTouchPointersRef.current.has(e.pointerId)) {
        activeTouchPointersRef.current.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
      }

      // Two-finger Canva-style pinch zoom + pan
      if (activeTouchPointersRef.current.size >= 2 && pinchStateRef.current) {
        const pts = Array.from(activeTouchPointersRef.current.values());
        const curDist = Math.hypot(pts[1].clientX - pts[0].clientX, pts[1].clientY - pts[0].clientY);
        const curMidX = (pts[0].clientX + pts[1].clientX) / 2;
        const curMidY = (pts[0].clientY + pts[1].clientY) / 2;

        const scaleFactor = Math.max(0.2, Math.min(8.0, curDist / pinchStateRef.current.startDist));
        const prevZoom = zoomRef.current;
        const nextZoom = Math.max(
          MIN_ZOOM,
          Math.min(MAX_ZOOM, parseFloat((pinchStateRef.current.startZoom * scaleFactor).toFixed(4)))
        );

        const panDx = curMidX - pinchStateRef.current.lastMidX;
        const panDy = curMidY - pinchStateRef.current.lastMidY;

        const wrapper = scrollWrapperRef.current;
        if (wrapper) {
          if (Math.abs(nextZoom - prevZoom) >= 0.001) {
            if (!pendingCursorZoomRef.current) {
              const cRect = (containerRef.current || canvas).getBoundingClientRect();
              pendingCursorZoomRef.current = {
                canvasX: (pinchStateRef.current.lastMidX - cRect.left) / prevZoom,
                canvasY: (pinchStateRef.current.lastMidY - cRect.top) / prevZoom,
                clientX: curMidX,
                clientY: curMidY,
              };
            } else {
              pendingCursorZoomRef.current.clientX = curMidX;
              pendingCursorZoomRef.current.clientY = curMidY;
            }
            zoomRef.current = nextZoom;
            setZoom(nextZoom);
          } else {
            wrapper.scrollLeft = Math.max(0, wrapper.scrollLeft - panDx);
            wrapper.scrollTop = Math.max(0, wrapper.scrollTop - panDy);
            syncMobileScrollMetrics();
          }
        }

        pinchStateRef.current.lastMidX = curMidX;
        pinchStateRef.current.lastMidY = curMidY;
        return;
      }

      if (gestureWasMultiTouchRef.current || touchMode === 'pan') {
        return;
      }

      if (touchTapCandidateRef.current && touchTapCandidateRef.current.pointerId === e.pointerId) {
        const dist = Math.hypot(
          e.clientX - touchTapCandidateRef.current.startX,
          e.clientY - touchTapCandidateRef.current.startY
        );
        if (dist > 6) {
          touchTapCandidateRef.current.moved = true;
        }
      }
    }

    const rect = (containerRef.current || canvas).getBoundingClientRect();
    const mouseX = (e.clientX - rect.left) / pixelsPerInch - PASTEBOARD_MARGIN_X;
    const mouseY = (e.clientY - rect.top) / pixelsPerInch - PASTEBOARD_MARGIN_Y;

    // Update cursor icon and hover status on desktop mouse
    if (!isTouch && !isDragging && !isResizing && !selectionBox) {
      if (isSpacePressedRef.current) {
        canvas.style.cursor = 'grab';
        return;
      }
      const hitHandle = getHitResizeHandle(mouseX, mouseY, false);
      setHoveredHandle(hitHandle ? hitHandle.handle : null);

      if (hitHandle) {
        if (hitHandle.handle === 'w' || hitHandle.handle === 'e') {
          canvas.style.cursor = 'ew-resize';
        } else if (hitHandle.handle === 'n' || hitHandle.handle === 's') {
          canvas.style.cursor = 'ns-resize';
        } else if (hitHandle.handle === 'nw' || hitHandle.handle === 'se') {
          canvas.style.cursor = 'nwse-resize';
        } else if (hitHandle.handle === 'ne' || hitHandle.handle === 'sw') {
          canvas.style.cursor = 'nesw-resize';
        }
      } else {
        const isOverSelected = canvasItems.some((it) => {
          if (!selectedItemIds.includes(it.id)) return false;
          const bbox = getItemBoundingBox(it);
          return (
            mouseX >= bbox.x &&
            mouseX <= bbox.x + bbox.width &&
            mouseY >= bbox.y &&
            mouseY <= bbox.y + bbox.height
          );
        });
        canvas.style.cursor = isOverSelected ? 'move' : 'crosshair';
      }
    }

    // Handle 8-direction fluid scaling
    if (isResizing && activeResizeHandle && initialResizeState) {
      if (initialResizeState.singleItem) {
        const init = initialResizeState.singleItem;
        let newX = init.x;
        let newY = init.y;
        let newW = init.width;
        let newH = init.height;

        switch (activeResizeHandle) {
          case 'e':
            newW = Math.max(0.3, mouseX - init.x);
            break;
          case 'w':
            newW = Math.max(0.3, init.x + init.width - mouseX);
            newX = mouseX;
            break;
          case 's':
            newH = Math.max(0.3, mouseY - init.y);
            break;
          case 'n':
            newH = Math.max(0.3, init.y + init.height - mouseY);
            newY = mouseY;
            break;
          case 'se':
            newW = Math.max(0.3, mouseX - init.x);
            newH = Math.max(0.3, mouseY - init.y);
            break;
          case 'sw':
            newW = Math.max(0.3, init.x + init.width - mouseX);
            newX = mouseX;
            newH = Math.max(0.3, mouseY - init.y);
            break;
          case 'ne':
            newW = Math.max(0.3, mouseX - init.x);
            newH = Math.max(0.3, init.y + init.height - mouseY);
            newY = mouseY;
            break;
          case 'nw':
            newW = Math.max(0.3, init.x + init.width - mouseX);
            newX = mouseX;
            newH = Math.max(0.3, init.y + init.height - mouseY);
            newY = mouseY;
            break;
        }

        setCanvasItems((prev) =>
          prev.map((it) =>
            it.id === init.id
              ? {
                  ...it,
                  x: parseFloat(newX.toFixed(2)),
                  y: parseFloat(newY.toFixed(2)),
                  width: parseFloat(newW.toFixed(2)),
                  height: parseFloat(newH.toFixed(2)),
                  letterCapHeightInches: init.letterCapHeightInches
                    ? parseFloat((init.letterCapHeightInches * (newH / Math.max(0.1, init.height))).toFixed(2))
                    : it.letterCapHeightInches,
                }
              : it
          )
        );
      } else if (initialResizeState.groupItems && initialResizeState.groupBBox) {
        const gBox = initialResizeState.groupBBox;
        let newGW = gBox.width;
        let newGH = gBox.height;
        let originX = gBox.x;
        let originY = gBox.y;

        switch (activeResizeHandle) {
          case 'e':
            newGW = Math.max(1, mouseX - gBox.x);
            break;
          case 'w':
            newGW = Math.max(1, gBox.x + gBox.width - mouseX);
            originX = mouseX;
            break;
          case 's':
            newGH = Math.max(1, mouseY - gBox.y);
            break;
          case 'n':
            newGH = Math.max(1, gBox.y + gBox.height - mouseY);
            originY = mouseY;
            break;
          case 'se':
            newGW = Math.max(1, mouseX - gBox.x);
            newGH = Math.max(1, mouseY - gBox.y);
            break;
          case 'sw':
            newGW = Math.max(1, gBox.x + gBox.width - mouseX);
            originX = mouseX;
            newGH = Math.max(1, mouseY - gBox.y);
            break;
          case 'ne':
            newGW = Math.max(1, mouseX - gBox.x);
            newGH = Math.max(1, gBox.y + gBox.height - mouseY);
            originY = mouseY;
            break;
          case 'nw':
            newGW = Math.max(1, gBox.x + gBox.width - mouseX);
            originX = mouseX;
            newGH = Math.max(1, gBox.y + gBox.height - mouseY);
            originY = mouseY;
            break;
        }

        const scaleX = newGW / gBox.width;
        const scaleY = newGH / gBox.height;

        setCanvasItems((prev) =>
          prev.map((it) => {
            const orig = initialResizeState.groupItems?.find((g) => g.id === it.id);
            if (!orig) return it;
            const relX = orig.x - gBox.x;
            const relY = orig.y - gBox.y;
            return {
              ...it,
              x: parseFloat((originX + relX * scaleX).toFixed(2)),
              y: parseFloat((originY + relY * scaleY).toFixed(2)),
              width: parseFloat((orig.width * scaleX).toFixed(2)),
              height: parseFloat((orig.height * scaleY).toFixed(2)),
              letterCapHeightInches: orig.letterCapHeightInches
                ? parseFloat((orig.letterCapHeightInches * scaleY).toFixed(2))
                : it.letterCapHeightInches,
            };
          })
        );
      }
      return;
    }

    if (selectionBox) {
      const updatedBox = { ...selectionBox, currentX: mouseX, currentY: mouseY };
      setSelectionBox(updatedBox);

      const minX = Math.min(updatedBox.startX, updatedBox.currentX);
      const maxX = Math.max(updatedBox.startX, updatedBox.currentX);
      const minY = Math.min(updatedBox.startY, updatedBox.currentY);
      const maxY = Math.max(updatedBox.startY, updatedBox.currentY);

      const boxHighlighted = canvasItems
        .filter((it) => {
          const bbox = getItemBoundingBox(it);
          return (
            bbox.x < maxX &&
            bbox.x + bbox.width > minX &&
            bbox.y < maxY &&
            bbox.y + bbox.height > minY
          );
        })
        .map((it) => it.id);

      if (marqueeBaseSelectionRef.current.length > 0) {
        const merged = Array.from(new Set([...marqueeBaseSelectionRef.current, ...boxHighlighted]));
        setSelectedItemIds(merged);
      } else {
        setSelectedItemIds(boxHighlighted);
      }
    } else if (isDragging && dragStartPos) {
      // Avoid tiny micro-drift on quick finger tap before user intentionally moves finger
      if (isTouch && touchTapCandidateRef.current && !touchTapCandidateRef.current.moved) {
        return;
      }

      let dx = mouseX - dragStartPos.x;
      let dy = mouseY - dragStartPos.y;

      // Shift-Key Straight Axis Movement:
      // When holding down Shift while dragging, lock movement to strictly horizontal or strictly vertical axis
      if (e.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) {
          dy = 0; // Lock vertical drift, move only along X axis
        } else {
          dx = 0; // Lock horizontal drift, move only along Y axis
        }
      }

      setCanvasItems((prev) =>
        prev.map((it) => {
          if (initialItemPositions.has(it.id)) {
            const initialPos = initialItemPositions.get(it.id)!;
            const newX = initialPos.x + dx; // Seamless pasteboard movement
            const newY = initialPos.y + dy;
            return {
              ...it,
              x: parseFloat(newX.toFixed(2)),
              y: parseFloat(newY.toFixed(2)),
            };
          }
          return it;
        })
      );
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (spacePanSessionRef.current && spacePanSessionRef.current.pointerId === e.pointerId) {
      spacePanSessionRef.current = null;
      setIsSpacePanning(false);
      if (canvas && typeof canvas.releasePointerCapture === 'function') {
        try {
          if (canvas.hasPointerCapture?.(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
          }
        } catch {}
      }
      return;
    }

    const isTouch = e.pointerType === 'touch' || e.pointerType === 'pen';
    if (isTouch) {
      activeTouchPointersRef.current.delete(e.pointerId);
      if (activeTouchPointersRef.current.size < 2) {
        pinchStateRef.current = null;
      }
      if (activeTouchPointersRef.current.size === 0) {
        gestureWasMultiTouchRef.current = false;
      }

      // If in mobile Multi-Select tap mode and user tapped an already-selected item without dragging, toggle it off
      if (
        mobileMultiSelect &&
        touchTapCandidateRef.current &&
        touchTapCandidateRef.current.pointerId === e.pointerId &&
        !touchTapCandidateRef.current.moved &&
        touchTapCandidateRef.current.wasAlreadySelected
      ) {
        const toggleId = touchTapCandidateRef.current.itemId;
        setSelectedItemIds((prev) => prev.filter((id) => id !== toggleId));
      }
      touchTapCandidateRef.current = null;
    }

    if (canvas && typeof canvas.releasePointerCapture === 'function') {
      try {
        if (canvas.hasPointerCapture?.(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {}
    }

    if (isDragging || isResizing) {
      if (dragStartSnapshotRef.current) {
        const startJson = JSON.stringify(dragStartSnapshotRef.current);
        const endJson = JSON.stringify(canvasItemsRef.current);
        if (startJson !== endJson) {
          recordHistoryState(canvasItemsRef.current);
        }
      }
    }
    setIsDragging(false);
    setIsResizing(false);
    setActiveResizeHandle(null);
    setInitialResizeState(null);
    setSelectionBox(null);
    marqueeBaseSelectionRef.current = [];
    setDragStartPos(null);
    dragStartSnapshotRef.current = null;
  };

  // Dedicated Mobile Side Vertical Scroll Bar Handlers (isolated from canvas objects)
  const updateVScrollFromPointer = (clientY: number, useOffset: boolean) => {
    const track = vTrackInnerRef.current;
    const wrapper = scrollWrapperRef.current;
    if (!track || !wrapper) return;
    const rect = track.getBoundingClientRect();
    const maxScroll = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight);
    if (maxScroll <= 0 || rect.height <= 0) return;

    const thumbPct = Math.min(1, wrapper.clientHeight / Math.max(1, wrapper.scrollHeight));
    const thumbH = Math.max(40, thumbPct * rect.height);
    const travelH = Math.max(1, rect.height - thumbH);

    const targetThumbTop = useOffset
      ? clientY - rect.top - vScrollDragOffsetRef.current
      : clientY - rect.top - thumbH / 2;
    const ratio = Math.max(0, Math.min(1, targetThumbTop / travelH));
    wrapper.scrollTop = ratio * maxScroll;
    syncMobileScrollMetrics();
  };

  const handleVScrollPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const track = vTrackInnerRef.current;
    const wrapper = scrollWrapperRef.current;
    if (!track || !wrapper) return;
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    }

    const rect = track.getBoundingClientRect();
    const maxScroll = Math.max(1, wrapper.scrollHeight - wrapper.clientHeight);
    const thumbPct = Math.min(1, wrapper.clientHeight / Math.max(1, wrapper.scrollHeight));
    const thumbH = Math.max(40, thumbPct * rect.height);
    const travelH = Math.max(1, rect.height - thumbH);
    const curThumbTop = (wrapper.scrollTop / maxScroll) * travelH;
    const pointerLocalY = e.clientY - rect.top;

    const hitThumb = pointerLocalY >= curThumbTop && pointerLocalY <= curThumbTop + thumbH;
    vScrollDragOffsetRef.current = hitThumb ? pointerLocalY - curThumbTop : thumbH / 2;
    setIsDraggingVScroll(true);
    updateVScrollFromPointer(e.clientY, hitThumb);
  };

  const handleVScrollPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingVScroll) return;
    updateVScrollFromPointer(e.clientY, true);
  };

  const handleVScrollPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    setIsDraggingVScroll(false);
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}
  };

  // Dedicated Mobile Bottom Horizontal Scroll Bar Handlers (for navigating when pinch-zoomed in)
  const updateHScrollFromPointer = (clientX: number, useOffset: boolean) => {
    const track = hTrackInnerRef.current;
    const wrapper = scrollWrapperRef.current;
    if (!track || !wrapper) return;
    const rect = track.getBoundingClientRect();
    const maxScroll = Math.max(0, wrapper.scrollWidth - wrapper.clientWidth);
    if (maxScroll <= 0 || rect.width <= 0) return;

    const thumbPct = Math.min(1, wrapper.clientWidth / Math.max(1, wrapper.scrollWidth));
    const thumbW = Math.max(44, thumbPct * rect.width);
    const travelW = Math.max(1, rect.width - thumbW);

    const targetThumbLeft = useOffset
      ? clientX - rect.left - hScrollDragOffsetRef.current
      : clientX - rect.left - thumbW / 2;
    const ratio = Math.max(0, Math.min(1, targetThumbLeft / travelW));
    wrapper.scrollLeft = ratio * maxScroll;
    syncMobileScrollMetrics();
  };

  const handleHScrollPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const track = hTrackInnerRef.current;
    const wrapper = scrollWrapperRef.current;
    if (!track || !wrapper) return;
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    }

    const rect = track.getBoundingClientRect();
    const maxScroll = Math.max(1, wrapper.scrollWidth - wrapper.clientWidth);
    const thumbPct = Math.min(1, wrapper.clientWidth / Math.max(1, wrapper.scrollWidth));
    const thumbW = Math.max(44, thumbPct * rect.width);
    const travelW = Math.max(1, rect.width - thumbW);
    const curThumbLeft = (wrapper.scrollLeft / maxScroll) * travelW;
    const pointerLocalX = e.clientX - rect.left;

    const hitThumb = pointerLocalX >= curThumbLeft && pointerLocalX <= curThumbLeft + thumbW;
    hScrollDragOffsetRef.current = hitThumb ? pointerLocalX - curThumbLeft : thumbW / 2;
    setIsDraggingHScroll(true);
    updateHScrollFromPointer(e.clientX, hitThumb);
  };

  const handleHScrollPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingHScroll) return;
    updateHScrollFromPointer(e.clientX, true);
  };

  const handleHScrollPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    setIsDraggingHScroll(false);
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}
  };

  // Split Multi-Digit Numbers into Independent Movable Single Digits
  const handleSplitSelectedDigits = (targetItem?: CanvasItem) => {
    const targetIds = targetItem ? [targetItem.id] : selectedItemIds;
    if (targetIds.length === 0) return;

    let didSplitAny = false;
    const newItemsList: CanvasItem[] = [];
    const newSelectedIds: string[] = [];
    const createdLogs: DigitSplitLogEntry[] = [];

    canvasItems.forEach((it) => {
      if (targetIds.includes(it.id) && it.itemType === 'number' && it.number.replace(/\D/g, '').length > 1) {
        didSplitAny = true;
        const digits = it.number.replace(/\D/g, '').split('');
        const itemH = it.height;
        let runningX = it.x;
        const splitLocs: any[] = [];

        digits.forEach((digit, idx) => {
          const tightDim = calculateTightTextDimensions(digit, 'number', it.preset, itemH);
          const digitId = `${it.id}-d${idx}-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
          const digitItem: CanvasItem = {
            id: digitId,
            orderId: it.orderId,
            itemType: 'number',
            customerName: it.customerName ? `${it.customerName} (Digit ${digit})` : `Digit ${digit}`,
            number: digit,
            designCode: it.designCode,
            preset: it.preset,
            x: parseFloat(runningX.toFixed(2)),
            y: it.y,
            width: tightDim.widthInches,
            height: itemH,
            rotation: it.rotation || 0,
            zIndex: it.zIndex + idx,
            locked: false,
            garmentSize: it.garmentSize,
            customColorOverride: it.customColorOverride,
            customStrokeOverride: it.customStrokeOverride,
          };
          newItemsList.push(digitItem);
          newSelectedIds.push(digitItem.id);
          splitLocs.push({
            digit,
            itemId: digitId,
            x: digitItem.x,
            y: digitItem.y,
            width: digitItem.width,
            height: digitItem.height,
            shelfRowIndex: 1,
          });
          runningX += tightDim.widthInches + 0.05; // clean gap between digits
        });

        createdLogs.push({
          id: `log-man-${it.id}-${Date.now()}`,
          orderId: it.orderId,
          customerName: it.customerName,
          originalNumber: it.number,
          reason: 'manual_unbundle',
          digits: splitLocs,
          spaceSavedInches: parseFloat((it.width * 0.35).toFixed(2)),
          timestamp: new Date().toLocaleTimeString(),
        });
      } else {
        newItemsList.push(it);
      }
    });

    if (didSplitAny) {
      applyCanvasItemsWithHistory(newItemsList);
      setSelectedItemIds(newSelectedIds);
      setModificationLogs((prev) => [...createdLogs, ...prev]);
    }
  };

  // Merge Multiple Selected Single Digits back into a Single Combined Number Item
  const handleMergeSelectedDigits = () => {
    const selected = canvasItems.filter((i) => selectedItemIds.includes(i.id) && i.itemType === 'number');
    if (selected.length < 2) return;

    // Sort selected digits from left to right
    selected.sort((a, b) => a.x - b.x);

    const mergedDigitsStr = selected.map((s) => s.number).join('');
    const firstItem = selected[0];
    const avgH = selected.reduce((acc, s) => acc + s.height, 0) / selected.length;
    const tightCombined = calculateTightTextDimensions(mergedDigitsStr, 'number', firstItem.preset, avgH);

    const mergedItem: CanvasItem = {
      id: `${firstItem.orderId}-merged-${Date.now()}`,
      orderId: firstItem.orderId,
      itemType: 'number',
      customerName: firstItem.customerName.replace(/ \(Digit .*\)/, '') || `Number ${mergedDigitsStr}`,
      number: mergedDigitsStr,
      designCode: firstItem.designCode,
      preset: firstItem.preset,
      x: firstItem.x,
      y: firstItem.y,
      width: tightCombined.widthInches,
      height: parseFloat(avgH.toFixed(2)),
      rotation: firstItem.rotation || 0,
      zIndex: Math.max(...selected.map((s) => s.zIndex)),
      locked: false,
      garmentSize: firstItem.garmentSize,
    };

    const remainingItems = canvasItems.filter((i) => !selectedItemIds.includes(i.id));
    applyCanvasItemsWithHistory([...remainingItems, mergedItem]);
    setSelectedItemIds([mergedItem.id]);

    // Update modification logs
    const selIds = new Set(selectedItemIds);
    setModificationLogs((prev) =>
      prev.filter((l) => !l.digits.some((d) => selIds.has(d.itemId)))
    );
  };

  // Merge from a specific Modification Log Entry (supports both numbers & names)
  const handleMergeFromLog = (logEntry: DigitSplitLogEntry) => {
    const digitIds = logEntry.digits.map((d) => d.itemId);
    const selected = canvasItems.filter((i) => digitIds.includes(i.id));
    if (selected.length < 1) return;

    if (logEntry.entryType === 'name') {
      selected.sort((a, b) => {
        const dx = Math.abs(b.x - a.x);
        const dy = Math.abs(b.y - a.y);
        return dx >= dy ? a.x - b.x : a.y - b.y;
      });
      const firstItem = selected[0];
      const mergedNameStr = logEntry.originalNumber;
      const origOrder = orders.find((o) => o.id === logEntry.orderId);
      const restorePreset = origOrder?.matchedPreset || firstItem.preset;
      const capH =
        firstItem.letterCapHeightInches ||
        selected.reduce((acc, s) => acc + (s.letterCapHeightInches || s.height), 0) / selected.length;
      const tightCombined = calculateTightTextDimensions(mergedNameStr, 'name', restorePreset, capH);

      const mergedItem: CanvasItem = {
        id: `${logEntry.orderId}-name-merged-${Date.now()}`,
        orderId: logEntry.orderId,
        itemType: 'name',
        customerName: mergedNameStr,
        number: firstItem.number,
        designCode: firstItem.designCode,
        preset: restorePreset,
        x: firstItem.x,
        y: firstItem.y,
        width: tightCombined.widthInches,
        height: tightCombined.heightInches,
        letterCapHeightInches: capH,
        rotation: firstItem.rotation || 0,
        zIndex: Math.max(...selected.map((s) => s.zIndex)),
        locked: false,
        garmentSize: firstItem.garmentSize,
      };

      const remainingItems = canvasItems.filter((i) => !digitIds.includes(i.id));
      applyCanvasItemsWithHistory([...remainingItems, mergedItem]);
      setSelectedItemIds([mergedItem.id]);
      setModificationLogs((prev) => prev.filter((l) => l.id !== logEntry.id));
      return;
    }

    selected.sort((a, b) => a.x - b.x);
    const mergedDigitsStr = logEntry.originalNumber;
    const firstItem = selected[0];
    const avgH = selected.reduce((acc, s) => acc + s.height, 0) / selected.length;
    const tightCombined = calculateTightTextDimensions(mergedDigitsStr, 'number', firstItem.preset, avgH);

    const mergedItem: CanvasItem = {
      id: `${logEntry.orderId}-merged-${Date.now()}`,
      orderId: logEntry.orderId,
      itemType: 'number',
      customerName: logEntry.customerName || `Number ${mergedDigitsStr}`,
      number: mergedDigitsStr,
      designCode: firstItem.designCode,
      preset: firstItem.preset,
      x: firstItem.x,
      y: firstItem.y,
      width: tightCombined.widthInches,
      height: parseFloat(avgH.toFixed(2)),
      rotation: firstItem.rotation || 0,
      zIndex: Math.max(...selected.map((s) => s.zIndex)),
      locked: false,
      garmentSize: firstItem.garmentSize,
    };

    const remainingItems = canvasItems.filter((i) => !digitIds.includes(i.id));
    applyCanvasItemsWithHistory([...remainingItems, mergedItem]);
    setSelectedItemIds([mergedItem.id]);
    setModificationLogs((prev) => prev.filter((l) => l.id !== logEntry.id));
  };

  // Ungroup Selected Name (straight or curved) into Independent Movable & Editable Letters
  const handleUngroupSelectedName = (targetItem?: CanvasItem) => {
    const targetIds = targetItem ? [targetItem.id] : selectedItemIds;
    if (targetIds.length === 0) return;

    let didUngroupAny = false;
    const newItemsList: CanvasItem[] = [];
    const newSelectedIds: string[] = [];
    const createdLogs: DigitSplitLogEntry[] = [];

    canvasItems.forEach((it) => {
      const tokens = it.itemType === 'name' ? tokenizeNameCharacters(it.customerName || '') : [];
      const nonSpaceCount = tokens.filter((t) => t !== ' ').length;

      if (targetIds.includes(it.id) && it.itemType === 'name' && nonSpaceCount > 1) {
        didUngroupAny = true;
        const isCurved = isPresetCurved(it.preset);
        const capH =
          it.letterCapHeightInches ||
          (isCurved ? Math.min(it.height * 0.72, it.preset?.defaultNameHeightInches || 2.2) : it.height);

        const straightLetterPreset = {
          ...it.preset,
          curvedTextArch: false,
          enableArcPath: false,
          textEffect: it.preset?.textEffect === 'arc' ? 'none' : it.preset?.textEffect,
        };

        const cx0 = it.x + it.width / 2;
        const cy0 = it.y + it.height / 2;
        const itemRad = ((it.rotation || 0) * Math.PI) / 180;
        const cosItem = Math.cos(itemRad);
        const sinItem = Math.sin(itemRad);

        const splitLocs: DigitSplitLogEntry['digits'] = [];

        if (isCurved) {
          const scaleDpi = 300;
          const hPx = capH * scaleDpi;
          const letterAssets = it.preset?.letterAssets || {};
          const hasLetterAssets = tokens.some((c) => c !== ' ' && Boolean(letterAssets[c]));
          const userSpacing = typeof it.preset?.letterSpacing === 'number' ? it.preset.letterSpacing : 3;
          const letterGapPx = Math.max(2, userSpacing * (scaleDpi / 30));
          const arcDeg =
            typeof it.preset?.arcCurvature === 'number'
              ? it.preset.arcCurvature
              : typeof it.preset?.arcAmount === 'number'
              ? it.preset.arcAmount
              : 24;

          const charWidthsPx: number[] = [];
          const glyphExtentsPx: CurvedGlyphExtent[] = [];
          let calcTokens = tokens;

          const rawStrokePx =
            !hasLetterAssets && typeof it.preset?.strokeWidth === 'number' && it.preset.strokeWidth > 0
              ? it.preset.strokeWidth * (scaleDpi / 30)
              : 0;

          if (hasLetterAssets) {
            tokens.forEach((c) => {
              if (c === ' ') {
                charWidthsPx.push(hPx * 0.22);
              } else {
                const url = letterAssets[c];
                const effectiveCharH = c === '.' && url ? hPx * DOT_HEIGHT_RATIO : hPx;
                const img = url ? getLoadedImage(url) : null;
                let w = hPx * getDefaultLetterRatio(c);
                if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
                  const crop = url ? getAssetInkCropBox(url, img) : null;
                  w = effectiveCharH * (crop ? crop.aspectRatio : img.naturalWidth / img.naturalHeight);
                } else {
                  const cached = url ? getCachedAssetAspectRatio(url) : null;
                  if (cached) w = effectiveCharH * cached;
                }
                charWidthsPx.push(w);
              }
            });
          } else {
            calcTokens = it.customerName.toUpperCase().split('');
            const fontName = it.preset?.fontFamily || 'Oswald';
            const fallbackFonts = '"Oswald", "Bebas Neue", "Anton", sans-serif';
            const capCal = measureCalibratedFontInkMetrics({
              text: 'H',
              fontWeight: '700',
              fontFamily: fontName,
              fallbackFonts,
              targetHeightPx: hPx,
              letterGapPx: 0,
              strokeWidthPx: rawStrokePx,
              heightCalibrationText: 'H',
            });
            calcTokens.forEach((ch) => {
              if (ch === ' ') {
                const spW = hPx * 0.28;
                charWidthsPx.push(spW);
                glyphExtentsPx.push({ leftPx: spW / 2, rightPx: spW / 2, topPx: hPx * 0.5, bottomPx: hPx * 0.5 });
                return;
              }
              const gInk = scanTextInkAtFontSize({
                text: ch,
                fontWeight: '700',
                fontFamily: fontName,
                fallbackFonts,
                fontSizePx: capCal.calibratedFontSizePx,
                letterGapPx: 0,
                strokeWidthPx: rawStrokePx,
              });
              charWidthsPx.push(gInk.widthPx);
              glyphExtentsPx.push({
                leftPx: gInk.widthPx / 2,
                rightPx: gInk.widthPx / 2,
                topPx: gInk.heightPx / 2,
                bottomPx: gInk.heightPx / 2,
                inkCenterOffsetX: gInk.centerOffsetX,
                inkCenterOffsetY: gInk.centerOffsetY,
              });
            });
          }

          const layout = computeCurvedTextLayout({
            tokens: calcTokens,
            charWidthsPx,
            glyphExtentsPx: glyphExtentsPx.length > 0 ? glyphExtentsPx : undefined,
            letterGapPx,
            glyphHeightPx: hPx,
            arcDegrees: arcDeg,
            strokeWidthPx: rawStrokePx,
            padPx: 0.02 * scaleDpi,
          });

          const boxWIn = layout.boxWidthPx / scaleDpi;
          const boxHIn = layout.boxHeightPx / scaleDpi;
          const fitScaleX = it.width / boxWIn;
          const fitScaleY = it.height / boxHIn;
          const letterH = parseFloat((capH * fitScaleY).toFixed(2));

          layout.glyphs.forEach((g, idx) => {
            if (g.token === ' ') return;
            const isDotPng = g.token === '.' && Boolean(letterAssets['.']);
            const itemGlyphH = isDotPng
              ? parseFloat(Math.max(0.2, letterH * DOT_HEIGHT_RATIO).toFixed(2))
              : letterH;
            const baselineShiftY = isDotPng ? (letterH - itemGlyphH) / 2 : 0;
            const localCx = (g.cx / scaleDpi) * fitScaleX - it.width / 2;
            const localCy = (g.cy / scaleDpi) * fitScaleY - it.height / 2 + baselineShiftY;

            const wx = cx0 + localCx * cosItem - localCy * sinItem;
            const wy = cy0 + localCx * sinItem + localCy * cosItem;

            const tightLetter = calculateTightTextDimensions(g.token, 'name', straightLetterPreset, letterH);
            const letterW = parseFloat(Math.max(tightLetter.widthInches, (g.charWidthPx / scaleDpi) * fitScaleX).toFixed(2));
            const letterAngleDeg = Math.round((((it.rotation || 0) + (g.angleRad * 180) / Math.PI) % 360 + 360) % 360);

            const letterId = `${it.id}-l${idx}-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
            const letterItem: CanvasItem = {
              id: letterId,
              orderId: it.orderId,
              itemType: 'name',
              customerName: g.token,
              number: it.number,
              designCode: it.designCode,
              preset: straightLetterPreset,
              x: parseFloat((wx - letterW / 2).toFixed(2)),
              y: parseFloat((wy - itemGlyphH / 2).toFixed(2)),
              width: letterW,
              height: itemGlyphH,
              letterCapHeightInches: itemGlyphH,
              rotation: letterAngleDeg,
              zIndex: it.zIndex + idx,
              locked: false,
              garmentSize: it.garmentSize,
              isSplitNamePart: true,
              parentName: it.parentName || it.customerName,
              partIndex: idx,
              customColorOverride: it.customColorOverride,
              customStrokeOverride: it.customStrokeOverride,
            };
            newItemsList.push(letterItem);
            newSelectedIds.push(letterId);
            splitLocs.push({
              digit: g.token,
              itemId: letterId,
              x: letterItem.x,
              y: letterItem.y,
              width: letterItem.width,
              height: letterItem.height,
              shelfRowIndex: 1,
            });
          });
        } else {
          // Straight Name Ungroup
          const letterAssets = it.preset?.letterAssets || {};
          const userSpacing = typeof it.preset?.letterSpacing === 'number' ? it.preset.letterSpacing : 3;
          const gapIn = Math.max(0.03, userSpacing / 30);
          const tokenDims = tokens.map((tok) =>
            tok === ' '
              ? { widthInches: capH * 0.24, heightInches: capH }
              : calculateTightTextDimensions(tok, 'name', straightLetterPreset, capH)
          );
          const rawTotalW = tokenDims.reduce(
            (acc, d, i) => acc + d.widthInches + (i < tokenDims.length - 1 ? gapIn : 0),
            0
          );
          const scaleFactor = rawTotalW > 0 ? it.width / rawTotalW : 1.0;

          let localX = 0;
          tokens.forEach((tok, idx) => {
            const slotW = tokenDims[idx].widthInches * scaleFactor;
            if (tok !== ' ') {
              const isDotPng = tok === '.' && Boolean(letterAssets['.']);
              const fullH = parseFloat(it.height.toFixed(2));
              const letterH = isDotPng
                ? parseFloat(Math.max(0.2, it.height * DOT_HEIGHT_RATIO).toFixed(2))
                : fullH;
              const localCx = localX + slotW / 2 - it.width / 2;
              const localCy = isDotPng ? (fullH - letterH) / 2 : 0;
              const wx = cx0 + localCx * cosItem - localCy * sinItem;
              const wy = cy0 + localCx * sinItem + localCy * cosItem;

              const letterW = parseFloat(Math.max(0.2, slotW).toFixed(2));
              const letterId = `${it.id}-l${idx}-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;

              const letterItem: CanvasItem = {
                id: letterId,
                orderId: it.orderId,
                itemType: 'name',
                customerName: tok,
                number: it.number,
                designCode: it.designCode,
                preset: straightLetterPreset,
                x: parseFloat((wx - letterW / 2).toFixed(2)),
                y: parseFloat((wy - letterH / 2).toFixed(2)),
                width: letterW,
                height: letterH,
                letterCapHeightInches: letterH,
                rotation: it.rotation || 0,
                zIndex: it.zIndex + idx,
                locked: false,
                garmentSize: it.garmentSize,
                isSplitNamePart: true,
                parentName: it.parentName || it.customerName,
                partIndex: idx,
                customColorOverride: it.customColorOverride,
                customStrokeOverride: it.customStrokeOverride,
              };
              newItemsList.push(letterItem);
              newSelectedIds.push(letterId);
              splitLocs.push({
                digit: tok,
                itemId: letterId,
                x: letterItem.x,
                y: letterItem.y,
                width: letterItem.width,
                height: letterItem.height,
                shelfRowIndex: 1,
              });
            }
            localX += slotW + (idx < tokens.length - 1 ? gapIn * scaleFactor : 0);
          });
        }

        createdLogs.push({
          id: `log-name-ungrp-${it.id}-${Date.now()}`,
          orderId: it.orderId,
          customerName: it.parentName || it.customerName,
          originalNumber: it.customerName,
          reason: 'manual_name_ungroup',
          entryType: 'name',
          digits: splitLocs,
          spaceSavedInches: 0,
          timestamp: new Date().toLocaleTimeString(),
        });
      } else {
        newItemsList.push(it);
      }
    });

    if (didUngroupAny) {
      applyCanvasItemsWithHistory(newItemsList);
      setSelectedItemIds(newSelectedIds);
      setModificationLogs((prev) => [...createdLogs, ...prev]);
    }
  };

  // Merge Multiple Selected Name Letters/Parts back into One Grouped Name Item
  const handleMergeSelectedNames = () => {
    const selected = canvasItems.filter((i) => selectedItemIds.includes(i.id) && i.itemType === 'name');
    if (selected.length < 2) return;

    const minX = Math.min(...selected.map((s) => s.x));
    const maxX = Math.max(...selected.map((s) => s.x + s.width));
    const minY = Math.min(...selected.map((s) => s.y));
    const maxY = Math.max(...selected.map((s) => s.y + s.height));

    const horizontalSpan = maxX - minX;
    const verticalSpan = maxY - minY;
    selected.sort((a, b) => (horizontalSpan >= verticalSpan ? a.x - b.x : a.y - b.y));

    const firstItem = selected[0];
    const avgCapH =
      selected.reduce((acc, s) => acc + (s.letterCapHeightInches || s.height), 0) / selected.length;

    let mergedStr = '';
    for (let i = 0; i < selected.length; i++) {
      const cur = selected[i];
      if (i > 0) {
        const prev = selected[i - 1];
        const gap = horizontalSpan >= verticalSpan ? cur.x - (prev.x + prev.width) : cur.y - (prev.y + prev.height);
        if (gap > avgCapH * 0.35) {
          mergedStr += ' ';
        }
      }
      mergedStr += cur.customerName.trim();
    }

    const origOrder = orders.find((o) => o.id === firstItem.orderId);
    const restorePreset = origOrder?.matchedPreset || firstItem.preset;
    const tightCombined = calculateTightTextDimensions(mergedStr, 'name', restorePreset, avgCapH);

    const mergedItem: CanvasItem = {
      id: `${firstItem.orderId || 'ord'}-name-merged-${Date.now()}`,
      orderId: firstItem.orderId,
      itemType: 'name',
      customerName: mergedStr,
      number: firstItem.number,
      designCode: firstItem.designCode,
      preset: restorePreset,
      x: firstItem.x,
      y: firstItem.y,
      width: tightCombined.widthInches,
      height: tightCombined.heightInches,
      letterCapHeightInches: parseFloat(avgCapH.toFixed(2)),
      rotation: horizontalSpan >= verticalSpan ? 0 : 90,
      zIndex: Math.max(...selected.map((s) => s.zIndex)),
      locked: false,
      garmentSize: firstItem.garmentSize,
    };

    const remainingItems = canvasItems.filter((i) => !selectedItemIds.includes(i.id));
    applyCanvasItemsWithHistory([...remainingItems, mergedItem]);
    setSelectedItemIds([mergedItem.id]);

    const selIds = new Set(selectedItemIds);
    setModificationLogs((prev) => prev.filter((l) => !l.digits.some((d) => selIds.has(d.itemId))));
  };

  // Locate and Highlight on Canvas from Modification Tracker
  const handleLocateOnCanvas = (itemIds: string[]) => {
    setSelectedItemIds(itemIds);
    const items = canvasItems.filter((i) => itemIds.includes(i.id));
    if (items.length > 0 && containerRef.current) {
      const minY = Math.min(...items.map((i) => i.y));
      const targetScroll = (minY + PASTEBOARD_MARGIN_Y) * (pixelsPerInch * zoom) - 100;
      window.scrollTo({ top: Math.max(0, targetScroll), behavior: 'smooth' });
    }
  };

  // Re-Pack Layout Handler
  const handleRePack = () => {
    if (orders.length === 0) return;
    const result = generateAutoNestingLayout(orders, layoutSettings);
    applyCanvasItemsWithHistory(result.items);
    setMetrics(result.metrics);
    setModificationLogs(result.modificationLogs || []);
  };

  // Dynamic Roll Width Handler (23" standard vs 39" wide)
  const handleRollWidthChange = (newWidth: number) => {
    const updatedSettings = { ...layoutSettings, rollWidthInches: newWidth };
    setLayoutSettings(updatedSettings);
    if (orders.length > 0) {
      const result = generateAutoNestingLayout(orders, updatedSettings);
      applyCanvasItemsWithHistory(result.items);
      setMetrics(result.metrics);
      setModificationLogs(result.modificationLogs || []);
    }
  };

  // Single or Group Rigid-Body Rotation Handlers
  const handleRotateSelectedBy = (angleDelta: number) => {
    if (selectedItemIds.length === 0) return;
    rotationSliderSessionRef.current = null;
    const selectedSet = new Set(selectedItemIds);
    const currentSelected = canvasItemsRef.current.filter((it) => selectedSet.has(it.id));
    if (currentSelected.length === 0) return;

    const gBox = getGroupBoundingBox(currentSelected);
    if (!gBox) return;

    const baseAngle = inferSelectionRotation(currentSelected, groupRotationAngle);
    setGroupRotationAngle(normalizeAngleDeg(baseAngle + angleDelta));

    applyCanvasItemsWithHistory((prev) =>
      computeGroupRotatedItems(prev, selectedSet, angleDelta, gBox.cx, gBox.cy)
    );
  };

  const handleSetSelectedRotation = (exactAngle: number) => {
    if (selectedItemIds.length === 0) return;
    rotationSliderSessionRef.current = null;
    const normalizedTarget = normalizeAngleDeg(exactAngle);
    const selectedSet = new Set(selectedItemIds);
    const currentSelected = canvasItemsRef.current.filter((it) => selectedSet.has(it.id));
    if (currentSelected.length === 0) return;

    const baseAngle = inferSelectionRotation(currentSelected, groupRotationAngle);
    const deltaDeg = normalizedTarget - baseAngle;
    setGroupRotationAngle(normalizedTarget);
    if (Math.abs(deltaDeg) < 0.01) return;

    const gBox = getGroupBoundingBox(currentSelected);
    if (!gBox) return;

    applyCanvasItemsWithHistory((prev) =>
      computeGroupRotatedItems(prev, selectedSet, deltaDeg, gBox.cx, gBox.cy)
    );
  };

  const handleRotationSliderStart = () => {
    if (rotationSliderSessionRef.current || selectedItemIds.length === 0) return;
    const selectedSet = new Set(selectedItemIds);
    const currentSelected = canvasItemsRef.current.filter((it) => selectedSet.has(it.id));
    if (currentSelected.length === 0) return;
    const gBox = getGroupBoundingBox(currentSelected);
    if (!gBox) return;

    const initialItems = new Map<string, RotationItemSnapshot>();
    currentSelected.forEach((it) => {
      initialItems.set(it.id, {
        x: it.x,
        y: it.y,
        width: it.width,
        height: it.height,
        rotation: it.rotation || 0,
      });
    });

    rotationSliderSessionRef.current = {
      baseAngle: inferSelectionRotation(currentSelected, groupRotationAngle),
      groupCx: gBox.cx,
      groupCy: gBox.cy,
      initialItems,
      startSnapshot: canvasItemsRef.current,
    };
  };

  const handleRotationSliderChange = (rawTargetAngle: number) => {
    if (selectedItemIds.length === 0) return;
    const clampedTarget = Math.max(0, Math.min(360, Math.round(rawTargetAngle) || 0));
    const session = rotationSliderSessionRef.current;

    if (!session) {
      handleSetSelectedRotation(clampedTarget);
      return;
    }

    const deltaDeg = clampedTarget - session.baseAngle;
    const selectedSet = new Set(selectedItemIds);
    const next = computeGroupRotatedItems(
      session.startSnapshot,
      selectedSet,
      deltaDeg,
      session.groupCx,
      session.groupCy,
      session.initialItems
    );
    canvasItemsRef.current = next;
    setCanvasItems(next);
    setGroupRotationAngle(clampedTarget);
  };

  const handleRotationSliderCommit = () => {
    const session = rotationSliderSessionRef.current;
    if (!session) return;
    rotationSliderSessionRef.current = null;
    setGroupRotationAngle((prev) => normalizeAngleDeg(prev));
    if (JSON.stringify(session.startSnapshot) !== JSON.stringify(canvasItemsRef.current)) {
      recordHistoryState(canvasItemsRef.current);
    }
  };

  const handleDeleteSelected = () => {
    if (selectedItemIds.length === 0) return;
    applyCanvasItemsWithHistory((prev) => prev.filter((it) => !selectedItemIds.includes(it.id)));
    setSelectedItemIds([]);
  };

  const handleDuplicateSelected = () => {
    if (selectedItemIds.length === 0) return;
    const duplicates: CanvasItem[] = [];

    canvasItems.forEach((target) => {
      if (selectedItemIds.includes(target.id)) {
        duplicates.push({
          ...target,
          id: `${target.id}-copy-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
          y: parseFloat((target.y + target.height + 0.35).toFixed(2)),
        });
      }
    });

    applyCanvasItemsWithHistory((prev) => [...prev, ...duplicates]);
    setSelectedItemIds(duplicates.map((d) => d.id));
  };

  const handleGenerateChestNumberForSelected = (targetItem?: CanvasItem) => {
    const item = targetItem || singleSelectedItem;
    if (!item || item.itemType !== 'number') return;
    const chestH = item.preset?.smallChestNumberHeightInches || 3.0;
    const tight = calculateTightTextDimensions(item.number, 'number', item.preset, chestH);

    const chestItem: CanvasItem = {
      id: `${item.orderId || 'ord'}-chest-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      orderId: item.orderId,
      itemType: 'number',
      customerName: item.customerName ? `${item.customerName} (Front #${item.number})` : `Front #${item.number}`,
      number: item.number,
      designCode: item.designCode,
      preset: item.preset,
      x: Math.min(rollWidthInches - tight.widthInches - 0.25, parseFloat((item.x + item.width + 0.35).toFixed(2))),
      y: item.y,
      width: tight.widthInches,
      height: tight.heightInches,
      rotation: 0,
      zIndex: Math.max(...canvasItems.map((c) => c.zIndex || 0), 0) + 1,
      locked: false,
      garmentSize: item.garmentSize,
      isChestNumber: true,
      parentNumber: item.number,
    };

    applyCanvasItemsWithHistory((prev) => [...prev, chestItem]);
    setSelectedItemIds([chestItem.id]);
  };

  // Adobe Illustrator-style Alignment Tools (visible rotated bounds, grouped units move intact, Selection or Sheet)
  const handleAlignSelected = (type: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') => {
    const liveItems = canvasItemsRef.current;
    const selectedSet = new Set(selectedItemIds);
    const currentSelected = liveItems.filter((i) => selectedSet.has(i.id));
    if (currentSelected.length === 0) return;

    const effectiveTarget: 'selection' | 'sheet' =
      currentSelected.length === 1 ? 'sheet' : alignTargetMode;

    // Group split parts (ungrouped letters / split digits) so grouped names & numbers move as one unit
    const unitMap = new Map<string, CanvasItem[]>();
    currentSelected.forEach((it) => {
      let key = `item:${it.id}`;
      if (it.isSplitNamePart) {
        key = `split-name:${it.orderId}:${it.parentName || ''}`;
      } else if (it.isSplitDigit) {
        key = `split-num:${it.orderId}:${it.isChestNumber ? 'chest' : 'back'}`;
      }
      const existing = unitMap.get(key);
      if (existing) {
        existing.push(it);
      } else {
        unitMap.set(key, [it]);
      }
    });

    let units = Array.from(unitMap.values());
    if (effectiveTarget === 'selection' && units.length < 2) {
      if (currentSelected.length >= 2) {
        // User selected only split parts of a single word/number to align those parts to each other
        units = currentSelected.map((it) => [it]);
      } else {
        return;
      }
    }

    const sheetHeight = metrics.totalRollLengthInches || 24.0;
    const selBox = getGroupBoundingBox(currentSelected);
    if (!selBox) return;

    const targetLeft = effectiveTarget === 'sheet' ? 0 : selBox.x;
    const targetCx = effectiveTarget === 'sheet' ? rollWidthInches / 2 : selBox.cx;
    const targetRight = effectiveTarget === 'sheet' ? rollWidthInches : selBox.x + selBox.width;
    const targetTop = effectiveTarget === 'sheet' ? 0 : selBox.y;
    const targetCy = effectiveTarget === 'sheet' ? sheetHeight / 2 : selBox.cy;
    const targetBottom = effectiveTarget === 'sheet' ? sheetHeight : selBox.y + selBox.height;

    const deltaMap = new Map<string, { dx: number; dy: number }>();
    let anyMoved = false;

    units.forEach((unitItems) => {
      const uBox = getGroupBoundingBox(unitItems);
      if (!uBox) return;

      let dx = 0;
      let dy = 0;
      if (type === 'left') {
        dx = targetLeft - uBox.x;
      } else if (type === 'center') {
        dx = targetCx - uBox.cx;
      } else if (type === 'right') {
        dx = targetRight - (uBox.x + uBox.width);
      } else if (type === 'top') {
        dy = targetTop - uBox.y;
      } else if (type === 'middle') {
        dy = targetCy - uBox.cy;
      } else if (type === 'bottom') {
        dy = targetBottom - (uBox.y + uBox.height);
      }

      if (Math.abs(dx) >= 0.005 || Math.abs(dy) >= 0.005) {
        anyMoved = true;
      }
      unitItems.forEach((it) => {
        deltaMap.set(it.id, { dx, dy });
      });
    });

    if (!anyMoved) return;

    applyCanvasItemsWithHistory((prev) =>
      prev.map((it) => {
        const delta = deltaMap.get(it.id);
        if (!delta) return it;
        return {
          ...it,
          x: parseFloat((it.x + delta.dx).toFixed(2)),
          y: parseFloat((it.y + delta.dy).toFixed(2)),
        };
      })
    );
  };

  const renderAlignPalette = () => {
    const canAlignSelection = selectedItemIds.length >= 2;
    const effectiveMode: 'selection' | 'sheet' = canAlignSelection ? alignTargetMode : 'sheet';

    const alignButtons: {
      id: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
      label: string;
      icon: React.ReactNode;
    }[] = [
      {
        id: 'left',
        label: 'Align Left',
        icon: (
          <svg viewBox="0 0 18 18" className="w-[18px] h-[18px]" fill="none" aria-hidden="true">
            <line x1="2.5" y1="2" x2="2.5" y2="16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <rect x="4.5" y="3.8" width="6.5" height="4.2" rx="0.6" fill="currentColor" />
            <rect x="4.5" y="10" width="11" height="4.2" rx="0.6" fill="currentColor" />
          </svg>
        ),
      },
      {
        id: 'center',
        label: 'Align Horizontal Center',
        icon: (
          <svg viewBox="0 0 18 18" className="w-[18px] h-[18px]" fill="none" aria-hidden="true">
            <line x1="9" y1="1.5" x2="9" y2="16.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <rect x="5.5" y="3.8" width="7" height="4.2" rx="0.6" fill="currentColor" />
            <rect x="3" y="10" width="12" height="4.2" rx="0.6" fill="currentColor" />
          </svg>
        ),
      },
      {
        id: 'right',
        label: 'Align Right',
        icon: (
          <svg viewBox="0 0 18 18" className="w-[18px] h-[18px]" fill="none" aria-hidden="true">
            <line x1="15.5" y1="2" x2="15.5" y2="16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <rect x="7" y="3.8" width="6.5" height="4.2" rx="0.6" fill="currentColor" />
            <rect x="2.5" y="10" width="11" height="4.2" rx="0.6" fill="currentColor" />
          </svg>
        ),
      },
      {
        id: 'top',
        label: 'Align Top',
        icon: (
          <svg viewBox="0 0 18 18" className="w-[18px] h-[18px]" fill="none" aria-hidden="true">
            <line x1="2" y1="2.5" x2="16" y2="2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <rect x="3.8" y="4.5" width="4.2" height="11" rx="0.6" fill="currentColor" />
            <rect x="10" y="4.5" width="4.2" height="6.5" rx="0.6" fill="currentColor" />
          </svg>
        ),
      },
      {
        id: 'middle',
        label: 'Align Vertical Center',
        icon: (
          <svg viewBox="0 0 18 18" className="w-[18px] h-[18px]" fill="none" aria-hidden="true">
            <line x1="1.5" y1="9" x2="16.5" y2="9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <rect x="3.8" y="3" width="4.2" height="12" rx="0.6" fill="currentColor" />
            <rect x="10" y="5.5" width="4.2" height="7" rx="0.6" fill="currentColor" />
          </svg>
        ),
      },
      {
        id: 'bottom',
        label: 'Align Bottom',
        icon: (
          <svg viewBox="0 0 18 18" className="w-[18px] h-[18px]" fill="none" aria-hidden="true">
            <line x1="2" y1="15.5" x2="16" y2="15.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <rect x="3.8" y="2.5" width="4.2" height="11" rx="0.6" fill="currentColor" />
            <rect x="10" y="7" width="4.2" height="6.5" rx="0.6" fill="currentColor" />
          </svg>
        ),
      },
    ];

    return (
      <div className="bento-well p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] uppercase font-bold truncate font-mono">
            {hoveredAlignLabel ? (
              <span className="text-[#FF8C66]">{hoveredAlignLabel}</span>
            ) : (
              <span className="text-[#9E9E9E]">Align Objects:</span>
            )}
          </span>

          {/* Illustrator-style Align To Mode Selector */}
          <div className="flex items-center bg-[#171717] p-0.5 rounded-xl border border-white/[0.06] shrink-0 font-mono">
            <button
              type="button"
              disabled={!canAlignSelection}
              onClick={() => setAlignTargetMode('selection')}
              title={
                canAlignSelection
                  ? 'Align selected objects to each other'
                  : 'Select 2 or more objects to align to selection'
              }
              className={`px-2 py-0.5 rounded-lg text-[9px] font-bold uppercase transition-colors ${
                !canAlignSelection
                  ? 'text-[#555555] cursor-not-allowed'
                  : effectiveMode === 'selection'
                  ? 'bg-[#F25623] text-white shadow-sm'
                  : 'text-[#9E9E9E] hover:text-[#DEDEDE] cursor-pointer'
              }`}
            >
              Selection
            </button>
            <button
              type="button"
              onClick={() => setAlignTargetMode('sheet')}
              title={`Align object(s) to the ${rollWidthInches}" Print Sheet bounds`}
              className={`px-2 py-0.5 rounded-lg text-[9px] font-bold uppercase transition-colors cursor-pointer ${
                effectiveMode === 'sheet'
                  ? 'bg-[#F25623] text-white shadow-sm'
                  : 'text-[#9E9E9E] hover:text-[#DEDEDE]'
              }`}
            >
              Sheet
            </button>
          </div>
        </div>

        <div
          className="grid grid-cols-6 gap-1.5"
          onMouseLeave={() => setHoveredAlignLabel(null)}
        >
          {alignButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => handleAlignSelected(btn.id)}
              onMouseEnter={() => setHoveredAlignLabel(btn.label)}
              onFocus={() => setHoveredAlignLabel(btn.label)}
              onBlur={() => setHoveredAlignLabel(null)}
              className="p-2 bg-[#252525] hover:bg-[#3A3A3A] border border-white/[0.06] hover:border-[#F25623]/40 rounded-xl flex items-center justify-center text-[#DEDEDE] hover:text-white active:scale-95 transition-all cursor-pointer"
              title={`${btn.label} (${effectiveMode === 'sheet' ? 'Align to Sheet' : 'Align to Selection'})`}
              aria-label={btn.label}
            >
              {btn.icon}
            </button>
          ))}
        </div>
      </div>
    );
  };

  // Distribution Tools
  const handleDistribute = (direction: 'horizontal' | 'vertical') => {
    if (selectedItemIds.length < 3) return;
    const selected = [...canvasItems.filter((i) => selectedItemIds.includes(i.id))];

    if (direction === 'horizontal') {
      selected.sort((a, b) => a.x - b.x);
      const first = selected[0];
      const last = selected[selected.length - 1];
      const step = (last.x - first.x) / (selected.length - 1);

      const posMap = new Map<string, number>();
      selected.forEach((item, idx) => {
        posMap.set(item.id, parseFloat((first.x + idx * step).toFixed(2)));
      });

      applyCanvasItemsWithHistory((prev) =>
        prev.map((i) => (posMap.has(i.id) ? { ...i, x: posMap.get(i.id)! } : i))
      );
    } else {
      selected.sort((a, b) => a.y - b.y);
      const first = selected[0];
      const last = selected[selected.length - 1];
      const step = (last.y - first.y) / (selected.length - 1);

      const posMap = new Map<string, number>();
      selected.forEach((item, idx) => {
        posMap.set(item.id, parseFloat((first.y + idx * step).toFixed(2)));
      });

      applyCanvasItemsWithHistory((prev) =>
        prev.map((i) => (posMap.has(i.id) ? { ...i, y: posMap.get(i.id)! } : i))
      );
    }
  };

  // Group Nudge & Scale Tools
  const handleGroupNudge = (dx: number, dy: number) => {
    if (selectedItemIds.length === 0) return;
    applyCanvasItemsWithHistory((prev) =>
      prev.map((it) => {
        if (selectedItemIds.includes(it.id)) {
          return {
            ...it,
            x: Math.max(0, parseFloat((it.x + dx).toFixed(2))),
            y: Math.max(0, parseFloat((it.y + dy).toFixed(2))),
          };
        }
        return it;
      })
    );
  };

  const handleGroupScaleWidth = (scaleFactorX: number) => {
    if (selectedItemIds.length === 0) return;
    const selected = canvasItems.filter((it) => selectedItemIds.includes(it.id));
    const gBox = getGroupBoundingBox(selected);
    if (!gBox) return;

    applyCanvasItemsWithHistory((prev) =>
      prev.map((it) => {
        if (selectedItemIds.includes(it.id)) {
          const relX = it.x - gBox.x;
          const newX = gBox.x + relX * scaleFactorX;
          const newW = it.width * scaleFactorX;

          return {
            ...it,
            x: Math.max(0, parseFloat(newX.toFixed(2))),
            width: Math.max(0.5, parseFloat(newW.toFixed(2))),
          };
        }
        return it;
      })
    );
  };

  const handleGroupScaleHeight = (scaleFactorY: number) => {
    if (selectedItemIds.length === 0) return;
    const selected = canvasItems.filter((it) => selectedItemIds.includes(it.id));
    const gBox = getGroupBoundingBox(selected);
    if (!gBox) return;

    applyCanvasItemsWithHistory((prev) =>
      prev.map((it) => {
        if (selectedItemIds.includes(it.id)) {
          const relY = it.y - gBox.y;
          const newY = gBox.y + relY * scaleFactorY;
          const newH = it.height * scaleFactorY;

          return {
            ...it,
            y: Math.max(0, parseFloat(newY.toFixed(2))),
            height: Math.max(0.5, parseFloat(newH.toFixed(2))),
          };
        }
        return it;
      })
    );
  };

  const handleGroupScale = (scaleFactor: number) => {
    if (selectedItemIds.length === 0) return;
    const selected = canvasItems.filter((it) => selectedItemIds.includes(it.id));
    const gBox = getGroupBoundingBox(selected);
    if (!gBox) return;

    applyCanvasItemsWithHistory((prev) =>
      prev.map((it) => {
        if (selectedItemIds.includes(it.id)) {
          const relX = it.x - gBox.cx;
          const relY = it.y - gBox.cy;

          const newX = gBox.cx + relX * scaleFactor;
          const newY = gBox.cy + relY * scaleFactor;
          const newW = it.width * scaleFactor;
          const newH = it.height * scaleFactor;

          return {
            ...it,
            x: Math.max(0, parseFloat(newX.toFixed(2))),
            y: Math.max(0, parseFloat(newY.toFixed(2))),
            width: Math.max(0.5, parseFloat(newW.toFixed(2))),
            height: Math.max(0.5, parseFloat(newH.toFixed(2))),
          };
        }
        return it;
      })
    );
  };

  const handleBatchSetWidth = (newW: number) => {
    if (selectedItemIds.length === 0 || isNaN(newW) || newW <= 0) return;
    applyCanvasItemsWithHistory((prev) =>
      prev.map((it) =>
        selectedItemIds.includes(it.id) ? { ...it, width: parseFloat(newW.toFixed(2)) } : it
      )
    );
  };

  const handleBatchSetHeight = (newH: number) => {
    if (selectedItemIds.length === 0 || isNaN(newH) || newH <= 0) return;
    applyCanvasItemsWithHistory((prev) =>
      prev.map((it) =>
        selectedItemIds.includes(it.id) ? { ...it, height: parseFloat(newH.toFixed(2)) } : it
      )
    );
  };

  const selectedItems = canvasItems.filter((i) => selectedItemIds.includes(i.id));
  const singleSelectedItem = selectedItems.length === 1 ? selectedItems[0] : null;
  const selectedIdsSignature = selectedItemIds.join(',');

  useEffect(() => {
    rotationSliderSessionRef.current = null;
    const currentSelected = canvasItemsRef.current.filter((i) => selectedItemIds.includes(i.id));
    setGroupRotationAngle(inferSelectionRotation(currentSelected, 0));
  }, [selectedIdsSignature]);

  const currentSelectionRotation = rotationSliderSessionRef.current
    ? groupRotationAngle
    : inferSelectionRotation(selectedItems, groupRotationAngle);

  // Keep inline text edit box synchronized with currently selected single item
  useEffect(() => {
    if (!singleSelectedItem) {
      setInlineEditText('');
      return;
    }
    setInlineEditText(
      singleSelectedItem.itemType === 'name'
        ? singleSelectedItem.customerName || ''
        : singleSelectedItem.number || ''
    );
  }, [
    singleSelectedItem?.id,
    singleSelectedItem?.itemType,
    singleSelectedItem?.customerName,
    singleSelectedItem?.number,
  ]);

  // Direct Canvas Text Edit + Bulk Orders Sync
  const handleCommitInlineTextEdit = (rawNextValue?: string) => {
    const selectedId = singleSelectedItem?.id;
    const liveItem = selectedId
      ? canvasItemsRef.current.find((it) => it.id === selectedId) || singleSelectedItem
      : null;
    if (!liveItem) return;
    const isName = liveItem.itemType === 'name';
    const currentValue = isName ? liveItem.customerName || '' : liveItem.number || '';
    const candidate = (rawNextValue ?? inlineEditText).trim().toUpperCase();
    const cleaned = isName ? candidate : candidate.replace(/\s+/g, '');

    if (!cleaned) {
      setInlineEditText(currentValue);
      return;
    }
    if (cleaned === currentValue) {
      setInlineEditText(currentValue);
      return;
    }

    const activePreset = liveItem.preset;
    const isCurved = isName && isPresetCurved(activePreset);
    const preservedCapH = isName
      ? liveItem.letterCapHeightInches ||
        (isCurved
          ? Math.min(liveItem.height * 0.72, activePreset?.defaultNameHeightInches || 2.2)
          : liveItem.height)
      : liveItem.height;

    const oldTight = calculateTightTextDimensions(
      currentValue,
      isName ? 'name' : 'number',
      activePreset,
      preservedCapH
    );
    const newTight = calculateTightTextDimensions(
      cleaned,
      isName ? 'name' : 'number',
      activePreset,
      preservedCapH
    );

    const widthScaleRatio =
      oldTight.widthInches > 0.25
        ? Math.max(0.6, Math.min(1.8, liveItem.width / oldTight.widthInches))
        : 1.0;

    const newWidth = parseFloat(Math.max(0.3, newTight.widthInches * widthScaleRatio).toFixed(2));
    const newHeight = isName
      ? newTight.heightInches
      : parseFloat(liveItem.height.toFixed(2));

    // Keep item inside 39" active sheet right edge if it grew longer while inside the sheet
    let adjustedX = liveItem.x;
    if (
      liveItem.x >= 0 &&
      liveItem.x <= rollWidthInches &&
      liveItem.x + newWidth > rollWidthInches &&
      newWidth <= rollWidthInches
    ) {
      adjustedX = parseFloat(Math.max(0, rollWidthInches - newWidth).toFixed(2));
    }

    // Sync Bulk Orders (parsedOrders + rawText) for whole names and back numbers
    const canSyncOrder =
      (isName && !liveItem.isSplitNamePart) ||
      (!isName && !liveItem.isSplitDigit && !liveItem.isChestNumber);

    let updatedOrderId = liveItem.orderId;

    if (canSyncOrder && setOrders) {
      const targetOrder = orders.find((o) => o.id === liveItem.orderId);
      if (targetOrder) {
        const lineMatch = targetOrder.id.match(/^order-(\d+)-(\d+)-(.*)$/);
        const parsedLineIdx = lineMatch ? parseInt(lineMatch[1], 10) : -1;
        const siblingsForLine =
          parsedLineIdx >= 0
            ? orders.filter((o) => o.id.startsWith(`order-${parsedLineIdx}-`))
            : [];

        const newOrderName = isName ? cleaned : targetOrder.customerName;
        const newOrderNum = isName ? targetOrder.number : cleaned;

        if (siblingsForLine.length > 1 && typeof rawText === 'string' && setRawText && parsedLineIdx >= 0) {
          // Multi-quantity line: split 1 unit off with the edited text so sibling orders stay intact
          const lines = rawText.split('\n');
          if (typeof lines[parsedLineIdx] === 'string') {
            const lineParts = lines[parsedLineIdx].split(/([,;\t]+)/);
            if (lineParts.length >= 9) {
              lineParts[8] = ` ${siblingsForLine.length - 1}`;
              lines[parsedLineIdx] = lineParts.join('');
            }
          }
          const newLineIdx = lines.length;
          const sizeSuffix =
            targetOrder.garmentSize && targetOrder.garmentSize !== 'Adult'
              ? `, ${targetOrder.garmentSize}`
              : '';
          const appendedLine = `${targetOrder.designCode}, ${newOrderName}, ${newOrderNum}${sizeSuffix}`;
          lines.push(appendedLine);
          setRawText(lines.join('\n'));

          updatedOrderId = `order-${newLineIdx}-0-${Date.now()}`;
          const updatedDecrementedLine = lines[parsedLineIdx]?.trim() || targetOrder.rawLine;

          setOrders((prev) =>
            prev.map((ord) => {
              if (ord.id === targetOrder.id) {
                return {
                  ...ord,
                  id: updatedOrderId,
                  rawLine: appendedLine,
                  customerName: newOrderName,
                  number: newOrderNum,
                  nameWidthInches: isName ? newWidth : ord.nameWidthInches,
                  nameHeightInches: isName ? newHeight : ord.nameHeightInches,
                  numberWidthInches: !isName ? newWidth : ord.numberWidthInches,
                  numberHeightInches: !isName ? newHeight : ord.numberHeightInches,
                };
              }
              if (ord.id.startsWith(`order-${parsedLineIdx}-`)) {
                return { ...ord, rawLine: updatedDecrementedLine };
              }
              return ord;
            })
          );
        } else {
          // Single-quantity order line: update rawText line in place + OrderItem
          let nextRawLine = targetOrder.rawLine;
          if (typeof rawText === 'string' && setRawText) {
            const lines = rawText.split('\n');
            let targetLineIdx =
              parsedLineIdx >= 0 && lines[parsedLineIdx]?.trim() === targetOrder.rawLine
                ? parsedLineIdx
                : lines.findIndex((l) => l.trim() === targetOrder.rawLine);

            if (targetLineIdx >= 0) {
              const parts = lines[targetLineIdx].split(/([,;\t]+)/);
              if (isName && parts.length >= 3) {
                const lead = parts[2].match(/^\s*/)?.[0] ?? ' ';
                parts[2] = `${lead}${cleaned}`;
                lines[targetLineIdx] = parts.join('');
              } else if (!isName) {
                if (parts.length >= 5) {
                  const lead = parts[4].match(/^\s*/)?.[0] ?? ' ';
                  parts[4] = `${lead}${cleaned}`;
                  lines[targetLineIdx] = parts.join('');
                } else {
                  lines[targetLineIdx] = `${lines[targetLineIdx].trimEnd()}, ${cleaned}`;
                }
              }
              nextRawLine = lines[targetLineIdx].trim();
              setRawText(lines.join('\n'));
            }
          }

          setOrders((prev) =>
            prev.map((ord) =>
              ord.id === targetOrder.id
                ? {
                    ...ord,
                    rawLine: nextRawLine,
                    customerName: newOrderName,
                    number: newOrderNum,
                    nameWidthInches: isName ? newWidth : ord.nameWidthInches,
                    nameHeightInches: isName ? newHeight : ord.nameHeightInches,
                    numberWidthInches: !isName ? newWidth : ord.numberWidthInches,
                    numberHeightInches: !isName ? newHeight : ord.numberHeightInches,
                  }
                : ord
            )
          );
        }
      }
    }

    // Update CanvasItem(s) cleanly with Undo history
    applyCanvasItemsWithHistory((prev) =>
      prev.map((it) => {
        if (it.id === liveItem.id) {
          if (isName) {
            return {
              ...it,
              orderId: updatedOrderId,
              customerName: cleaned,
              x: adjustedX,
              width: newWidth,
              height: newHeight,
              letterCapHeightInches: parseFloat(preservedCapH.toFixed(2)),
            };
          }
          return {
            ...it,
            orderId: updatedOrderId,
            number: cleaned,
            parentNumber: it.isChestNumber ? cleaned : it.parentNumber,
            customerName:
              it.isChestNumber && it.customerName
                ? it.customerName.replace(/\(Front #[^)]*\)/, `(Front #${cleaned})`)
                : it.customerName,
            x: adjustedX,
            width: newWidth,
            height: newHeight,
          };
        }
        // Keep sibling items on the same order metadata-synced (e.g. number's customerName or orderId)
        if (canSyncOrder && it.orderId === liveItem.orderId) {
          return {
            ...it,
            orderId: updatedOrderId,
            ...(isName && it.itemType === 'number' && !it.isChestNumber && !it.isSplitDigit
              ? { customerName: cleaned }
              : {}),
            ...(!isName && it.itemType === 'name' && !it.isSplitNamePart
              ? { number: cleaned }
              : {}),
          };
        }
        return it;
      })
    );

    setInlineEditText(cleaned);
  };

  // Resolve available presets from prop or existing orders/items
  const availablePresets: DesignPreset[] =
    presets.length > 0
      ? presets
      : Array.from(
          new Map(
            [
              ...canvasItems.map((c) => c.preset).filter(Boolean),
              ...orders.map((o) => o.matchedPreset).filter(Boolean),
            ].map((p: DesignPreset) => [p.code.toUpperCase(), p])
          ).values()
        );

  const openAddModal = () => {
    const preferredPresetCode =
      singleSelectedItem?.designCode ||
      availablePresets[0]?.code ||
      '';
    const matched = availablePresets.find(
      (p) => p.code.toUpperCase() === preferredPresetCode.toUpperCase()
    );
    setAddPresetCode(matched?.code || availablePresets[0]?.code || '');
    setAddNameText('');
    setAddNumberText('');
    setAddGarmentSize('Adult');
    setAddChestNumber(Boolean(matched?.hasSmallChestNumber));
    setAddFormError('');
    setIsAddModalOpen(true);
  };

  const handleAddNewCanvasItem = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const chosenPreset =
      availablePresets.find((p) => p.code === addPresetCode) ||
      availablePresets[0];

    if (!chosenPreset) {
      setAddFormError('Please create at least one Design Preset first.');
      return;
    }

    const cleanName = addMode !== 'number' ? addNameText.trim().toUpperCase() : '';
    const cleanNum = addMode !== 'name' ? addNumberText.trim().toUpperCase().replace(/\s+/g, '') : '';

    if (addMode === 'name' && !cleanName) {
      setAddFormError('Please enter a name to add.');
      return;
    }
    if (addMode === 'number' && !cleanNum) {
      setAddFormError('Please enter a number to add.');
      return;
    }
    if (addMode === 'both' && !cleanName && !cleanNum) {
      setAddFormError('Please enter a name or number to add.');
      return;
    }

    let scale = 1.0;
    if (addGarmentSize === 'Youth') scale = 0.8;
    else if (addGarmentSize === 'Infant') scale = 0.65;

    const cutGap = Math.max(0.05, layoutSettings.marginInches || 0.2);
    const ts = Date.now();
    let baseZ = Math.max(...canvasItems.map((i) => i.zIndex || 0), 0) + 1;

    // Append matching line to Bulk Orders (rawText + orders) so future edits sync cleanly
    let orderId = `order-manual-${ts}`;
    if (typeof rawText === 'string' && setRawText && setOrders) {
      const existingLines = rawText.trim().length > 0 ? rawText.split('\n') : [];
      const newLineIdx = existingLines.length;
      const sizeSuffix = addGarmentSize !== 'Adult' ? `, ${addGarmentSize}` : '';
      const appendedLine = `${chosenPreset.code}, ${cleanName}, ${cleanNum}${sizeSuffix}`;
      setRawText([...existingLines, appendedLine].join('\n'));
      orderId = `order-${newLineIdx}-0-${ts}`;

      const nameCapH = (chosenPreset.defaultNameHeightInches || 2.2) * scale;
      const numH = (chosenPreset.defaultNumberHeightInches || 9.5) * scale;
      const nameDims = cleanName
        ? calculateTightTextDimensions(cleanName, 'name', chosenPreset, nameCapH)
        : { widthInches: 0, heightInches: 0 };
      const numDims = cleanNum
        ? calculateTightTextDimensions(cleanNum, 'number', chosenPreset, numH)
        : { widthInches: 0, heightInches: 0 };

      const newOrder: OrderItem = {
        id: orderId,
        rawLine: appendedLine,
        designCode: chosenPreset.code,
        matchedPreset: chosenPreset,
        customerName: cleanName,
        number: cleanNum,
        garmentSize: addGarmentSize,
        quantity: 1,
        nameWidthInches: nameDims.widthInches,
        nameHeightInches: nameDims.heightInches,
        numberWidthInches: numDims.widthInches,
        numberHeightInches: numDims.heightInches,
        hasSmallChestNumber: addChestNumber && Boolean(cleanNum),
        smallChestNumberHeightInches: chosenPreset.smallChestNumberHeightInches || 3.0,
        status: 'matched',
      };
      setOrders((prev) => [...prev, newOrder]);
    }

    const simulatedExisting = [...canvasItems];
    const addedItems: CanvasItem[] = [];

    if (cleanName) {
      const nameCapH = (chosenPreset.defaultNameHeightInches || 2.2) * scale;
      const tightName = calculateTightTextDimensions(cleanName, 'name', chosenPreset, nameCapH);
      const rot = tightName.widthInches > rollWidthInches - cutGap * 2 ? 90 : 0;
      const pos = findOpenSpotOnSheet(
        simulatedExisting,
        tightName.widthInches,
        tightName.heightInches,
        rot,
        rollWidthInches,
        cutGap
      );
      const nameItem: CanvasItem = {
        id: `${orderId}-name-${ts}`,
        orderId,
        itemType: 'name',
        customerName: cleanName,
        number: cleanNum,
        designCode: chosenPreset.code,
        preset: chosenPreset,
        x: pos.x,
        y: pos.y,
        width: tightName.widthInches,
        height: tightName.heightInches,
        letterCapHeightInches: parseFloat(nameCapH.toFixed(2)),
        rotation: rot,
        zIndex: baseZ++,
        locked: false,
        garmentSize: addGarmentSize,
      };
      addedItems.push(nameItem);
      simulatedExisting.push(nameItem);
    }

    if (cleanNum) {
      const numH = (chosenPreset.defaultNumberHeightInches || 9.5) * scale;
      const tightNum = calculateTightTextDimensions(cleanNum, 'number', chosenPreset, numH);
      const pos = findOpenSpotOnSheet(
        simulatedExisting,
        tightNum.widthInches,
        tightNum.heightInches,
        0,
        rollWidthInches,
        cutGap
      );
      const numItem: CanvasItem = {
        id: `${orderId}-num-${ts}`,
        orderId,
        itemType: 'number',
        customerName: cleanName || `Number ${cleanNum}`,
        number: cleanNum,
        designCode: chosenPreset.code,
        preset: chosenPreset,
        x: pos.x,
        y: pos.y,
        width: tightNum.widthInches,
        height: tightNum.heightInches,
        rotation: 0,
        zIndex: baseZ++,
        locked: false,
        garmentSize: addGarmentSize,
      };
      addedItems.push(numItem);
      simulatedExisting.push(numItem);

      if (addChestNumber) {
        const chestH = (chosenPreset.smallChestNumberHeightInches || 3.0) * scale;
        const tightChest = calculateTightTextDimensions(cleanNum, 'number', chosenPreset, chestH);
        const chestPos = findOpenSpotOnSheet(
          simulatedExisting,
          tightChest.widthInches,
          tightChest.heightInches,
          0,
          rollWidthInches,
          cutGap
        );
        const chestItem: CanvasItem = {
          id: `${orderId}-chest-${ts}`,
          orderId,
          itemType: 'number',
          customerName: cleanName ? `${cleanName} (Front #${cleanNum})` : `Front #${cleanNum}`,
          number: cleanNum,
          designCode: chosenPreset.code,
          preset: chosenPreset,
          x: chestPos.x,
          y: chestPos.y,
          width: tightChest.widthInches,
          height: tightChest.heightInches,
          rotation: 0,
          zIndex: baseZ++,
          locked: false,
          garmentSize: addGarmentSize,
          isChestNumber: true,
          parentNumber: cleanNum,
        };
        addedItems.push(chestItem);
        simulatedExisting.push(chestItem);
      }
    }

    if (addedItems.length > 0) {
      applyCanvasItemsWithHistory((prev) => [...prev, ...addedItems]);
      setSelectedItemIds(addedItems.map((i) => i.id));
      setIsAddModalOpen(false);
      setAddFormError('');

      // Scroll viewport gently toward the first placed item
      const firstY = addedItems[0].y;
      requestAnimationFrame(() => {
        const wrapper = scrollWrapperRef.current;
        if (wrapper && wrapper.scrollHeight > wrapper.clientHeight + 20) {
          wrapper.scrollTo({
            top: Math.max(0, (firstY + PASTEBOARD_MARGIN_Y) * pixelsPerInch - 60),
            behavior: 'smooth',
          });
        }
      });
    }
  };

  return (
    <div
      className={
        isFullScreen
          ? 'fixed inset-0 z-50 bg-[#171717] flex flex-col p-2 gap-2 overflow-hidden'
          : 'w-full max-w-none mx-auto px-2 sm:px-3 lg:px-4 py-2.5 overflow-x-clip'
      }
    >
      {/* Compact Top Toolbar (Normal & Full-Screen Essential Controls) */}
      {isFullScreen ? (
        <div className="bento-card px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center space-x-1 bg-[#1B1B1B] p-1 rounded-xl border border-white/[0.06] font-mono text-[11px]">
              <Ruler className="w-3.5 h-3.5 text-[#F25623] shrink-0 ml-1" strokeWidth={1.75} />
              <button
                type="button"
                onClick={() => handleRollWidthChange(23.0)}
                className={`px-2.5 py-0.5 rounded-lg font-bold uppercase transition-all cursor-pointer ${
                  rollWidthInches === 23.0
                    ? 'bg-[#F25623] text-white shadow-sm'
                    : 'text-[#9E9E9E] hover:text-[#DEDEDE]'
                }`}
                title="23-inch Standard DTF Roll (60cm)"
              >
                23"
              </button>
              <button
                type="button"
                onClick={() => handleRollWidthChange(39.0)}
                className={`px-2.5 py-0.5 rounded-lg font-bold uppercase transition-all cursor-pointer ${
                  rollWidthInches === 39.0
                    ? 'bg-[#F25623] text-white shadow-sm'
                    : 'text-[#9E9E9E] hover:text-[#DEDEDE]'
                }`}
                title="39-inch Wide DTF Roll (100cm)"
              >
                39"
              </button>
            </div>

            <button
              type="button"
              onClick={handleUndo}
              disabled={historyIndex <= 0}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-mono font-semibold flex items-center gap-1.5 border transition-colors ${
                historyIndex > 0
                  ? 'bg-[#2E2E2E] text-[#DEDEDE] border-white/[0.08] hover:bg-[#3D3D3D] cursor-pointer'
                  : 'bg-[#1B1B1B] text-[#555555] border-white/[0.04] opacity-50 cursor-not-allowed'
              }`}
              title="Undo (Ctrl+Z)"
            >
              <Undo2 className="w-3.5 h-3.5 text-[#DEDEDE]" strokeWidth={1.75} />
              <span className="hidden sm:inline">Undo</span>
            </button>

            <button
              type="button"
              onClick={handleRedo}
              disabled={historyIndex >= history.length - 1}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-mono font-semibold flex items-center gap-1.5 border transition-colors ${
                historyIndex < history.length - 1
                  ? 'bg-[#2E2E2E] text-[#DEDEDE] border-white/[0.08] hover:bg-[#3D3D3D] cursor-pointer'
                  : 'bg-[#1B1B1B] text-[#555555] border-white/[0.04] opacity-50 cursor-not-allowed'
              }`}
              title="Redo (Ctrl+Shift+Z)"
            >
              <Redo2 className="w-3.5 h-3.5 text-[#DEDEDE]" strokeWidth={1.75} />
              <span className="hidden sm:inline">Redo</span>
            </button>

            <button
              type="button"
              onClick={openAddModal}
              title="Add New Name or Number onto Sheet"
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[#353535] hover:bg-[#464646] border border-[#6FCF97]/30 text-[#DEDEDE] text-[11px] font-semibold rounded-xl transition-all cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#7CD4A0]" strokeWidth={1.75} />
              <span>Add</span>
            </button>

            <button
              type="button"
              onClick={() => setLayoutSettings({ ...layoutSettings, showCutLines: !layoutSettings.showCutLines })}
              title="Toggle Cut Boundary Preview Guides"
              className={`flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1.5 rounded-xl border transition-all cursor-pointer ${
                layoutSettings.showCutLines
                  ? 'bg-[#F25623]/15 text-[#FF8C66] border-[#F25623]/35'
                  : 'bg-[#1B1B1B] text-[#9E9E9E] border-white/[0.06] hover:text-[#DEDEDE]'
              }`}
            >
              <Scissors className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span className="hidden sm:inline">Cut Lines</span>
            </button>

            <button
              type="button"
              onClick={handleRePack}
              title="Re-Nest All Orders Tightly on Sheet"
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[#F25623] hover:bg-[#E04A19] text-white text-[11px] font-semibold rounded-xl shadow-sm transition-all cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span className="hidden sm:inline">Re-Nest</span>
            </button>

            <span className="hidden xl:inline-flex items-center gap-1.5 text-[10px] font-mono text-[#8E8E8E] bg-[#1B1B1B] px-2.5 py-1.5 rounded-xl border border-white/[0.05]">
              <span>Ctrl+Scroll: Zoom</span>
              <span>•</span>
              <span>Space+Drag: Pan</span>
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Zoom Controls */}
            <div className="flex items-center gap-1 bg-[#1B1B1B] px-1.5 py-1 rounded-xl border border-white/[0.06]">
              <button
                type="button"
                onClick={stepZoomOut}
                disabled={zoom <= MIN_ZOOM + 0.001}
                className="p-1 text-[#9E9E9E] hover:text-white disabled:opacity-35 disabled:cursor-not-allowed rounded-lg hover:bg-[#353535] cursor-pointer"
                title="Zoom Out (Ctrl/Alt+Scroll)"
              >
                <ZoomOut className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
              <input
                type="text"
                inputMode="decimal"
                value={zoomInput}
                aria-label="Canvas zoom percentage"
                onFocus={(e) => {
                  setIsEditingZoom(true);
                  setZoomInput(String(Math.round(zoomRef.current * 100)));
                  requestAnimationFrame(() => e.target.select());
                }}
                onChange={(e) => setZoomInput(e.target.value)}
                onBlur={() => commitZoomInput()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitZoomInput();
                    (e.target as HTMLInputElement).blur();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setZoomInput(`${Math.round(zoomRef.current * 100)}%`);
                    setIsEditingZoom(false);
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                title="Type zoom percentage (15–3200%) and press Enter"
                className="w-[54px] text-[11px] font-mono text-[#DEDEDE] bg-transparent hover:bg-[#2A2A2A] focus:bg-[#2A2A2A] focus:outline-none focus:ring-1 focus:ring-[#F25623]/60 rounded-md px-1 py-0.5 text-center tabular-nums"
              />
              <button
                type="button"
                onClick={stepZoomIn}
                disabled={zoom >= MAX_ZOOM - 0.001}
                className="p-1 text-[#9E9E9E] hover:text-white disabled:opacity-35 disabled:cursor-not-allowed rounded-lg hover:bg-[#353535] cursor-pointer"
                title="Zoom In (up to 3200%)"
              >
                <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={fitSheetToScreen}
                className="flex items-center gap-1 px-2 py-1 text-[10px] font-mono font-semibold text-[#DEDEDE] hover:text-white bg-[#2E2E2E] hover:bg-[#404040] border border-white/[0.08] rounded-lg cursor-pointer"
                title="Fit to screen (Ctrl+0)"
              >
                <Maximize2 className="w-3 h-3 text-[#F25623]" strokeWidth={1.75} />
                <span>Fit to Screen</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setIsRightPanelOpen((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-mono font-semibold border transition-all cursor-pointer ${
                isRightPanelOpen
                  ? 'bg-[#383838] text-[#DEDEDE] border-white/[0.12]'
                  : 'bg-[#1B1B1B] text-[#BDBDBD] border-white/[0.06] hover:bg-[#2E2E2E]'
              }`}
              title={isRightPanelOpen ? 'Hide Inspector Panel' : 'Show Inspector Panel'}
            >
              {isRightPanelOpen ? <PanelRightClose className="w-3.5 h-3.5 text-[#F25623]" strokeWidth={1.75} /> : <PanelRightOpen className="w-3.5 h-3.5 text-[#F25623]" strokeWidth={1.75} />}
              <span>{isRightPanelOpen ? 'Hide Panel' : 'Show Panel'}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsFullScreen(false)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[#E2B93B] hover:bg-[#EAC554] text-[#171717] text-[11px] font-bold rounded-xl transition-all cursor-pointer"
              title="Exit Full Screen (Esc)"
            >
              <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Exit Full Screen</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="bento-card px-3 py-2 mb-2.5 flex flex-wrap items-center justify-between gap-2">
          {/* Compact Roll & Nesting Controls */}
          <div className="flex flex-wrap items-center gap-1.5 max-w-full">
            {/* Roll Width Selector (23" standard vs 39" wide) */}
            <div className="flex items-center gap-1 bg-[#1B1B1B] p-1 rounded-xl border border-white/[0.06] font-mono text-[11px]">
              <Ruler className="w-3.5 h-3.5 text-[#F25623] shrink-0 ml-1" strokeWidth={1.75} />
              <span className="text-[10px] text-[#9E9E9E] uppercase mr-0.5 hidden xs:inline">Roll:</span>
              <button
                type="button"
                onClick={() => handleRollWidthChange(23.0)}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                  rollWidthInches === 23.0
                    ? 'bg-[#F25623] text-white shadow-sm'
                    : 'text-[#9E9E9E] hover:text-[#DEDEDE] hover:bg-[#2E2E2E]'
                }`}
                title="23-inch Standard DTF Film Roll (60cm)"
              >
                23" (Standard)
              </button>
              <button
                type="button"
                onClick={() => handleRollWidthChange(39.0)}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                  rollWidthInches === 39.0
                    ? 'bg-[#F25623] text-white shadow-sm'
                    : 'text-[#9E9E9E] hover:text-[#DEDEDE] hover:bg-[#2E2E2E]'
                }`}
                title="39-inch Wide DTF Film Roll (100cm)"
              >
                39" (Wide)
              </button>
              {rollWidthInches !== 23.0 && rollWidthInches !== 39.0 && (
                <span className="text-[#FF8C66] font-bold px-1.5 py-0.5 bg-[#F25623]/15 rounded-lg border border-[#F25623]/30">
                  {rollWidthInches}"
                </span>
              )}
            </div>

            <div className="flex items-center gap-1" title="Gap spacing between packed elements">
              <span className="text-[10px] text-[#9E9E9E] font-mono uppercase">Gap:</span>
              <select
                value={layoutSettings.marginInches}
                onChange={(e) => {
                  const margin = parseFloat(e.target.value);
                  const updatedSettings = { ...layoutSettings, marginInches: margin };
                  setLayoutSettings(updatedSettings);
                  if (orders.length > 0) {
                    const result = generateAutoNestingLayout(orders, updatedSettings);
                    setCanvasItems(result.items);
                    setMetrics(result.metrics);
                    setModificationLogs(result.modificationLogs || []);
                  }
                }}
                title="Adjust gap margin between elements"
                className="bg-[#1B1B1B] text-[#DEDEDE] text-[11px] px-2 py-1.5 rounded-xl border border-white/[0.06] focus:border-[#F25623]/60 focus:outline-none font-mono max-w-[140px] sm:max-w-none cursor-pointer"
              >
                <option value={0.05}>0.05" Tight</option>
                <option value={0.10}>0.10" Minimal</option>
                <option value={0.25}>0.25" Standard</option>
                <option value={0.35}>0.35" Wide</option>
              </select>
            </div>

            <div className="flex items-center gap-1" title="Auto-nesting sequence strategy">
              <span className="text-[10px] text-[#9E9E9E] font-mono uppercase hidden xl:inline">Seq:</span>
              <select
                value={layoutSettings.packingMode}
                onChange={(e) => {
                  const mode = e.target.value as any;
                  const updatedSettings = { ...layoutSettings, packingMode: mode };
                  setLayoutSettings(updatedSettings);
                  if (orders.length > 0) {
                    const result = generateAutoNestingLayout(orders, updatedSettings);
                    setCanvasItems(result.items);
                    setMetrics(result.metrics);
                    setModificationLogs(result.modificationLogs || []);
                  }
                }}
                title="Select packing layout strategy"
                className="bg-[#1B1B1B] text-[#DEDEDE] text-[11px] px-2 py-1.5 rounded-xl border border-white/[0.06] focus:border-[#F25623]/60 focus:outline-none font-mono max-w-[165px] sm:max-w-none cursor-pointer"
              >
                <option value="row_by_row_structured">Row-by-Row Names+Nums</option>
                <option value="paired_order_rows">Paired Order Rows</option>
                <option value="combo_blocks">Compact Shelf Nesting</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setLayoutSettings({ ...layoutSettings, showCutLines: !layoutSettings.showCutLines })}
              title="Toggle Cut Boundary Preview Guides"
              className={`flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1.5 rounded-xl border transition-all cursor-pointer ${
                layoutSettings.showCutLines
                  ? 'bg-[#F25623]/15 text-[#FF8C66] border-[#F25623]/35'
                  : 'bg-[#1B1B1B] text-[#9E9E9E] border-white/[0.06] hover:text-[#DEDEDE]'
              }`}
            >
              <Scissors className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Cut Lines</span>
            </button>

            <div className="flex items-center gap-1">
              <Split className="w-3.5 h-3.5 text-[#E8C468] hidden sm:inline" strokeWidth={1.75} />
              <select
                value={layoutSettings.digitNestingMode || (layoutSettings.splitDigitsForNesting ? 'smart_unbundle' : 'smart_unbundle')}
                onChange={(e) => {
                  const mode = e.target.value as DigitNestingMode;
                  const updatedSettings: LayoutSettings = {
                    ...layoutSettings,
                    digitNestingMode: mode,
                    splitDigitsForNesting: mode !== 'intact',
                  };
                  setLayoutSettings(updatedSettings);
                  if (orders.length > 0) {
                    const result = generateAutoNestingLayout(orders, updatedSettings);
                    setCanvasItems(result.items);
                    setMetrics(result.metrics);
                    setModificationLogs(result.modificationLogs || []);
                  }
                }}
                className="bg-[#1B1B1B] text-[#E8C468] text-[11px] px-2 py-1.5 rounded-xl border border-[#E2B93B]/30 focus:outline-none font-mono font-semibold cursor-pointer"
                title="Select how double-digit numbers are unbundled and nested to fill empty DTF gap pockets"
              >
                <option value="smart_unbundle">Smart Gap Fill</option>
                <option value="split_all">Split All</option>
                <option value="intact">Keep Intact</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => {
                setIsRightPanelOpen(true);
                setActiveSideTab('tracker');
              }}
              className={`flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1.5 rounded-xl border transition-all cursor-pointer ${
                activeSideTab === 'tracker' && isRightPanelOpen
                  ? 'bg-[#E2B93B] text-[#171717] border-[#E2B93B] font-bold shadow-sm'
                  : 'bg-[#1B1B1B] text-[#DEDEDE] border-white/[0.06] hover:border-[#E2B93B]/40 hover:text-[#E8C468]'
              }`}
              title="Open the Modification Tracker Log Panel"
            >
              <Split className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Log</span>
              {modificationLogs.length > 0 && (
                <span className={`text-[9px] px-1.5 py-0.2 rounded-full font-mono font-bold ${
                  activeSideTab === 'tracker' && isRightPanelOpen ? 'bg-[#171717] text-[#E8C468]' : 'bg-[#E2B93B]/20 text-[#E8C468]'
                }`}>
                  {modificationLogs.length}
                </span>
              )}
            </button>
          </div>

          {/* Compact Right Actions + Zoom + Panel + Full Screen */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={openAddModal}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[#353535] hover:bg-[#464646] border border-[#6FCF97]/30 text-[#DEDEDE] text-[11px] font-semibold rounded-xl transition-all cursor-pointer"
              title="Add a new name or number directly onto the sheet without disturbing existing items"
            >
              <Plus className="w-3.5 h-3.5 text-[#7CD4A0]" strokeWidth={1.75} />
              <span>Add</span>
            </button>

            <button
              type="button"
              onClick={handleRePack}
              title="Re-Nest all items into optimal DTF roll layout"
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[#F25623] hover:bg-[#E04A19] text-white text-[11px] font-semibold rounded-xl shadow-sm transition-all cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Re-Nest</span>
            </button>

            {/* Zoom Controls */}
            <div className="flex items-center gap-1 bg-[#1B1B1B] px-1.5 py-1 rounded-xl border border-white/[0.06]">
              <button
                type="button"
                onClick={stepZoomOut}
                disabled={zoom <= MIN_ZOOM + 0.001}
                className="p-1 text-[#9E9E9E] hover:text-white disabled:opacity-35 disabled:cursor-not-allowed rounded-lg hover:bg-[#353535] cursor-pointer"
                title="Zoom Out (Ctrl/Alt+Scroll)"
              >
                <ZoomOut className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
              <input
                type="text"
                inputMode="decimal"
                value={zoomInput}
                aria-label="Canvas zoom percentage"
                onFocus={(e) => {
                  setIsEditingZoom(true);
                  setZoomInput(String(Math.round(zoomRef.current * 100)));
                  requestAnimationFrame(() => e.target.select());
                }}
                onChange={(e) => setZoomInput(e.target.value)}
                onBlur={() => commitZoomInput()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitZoomInput();
                    (e.target as HTMLInputElement).blur();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setZoomInput(`${Math.round(zoomRef.current * 100)}%`);
                    setIsEditingZoom(false);
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                title="Type zoom percentage (15–3200%) and press Enter"
                className="w-[54px] text-[11px] font-mono text-[#DEDEDE] bg-transparent hover:bg-[#2A2A2A] focus:bg-[#2A2A2A] focus:outline-none focus:ring-1 focus:ring-[#F25623]/60 rounded-md px-1 py-0.5 text-center tabular-nums"
              />
              <button
                type="button"
                onClick={stepZoomIn}
                disabled={zoom >= MAX_ZOOM - 0.001}
                className="p-1 text-[#9E9E9E] hover:text-white disabled:opacity-35 disabled:cursor-not-allowed rounded-lg hover:bg-[#353535] cursor-pointer"
                title="Zoom In (up to 3200%)"
              >
                <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={fitSheetToScreen}
                className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-semibold text-[#DEDEDE] hover:text-white bg-[#2E2E2E] hover:bg-[#404040] border border-white/[0.08] rounded-lg cursor-pointer"
                title="Fit to screen (Ctrl+0)"
              >
                <Maximize2 className="w-3 h-3 text-[#F25623]" strokeWidth={1.75} />
                <span className="hidden sm:inline">Fit</span>
              </button>
            </div>

            {/* Hide / Show Right Inspector Panel */}
            <button
              type="button"
              onClick={() => setIsRightPanelOpen((v) => !v)}
              className={`hidden lg:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-mono font-semibold border transition-all cursor-pointer ${
                isRightPanelOpen
                  ? 'bg-[#383838] text-[#DEDEDE] border-white/[0.12]'
                  : 'bg-[#1B1B1B] text-[#BDBDBD] border-white/[0.06] hover:bg-[#2E2E2E]'
              }`}
              title={isRightPanelOpen ? 'Hide right Inspector panel' : 'Show right Inspector panel'}
            >
              {isRightPanelOpen ? <PanelRightClose className="w-3.5 h-3.5 text-[#F25623]" strokeWidth={1.75} /> : <PanelRightOpen className="w-3.5 h-3.5 text-[#F25623]" strokeWidth={1.75} />}
              <span>{isRightPanelOpen ? 'Hide Panel' : 'Inspector'}</span>
            </button>

            {/* Full Screen Mode */}
            <button
              type="button"
              onClick={() => setIsFullScreen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 bg-[#2E2E2E] hover:bg-[#404040] text-[#DEDEDE] border border-white/[0.08] rounded-xl text-[11px] font-mono font-semibold transition-all cursor-pointer"
              title="Enter Full Screen canvas mode"
            >
              <Expand className="w-3.5 h-3.5 text-[#DEDEDE]" strokeWidth={1.75} />
              <span className="hidden sm:inline">Full Screen</span>
            </button>
          </div>
        </div>
      )}

      {/* Mobile-Only Touch Controls Bar (hidden on Desktop >= 1024px) */}
      <div className="lg:hidden mb-3 bento-card p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center bg-[#1B1B1B] p-1 rounded-xl border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setTouchMode('select')}
              title="Tap & drag objects to edit or move"
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                touchMode === 'select'
                  ? 'bg-[#F25623] text-white shadow-sm'
                  : 'text-[#9E9E9E] hover:text-[#DEDEDE]'
              }`}
            >
              <MousePointer className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Select &amp; Drag</span>
            </button>
            <button
              type="button"
              onClick={() => setTouchMode('pan')}
              title="Swipe to pan around the sheet"
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                touchMode === 'pan'
                  ? 'bg-[#E2B93B] text-[#171717] shadow-sm font-bold'
                  : 'text-[#9E9E9E] hover:text-[#DEDEDE]'
              }`}
            >
              <Hand className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Pan Mode</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setMobileMultiSelect((v) => !v)}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition-all cursor-pointer ${
                mobileMultiSelect
                  ? 'bg-[#F25623]/18 text-[#FF8C66] border-[#F25623]/40'
                  : 'bg-[#1B1B1B] text-[#9E9E9E] border-white/[0.06]'
              }`}
              title="Tap or drag multiple times to keep adding items to selection"
            >
              <CheckSquare className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Multi {mobileMultiSelect ? 'ON' : 'OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedItemIds(canvasItems.map((i) => i.id))}
              title="Select all items on canvas"
              className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-[#1B1B1B] text-[#DEDEDE] border border-white/[0.06] cursor-pointer"
            >
              All
            </button>

            <button
              type="button"
              onClick={fitSheetForMobile}
              title={`Fit ${rollWidthInches}" print sheet to screen`}
              className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-[#1B1B1B] text-[#DEDEDE] border border-white/[0.06] cursor-pointer"
            >
              Fit {rollWidthInches}"
            </button>

            <button
              type="button"
              onClick={openAddModal}
              title="Add Name or Number"
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-[#353535] border border-[#6FCF97]/35 text-[#DEDEDE] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#7CD4A0]" strokeWidth={1.75} />
              <span>Add</span>
            </button>
          </div>
        </div>

        <p className="text-[10px] font-mono text-[#9E9E9E] leading-snug">
          {touchMode === 'select'
            ? 'Touch objects to edit/move • Drag empty space to box-select • Pinch with 2 fingers to zoom • Use side scrollbar to scroll roll.'
            : 'Pan mode active: swipe freely inside canvas, or use pinch-to-zoom anytime.'}
        </p>
      </div>

      {/* Main Workspace: Full-Width Canvas + Narrow Collapsible Inspector Panel */}
      <div
        className={
          isFullScreen
            ? 'flex-1 min-h-0 flex flex-col lg:flex-row gap-2.5 overflow-hidden relative'
            : 'flex flex-col lg:flex-row gap-3.5 items-stretch relative'
        }
      >
        {/* Canvas Area */}
        <div
          className={`flex-1 min-w-0 bento-card p-2 sm:p-2.5 flex flex-col items-stretch ${
            isFullScreen ? 'min-h-0 overflow-hidden' : ''
          }`}
        >
          {/* Desktop Quick Inline Text Editor Bar (appears immediately when a single Name or Number is clicked on the canvas) */}
          {singleSelectedItem && (
            <div className="hidden lg:flex w-full mb-2 bg-[#1B1B1B] border border-[#F25623]/35 rounded-2xl px-3 py-1.5 items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                <Type className="w-3.5 h-3.5 text-[#F25623]" strokeWidth={1.75} />
                <span className="text-[#9E9E9E] uppercase font-bold">
                  Edit {singleSelectedItem.itemType === 'name' ? 'Name' : 'Number'}:
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded-lg bg-[#2A2A2A] border border-white/[0.06] text-[#DEDEDE] font-bold">
                  {singleSelectedItem.designCode}
                </span>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleCommitInlineTextEdit();
                }}
                className="flex items-center gap-2 flex-1 max-w-md"
              >
                <input
                  ref={inlineQuickInputRef}
                  type="text"
                  value={inlineEditText}
                  onChange={(e) => setInlineEditText(e.target.value.toUpperCase())}
                  onBlur={() => {
                    if (skipNextBlurCommitRef.current) {
                      skipNextBlurCommitRef.current = false;
                      return;
                    }
                    handleCommitInlineTextEdit();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      skipNextBlurCommitRef.current = true;
                      setInlineEditText(
                        singleSelectedItem.itemType === 'name'
                          ? singleSelectedItem.customerName || ''
                          : singleSelectedItem.number || ''
                      );
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  placeholder={singleSelectedItem.itemType === 'name' ? 'Type corrected name...' : 'Type number...'}
                  className="flex-1 bg-[#2A2A2A] text-[#DEDEDE] font-mono font-bold text-xs px-3 py-1.5 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none uppercase"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 bg-[#F25623] hover:bg-[#E04A19] text-white font-mono font-bold text-[11px] uppercase rounded-xl flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                >
                  <Check className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Apply</span>
                </button>
              </form>
            </div>
          )}
          {/* Mobile Row: Canvas Viewport + Dedicated Right-Side Vertical Scroll Bar */}
          <div className={`flex w-full items-stretch gap-1.5 lg:block ${isFullScreen ? 'flex-1 min-h-0 flex flex-col' : ''}`}>
            <div
              ref={scrollWrapperRef}
              onScroll={() => {
                syncMobileScrollMetrics();
                drawViewportRef.current();
              }}
              className={`flex-1 min-w-0 overflow-auto flex flex-col items-start rounded-2xl ${
                isFullScreen
                  ? 'h-full min-h-0'
                  : 'max-lg:h-[64vh] max-lg:min-h-[380px] max-lg:max-h-[640px] lg:h-[calc(100vh-146px)] lg:min-h-[460px]'
              }`}
            >
              {/* Desktop Top Ruler Header with Pasteboard Bounds */}
              <div
                className="hidden lg:flex bg-[#1B1B1B] border border-white/[0.06] mb-1.5 items-center justify-between gap-1 text-[9px] font-mono text-[#8E8E8E] px-2.5 py-1.5 rounded-xl uppercase mx-auto shrink-0 whitespace-nowrap"
                style={{ width: `${canvasWidthPx}px` }}
              >
                <span className="text-[#E8C468]/85 font-semibold shrink-0">
                  ◄ -10" PASTE
                </span>
                <span className="text-[#FF8C66] font-bold bg-[#F25623]/12 px-2 py-0.5 rounded-lg border border-[#F25623]/25 shrink-0">
                  0.0" LEFT
                </span>
                <span className="text-[#DEDEDE] shrink-0">{(rollWidthInches / 2).toFixed(1)}" CENTER</span>
                <span className="text-[#FF8C66] font-bold bg-[#F25623]/12 px-2 py-0.5 rounded-lg border border-[#F25623]/25 shrink-0">
                  {rollWidthInches.toFixed(1)}" RIGHT
                </span>
                <span className="text-[#E8C468]/85 font-semibold shrink-0">
                  +10" PASTE ►
                </span>
              </div>

              {/* Mobile Compact Top Ruler Header */}
              <div
                className="flex lg:hidden bg-[#1B1B1B] border border-white/[0.06] mb-1.5 items-center justify-between text-[8px] font-mono text-[#8E8E8E] px-2 py-1 rounded-xl uppercase shrink-0 mx-auto"
                style={{ width: `${canvasWidthPx}px` }}
              >
                <span className="text-[#E8C468]/80">◄ -10"</span>
                <span className="text-[#FF8C66] font-bold">0" EDGE</span>
                <span className="text-[#DEDEDE] font-bold">{rollWidthInches}" PRINT SHEET</span>
                <span className="text-[#FF8C66] font-bold">{rollWidthInches}" EDGE</span>
                <span className="text-[#E8C468]/80">+10" ►</span>
              </div>

              <div
                ref={containerRef}
                className="relative border border-white/[0.08] rounded-2xl shadow-2xl bg-[#1E1E1E] shrink-0 mx-auto"
                style={{ width: `${canvasWidthPx}px`, height: `${canvasHeightPx}px` }}
              >
                <canvas
                  ref={canvasRef}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  onDoubleClick={() => {
                    if (singleSelectedItem && inlineQuickInputRef.current) {
                      inlineQuickInputRef.current.focus();
                      inlineQuickInputRef.current.select();
                    }
                  }}
                  style={{
                    touchAction: touchMode === 'pan' ? 'pan-x pan-y' : 'none',
                    cursor: isSpacePanning ? 'grabbing' : isSpacePressed ? 'grab' : undefined,
                  }}
                  className="block absolute select-none"
                />
              </div>
            </div>

            {/* Dedicated Mobile Right-Side Vertical Scroll Bar (100% separate from canvas object editing) */}
            {(() => {
              const maxScrollV = Math.max(0, mobileScrollMetrics.scrollHeight - mobileScrollMetrics.clientHeight);
              const thumbRatioV = Math.min(1, mobileScrollMetrics.clientHeight / Math.max(1, mobileScrollMetrics.scrollHeight));
              const thumbHeightPctV = Math.max(12, Math.min(100, thumbRatioV * 100));
              const thumbTopPctV = maxScrollV > 0
                ? (mobileScrollMetrics.scrollTop / maxScrollV) * (100 - thumbHeightPctV)
                : 0;
              const currentInchPos = Math.max(
                0,
                Math.round(mobileScrollMetrics.scrollTop / Math.max(1, pixelsPerInch) - PASTEBOARD_MARGIN_Y)
              );

              return (
                <div
                  onPointerDown={handleVScrollPointerDown}
                  onPointerMove={handleVScrollPointerMove}
                  onPointerUp={handleVScrollPointerUp}
                  onPointerCancel={handleVScrollPointerUp}
                  style={{ touchAction: 'none' }}
                  className="lg:hidden w-8 sm:w-9 shrink-0 bg-[#1B1B1B] border border-white/[0.06] rounded-2xl relative select-none flex flex-col items-center py-1.5"
                  title={`Drag up/down to scroll the ${rollWidthInches}-inch print roll`}
                >
                  <span className="text-[8px] font-mono text-[#8E8E8E] pointer-events-none leading-none">
                    0"
                  </span>
                  <div ref={vTrackInnerRef} className="relative w-full flex-1 my-1.5">
                    <div
                      style={{
                        top: `${thumbTopPctV}%`,
                        height: `${thumbHeightPctV}%`,
                      }}
                      className={`absolute left-1 right-1 rounded-xl border transition-colors flex flex-col items-center justify-center gap-0.5 pointer-events-none ${
                        isDraggingVScroll
                          ? 'bg-[#F25623] border-white/40 shadow-md'
                          : 'bg-[#3D3D3D] border-white/[0.1]'
                      }`}
                    >
                      <span className="w-3 h-0.5 bg-[#DEDEDE] rounded-full" />
                      <span className="w-3 h-0.5 bg-[#DEDEDE] rounded-full" />
                      <span className="w-3 h-0.5 bg-[#DEDEDE] rounded-full" />
                      {isDraggingVScroll && (
                        <span className="absolute right-9 bg-[#F25623] text-white text-[10px] font-mono font-bold px-2 py-0.5 rounded-lg shadow whitespace-nowrap">
                          {currentInchPos}"
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="text-[8px] font-mono text-[#8E8E8E] pointer-events-none leading-none">
                    {Math.round(metrics.totalRollLengthInches || 24)}"
                  </span>
                </div>
              );
            })()}
          </div>

          {/* Dedicated Mobile Bottom Horizontal Scroll Bar (shown when zoomed wider than mobile frame) */}
          {mobileScrollMetrics.scrollWidth > mobileScrollMetrics.clientWidth + 6 && (() => {
            const maxScrollH = Math.max(1, mobileScrollMetrics.scrollWidth - mobileScrollMetrics.clientWidth);
            const thumbRatioH = Math.min(1, mobileScrollMetrics.clientWidth / Math.max(1, mobileScrollMetrics.scrollWidth));
            const thumbWidthPctH = Math.max(16, Math.min(100, thumbRatioH * 100));
            const thumbLeftPctH = (mobileScrollMetrics.scrollLeft / maxScrollH) * (100 - thumbWidthPctH);

            return (
              <div
                onPointerDown={handleHScrollPointerDown}
                onPointerMove={handleHScrollPointerMove}
                onPointerUp={handleHScrollPointerUp}
                onPointerCancel={handleHScrollPointerUp}
                style={{ touchAction: 'none' }}
                className="lg:hidden w-full h-6 mt-1.5 bg-[#1B1B1B] border border-white/[0.06] rounded-xl relative select-none flex items-center px-1.5"
                title="Drag left/right to pan horizontally"
              >
                <div ref={hTrackInnerRef} className="relative w-full h-full">
                  <div
                    style={{
                      left: `${thumbLeftPctH}%`,
                      width: `${thumbWidthPctH}%`,
                    }}
                    className={`absolute top-1 bottom-1 rounded-lg border pointer-events-none ${
                      isDraggingHScroll
                        ? 'bg-[#F25623] border-white/40'
                        : 'bg-[#3D3D3D] border-white/[0.1]'
                    }`}
                  />
                </div>
              </div>
            );
          })()}

          {/* Mobile Quick-Action Bar when items are selected (hidden on Desktop) */}
          {selectedItemIds.length > 0 && (() => {
            const currentMobileRot = currentSelectionRotation;
            return (
            <div className="lg:hidden sticky bottom-2 left-0 right-0 z-20 w-full mt-3 bg-[#222222]/95 backdrop-blur-md border border-[#F25623]/35 rounded-2xl p-2.5 shadow-2xl space-y-2">
              {/* Top Row inside Mobile Selection Panel: Undo, Redo, Rotate (+90°), Copy, Delete */}
              <div className="grid grid-cols-5 gap-1">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={historyIndex <= 0}
                  className={`px-1 py-1.5 rounded-xl text-[10px] font-bold flex items-center justify-center gap-1 border transition-all ${
                    historyIndex > 0
                      ? 'bg-[#2E2E2E] text-[#DEDEDE] border-white/[0.08] active:scale-95'
                      : 'bg-[#171717] text-[#555555] border-white/[0.04] opacity-45 cursor-not-allowed'
                  }`}
                  title="Undo"
                >
                  <Undo2 className="w-3 h-3 text-[#DEDEDE] shrink-0" strokeWidth={1.75} />
                  <span>Undo</span>
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={historyIndex >= history.length - 1}
                  className={`px-1 py-1.5 rounded-xl text-[10px] font-bold flex items-center justify-center gap-1 border transition-all ${
                    historyIndex < history.length - 1
                      ? 'bg-[#2E2E2E] text-[#DEDEDE] border-white/[0.08] active:scale-95'
                      : 'bg-[#171717] text-[#555555] border-white/[0.04] opacity-45 cursor-not-allowed'
                  }`}
                  title="Redo"
                >
                  <Redo2 className="w-3 h-3 text-[#DEDEDE] shrink-0" strokeWidth={1.75} />
                  <span>Redo</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleRotateSelectedBy(90)}
                  className="px-1 py-1.5 bg-[#2E2E2E] text-[#DEDEDE] border border-white/[0.08] rounded-xl text-[10px] font-bold flex items-center justify-center gap-1 active:scale-95"
                  title="Rotate +90° step (0° → 90° → 180° → 270°)"
                >
                  <RotateCw className="w-3 h-3 text-[#F25623] shrink-0" strokeWidth={1.75} />
                  <span>+90°</span>
                </button>
                <button
                  type="button"
                  onClick={handleDuplicateSelected}
                  title="Duplicate selected item(s)"
                  className="px-1 py-1.5 bg-[#2E2E2E] text-[#DEDEDE] border border-white/[0.08] rounded-xl text-[10px] font-bold flex items-center justify-center gap-1 active:scale-95"
                >
                  <Copy className="w-3 h-3 text-[#7CD4A0] shrink-0" strokeWidth={1.75} />
                  <span>Copy</span>
                </button>
                <button
                  type="button"
                  onClick={handleDeleteSelected}
                  title="Delete selected item(s)"
                  className="px-1 py-1.5 bg-[#EB5757]/15 text-[#F29B9B] border border-[#EB5757]/30 rounded-xl text-[10px] font-bold flex items-center justify-center gap-1 active:scale-95"
                >
                  <Trash2 className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                  <span>Del</span>
                </button>
              </div>

              {/* Second Row: Selection Count + Edit / Close */}
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
                <span className="text-[11px] font-mono font-bold text-[#DEDEDE] bg-[#353535] px-2.5 py-0.5 rounded-lg border border-white/[0.08]">
                  {selectedItemIds.length} SELECTED
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setIsRightPanelOpen(true);
                      setActiveSideTab('inspector');
                      requestAnimationFrame(() => {
                        inspectorSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      });
                    }}
                    className="px-3 py-1 bg-[#F25623] text-white rounded-xl text-[11px] font-semibold"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedItemIds([])}
                    className="p-1.5 bg-[#2E2E2E] text-[#9E9E9E] border border-white/[0.08] rounded-xl"
                    title="Deselect"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              </div>

              {/* Direct Mobile Text Edit Input (when 1 item is selected) */}
              {singleSelectedItem && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleCommitInlineTextEdit();
                  }}
                  className="flex items-center gap-1.5 pt-1 border-t border-white/[0.06]"
                >
                  <Type className="w-3.5 h-3.5 text-[#F25623] shrink-0" strokeWidth={1.75} />
                  <input
                    type="text"
                    value={inlineEditText}
                    onPointerDown={(e) => e.stopPropagation()}
                    onChange={(e) => setInlineEditText(e.target.value.toUpperCase())}
                    onBlur={() => {
                      if (skipNextBlurCommitRef.current) {
                        skipNextBlurCommitRef.current = false;
                        return;
                      }
                      handleCommitInlineTextEdit();
                    }}
                    placeholder={singleSelectedItem.itemType === 'name' ? 'Edit name...' : 'Edit number...'}
                    className="flex-1 min-w-0 bg-[#171717] text-[#DEDEDE] font-mono font-bold text-xs px-2.5 py-1.5 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none uppercase"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 bg-[#F25623] text-white font-mono font-bold text-[11px] uppercase rounded-xl shrink-0 active:scale-95"
                  >
                    Apply
                  </button>
                </form>
              )}

              {/* Mobile Quick Angle Controls (0° to 360° presets + touch slider) */}
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.06]">
                <div className="flex items-center gap-1 shrink-0">
                  <span className="text-[10px] font-mono text-[#9E9E9E] font-bold mr-0.5 min-w-[28px]">
                    {currentMobileRot}°
                  </span>
                  {[0, 90, 180].map((angle) => (
                    <button
                      key={angle}
                      type="button"
                      onClick={() => handleSetSelectedRotation(angle)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold border transition-all active:scale-95 ${
                        currentMobileRot % 360 === angle
                          ? 'bg-[#F25623] text-white border-[#F25623] shadow-sm'
                          : 'bg-[#2E2E2E] text-[#DEDEDE] border-white/[0.08]'
                      }`}
                    >
                      {angle}°
                    </button>
                  ))}
                </div>
                <input
                  type="range"
                  min={0}
                  max={360}
                  step={1}
                  value={currentMobileRot}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    handleRotationSliderStart();
                  }}
                  onTouchStart={(e) => {
                    e.stopPropagation();
                    handleRotationSliderStart();
                  }}
                  onKeyDown={() => handleRotationSliderStart()}
                  onChange={(e) => handleRotationSliderChange(parseInt(e.target.value, 10) || 0)}
                  onPointerUp={handleRotationSliderCommit}
                  onPointerCancel={handleRotationSliderCommit}
                  onTouchEnd={handleRotationSliderCommit}
                  onKeyUp={handleRotationSliderCommit}
                  onBlur={handleRotationSliderCommit}
                  className="flex-1 min-w-[90px] accent-[#F25623] cursor-pointer touch-none"
                  aria-label="Mobile Angle Rotation"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.06] flex-wrap">
                {/* Finger Fine Nudge D-Pad */}
                <div className="flex items-center space-x-1">
                  <span className="text-[10px] font-mono text-[#8E8E8E] mr-1">Nudge:</span>
                  <button type="button" onClick={() => handleGroupNudge(-0.1, 0)} title="Nudge Left 0.1 inch" className="p-1.5 bg-[#2E2E2E] border border-white/[0.08] rounded-lg text-[#DEDEDE] active:bg-[#404040]"><ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} /></button>
                  <button type="button" onClick={() => handleGroupNudge(0, -0.1)} title="Nudge Up 0.1 inch" className="p-1.5 bg-[#2E2E2E] border border-white/[0.08] rounded-lg text-[#DEDEDE] active:bg-[#404040]"><ArrowUp className="w-3.5 h-3.5" strokeWidth={1.75} /></button>
                  <button type="button" onClick={() => handleGroupNudge(0, 0.1)} title="Nudge Down 0.1 inch" className="p-1.5 bg-[#2E2E2E] border border-white/[0.08] rounded-lg text-[#DEDEDE] active:bg-[#404040]"><ArrowDown className="w-3.5 h-3.5" strokeWidth={1.75} /></button>
                  <button type="button" onClick={() => handleGroupNudge(0.1, 0)} title="Nudge Right 0.1 inch" className="p-1.5 bg-[#2E2E2E] border border-white/[0.08] rounded-lg text-[#DEDEDE] active:bg-[#404040]"><ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} /></button>
                </div>

                {/* Contextual Ungroup / Split / Merge */}
                <div className="flex items-center gap-1.5">
                  {singleSelectedItem && singleSelectedItem.itemType === 'name' && tokenizeNameCharacters(singleSelectedItem.customerName || '').filter((t) => t !== ' ').length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleUngroupSelectedName(singleSelectedItem)}
                      className="px-2.5 py-1 bg-[#E2B93B]/15 text-[#E8C468] border border-[#E2B93B]/35 rounded-xl text-[11px] font-semibold flex items-center gap-1"
                    >
                      <Unlink className="w-3 h-3" strokeWidth={1.75} />
                      <span>Ungroup</span>
                    </button>
                  )}
                  {singleSelectedItem && singleSelectedItem.itemType === 'number' && singleSelectedItem.number.replace(/\D/g, '').length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleSplitSelectedDigits(singleSelectedItem)}
                      className="px-2.5 py-1 bg-[#E2B93B]/15 text-[#E8C468] border border-[#E2B93B]/35 rounded-xl text-[11px] font-semibold flex items-center gap-1"
                    >
                      <Split className="w-3 h-3" strokeWidth={1.75} />
                      <span>Split Digits</span>
                    </button>
                  )}
                  {selectedItems.length >= 2 && selectedItems.every((i) => i.itemType === 'name') && (
                    <button
                      type="button"
                      onClick={handleMergeSelectedNames}
                      className="px-2.5 py-1 bg-[#6FCF97]/15 text-[#7CD4A0] border border-[#6FCF97]/35 rounded-xl text-[11px] font-semibold flex items-center gap-1"
                    >
                      <Link className="w-3 h-3" strokeWidth={1.75} />
                      <span>Merge</span>
                    </button>
                  )}
                  {selectedItems.length >= 2 && selectedItems.every((i) => i.itemType === 'number') && (
                    <button
                      type="button"
                      onClick={handleMergeSelectedDigits}
                      className="px-2.5 py-1 bg-[#6FCF97]/15 text-[#7CD4A0] border border-[#6FCF97]/35 rounded-xl text-[11px] font-semibold flex items-center gap-1"
                    >
                      <Link className="w-3 h-3" strokeWidth={1.75} />
                      <span>Merge #</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
            );
          })()}

          {!isFullScreen && (
            <div className="hidden lg:block text-xs text-[#9E9E9E] mt-2 font-mono bg-[#1B1B1B] px-3 py-1.5 rounded-xl border border-white/[0.06]">
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[10px]">
                <span className="flex items-center gap-1 text-[#DEDEDE]">
                  <kbd className="px-1.5 py-0.5 bg-[#2A2A2A] border border-white/[0.08] rounded-md text-[#DEDEDE] font-semibold">Ctrl/Alt + Scroll</kbd>
                  <span className="text-[#9E9E9E]">Cursor Zoom</span>
                </span>
                <span className="flex items-center gap-1 text-[#DEDEDE]">
                  <kbd className="px-1.5 py-0.5 bg-[#2A2A2A] border border-white/[0.08] rounded-md text-[#DEDEDE] font-semibold">Space + Drag</kbd>
                  <span className="text-[#9E9E9E]">Pan</span>
                </span>
                <span className="flex items-center gap-1 text-[#DEDEDE]">
                  <kbd className="px-1.5 py-0.5 bg-[#2A2A2A] border border-white/[0.08] rounded-md text-[#DEDEDE] font-semibold">Ctrl+0</kbd>
                  <span className="text-[#9E9E9E]">Fit</span>
                </span>
                <span className="flex items-center gap-1 text-[#DEDEDE]">
                  <kbd className="px-1.5 py-0.5 bg-[#2A2A2A] border border-white/[0.08] rounded-md text-[#DEDEDE] font-semibold">Ctrl+Z / ⇧Z</kbd>
                  <span className="text-[#9E9E9E]">Undo/Redo</span>
                </span>
                <span className="flex items-center gap-1 text-[#DEDEDE]">
                  <kbd className="px-1.5 py-0.5 bg-[#2A2A2A] border border-white/[0.08] rounded-md text-[#E8C468] font-semibold">Shift+Drag</kbd>
                  <span className="text-[#9E9E9E]">Axis Lock</span>
                </span>
                <span className="flex items-center gap-1 text-[#DEDEDE]">
                  <kbd className="px-1.5 py-0.5 bg-[#2A2A2A] border border-white/[0.08] rounded-md text-[#E8C468] font-semibold">↑↓←→</kbd>
                  <span className="text-[#9E9E9E]">Nudge</span>
                </span>
                <span className="flex items-center gap-1 text-[#DEDEDE]">
                  <kbd className="px-1.5 py-0.5 bg-[#2A2A2A] border border-white/[0.08] rounded-md text-[#FF8C66] font-semibold">Del</kbd>
                  <span className="text-[#9E9E9E]">Delete</span>
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Selected Item Inspector Panel - Narrow Collapsible Right Panel */}
        {isRightPanelOpen && (
        <div
          ref={inspectorSectionRef}
          className={
            isFullScreen
              ? 'w-full lg:w-[300px] xl:w-[325px] shrink-0 space-y-3 max-lg:max-h-[42vh] lg:h-full overflow-y-auto pr-0.5'
              : 'w-full lg:w-[300px] xl:w-[325px] shrink-0 space-y-3 lg:sticky lg:top-2 lg:self-start lg:max-h-[calc(100vh-110px)] lg:overflow-y-auto pr-0.5'
          }
        >
          {/* Undo / Redo Controls above Inspector & Modification Log (hidden on mobile when selection panel already hosts them) */}
          <div
            className={`${
              selectedItemIds.length > 0 ? 'hidden lg:grid' : 'grid'
            } grid-cols-2 gap-1.5 bento-card p-1.5`}
          >
            <button
              type="button"
              onClick={handleUndo}
              disabled={historyIndex <= 0}
              className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-mono font-semibold transition-all ${
                historyIndex > 0
                  ? 'bg-[#353535] text-[#DEDEDE] hover:text-white hover:bg-[#444444] border border-white/[0.08] active:scale-95 cursor-pointer'
                  : 'bg-[#1B1B1B] text-[#555555] border border-white/[0.04] opacity-45 cursor-not-allowed'
              }`}
              title="Undo (Ctrl+Z / Cmd+Z)"
            >
              <Undo2 className="w-3.5 h-3.5 text-[#DEDEDE] shrink-0" strokeWidth={1.75} />
              <span>Undo</span>
              <kbd className="hidden sm:inline-block text-[9px] px-1 py-0.2 bg-[#171717] border border-white/[0.08] rounded text-[#9E9E9E]">
                Ctrl+Z
              </kbd>
            </button>

            <button
              type="button"
              onClick={handleRedo}
              disabled={historyIndex >= history.length - 1}
              className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-mono font-semibold transition-all ${
                historyIndex < history.length - 1
                  ? 'bg-[#353535] text-[#DEDEDE] hover:text-white hover:bg-[#444444] border border-white/[0.08] active:scale-95 cursor-pointer'
                  : 'bg-[#1B1B1B] text-[#555555] border border-white/[0.04] opacity-45 cursor-not-allowed'
              }`}
              title="Redo (Ctrl+Shift+Z / Ctrl+Y / Cmd+Shift+Z)"
            >
              <Redo2 className="w-3.5 h-3.5 text-[#DEDEDE] shrink-0" strokeWidth={1.75} />
              <span>Redo</span>
              <kbd className="hidden sm:inline-block text-[9px] px-1 py-0.2 bg-[#171717] border border-white/[0.08] rounded text-[#9E9E9E]">
                Ctrl+⇧+Z
              </kbd>
            </button>
          </div>

          {/* Side Panel Tab Selector */}
          <div className="flex items-center gap-1 bento-card p-1.5">
            <button
              type="button"
              onClick={() => setActiveSideTab('inspector')}
              title="Inspect and edit selected canvas elements"
              className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-semibold font-mono flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                activeSideTab === 'inspector'
                  ? 'bg-[#F25623] text-white shadow-sm'
                  : 'text-[#9E9E9E] hover:text-[#DEDEDE]'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Inspector</span>
              {selectedItemIds.length > 0 && (
                <span className={`text-[9px] px-1.5 py-0.2 rounded-full font-bold ${
                  activeSideTab === 'inspector' ? 'bg-black/25 text-white' : 'bg-[#171717] text-[#DEDEDE]'
                }`}>
                  {selectedItemIds.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveSideTab('tracker')}
              title="View split digits & smart gap-fill log"
              className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-semibold font-mono flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                activeSideTab === 'tracker'
                  ? 'bg-[#E2B93B] text-[#171717] font-bold shadow-sm'
                  : 'text-[#9E9E9E] hover:text-[#E8C468]'
              }`}
            >
              <Split className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Modification Log</span>
              {modificationLogs.length > 0 && (
                <span className={`text-[9px] px-1.5 py-0.2 rounded-full font-bold ${
                  activeSideTab === 'tracker' ? 'bg-[#171717] text-[#E8C468]' : 'bg-[#E2B93B]/20 text-[#E8C468]'
                }`}>
                  {modificationLogs.length}
                </span>
              )}
            </button>
          </div>

          {activeSideTab === 'tracker' ? (
            /* Modification Tracker Log Panel */
            <ModificationTrackerPanel
              modificationLogs={modificationLogs}
              canvasItems={canvasItems}
              selectedItemIds={selectedItemIds}
              onSelectItems={handleLocateOnCanvas}
              onMergeDigits={handleMergeFromLog}
              onUnbundleNumber={handleSplitSelectedDigits}
              layoutSettings={layoutSettings}
              onChangeLayoutSettings={(newSettings) => {
                setLayoutSettings(newSettings);
                if (orders.length > 0) {
                  const result = generateAutoNestingLayout(orders, newSettings);
                  setCanvasItems(result.items);
                  setMetrics(result.metrics);
                  setModificationLogs(result.modificationLogs || []);
                }
              }}
              onRePack={handleRePack}
            />
          ) : (
            /* Item Controls Card */
            <div className="bento-card p-5">
            <h3 className="text-xs font-bold text-[#DEDEDE] flex items-center justify-between mb-4 border-b border-white/[0.06] pb-3">
              <span className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-[#F25623]" strokeWidth={1.75} />
                <span>Element Inspector</span>
              </span>
              {selectedItemIds.length > 0 ? (
                <span className="text-[10px] font-mono px-2 py-0.5 bg-[#F25623]/15 text-[#FF8C66] border border-[#F25623]/30 rounded-lg font-bold">
                  {selectedItemIds.length} SELECTED
                </span>
              ) : (
                <button
                  type="button"
                  onClick={openAddModal}
                  title="Add Name or Number onto Sheet"
                  className="text-[10px] font-mono px-2.5 py-1 bg-[#353535] hover:bg-[#464646] border border-[#6FCF97]/30 text-[#DEDEDE] rounded-xl font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3 text-[#7CD4A0]" strokeWidth={1.75} />
                  <span>Add</span>
                </button>
              )}
            </h3>

            {singleSelectedItem ? (
              /* Single Selection Controls */
              <div className="space-y-4">
                <div className="bento-well p-3 space-y-2">
                  <div className="flex items-center justify-between text-[10px] text-[#9E9E9E] uppercase font-mono">
                    <span>Edit Text Content:</span>
                    {singleSelectedItem.isChestNumber && (
                      <span className="text-[9px] font-mono font-semibold px-2 py-0.5 bg-[#6FCF97]/12 text-[#7CD4A0] border border-[#6FCF97]/25 rounded-lg flex items-center gap-1">
                        <Shirt className="w-2.5 h-2.5" strokeWidth={1.75} />
                        <span>CHEST NUMBER (FRONT)</span>
                      </span>
                    )}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleCommitInlineTextEdit();
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={inlineEditText}
                      onChange={(e) => setInlineEditText(e.target.value.toUpperCase())}
                      onBlur={() => {
                        if (skipNextBlurCommitRef.current) {
                          skipNextBlurCommitRef.current = false;
                          return;
                        }
                        handleCommitInlineTextEdit();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          skipNextBlurCommitRef.current = true;
                          setInlineEditText(
                            singleSelectedItem.itemType === 'name'
                              ? singleSelectedItem.customerName || ''
                              : singleSelectedItem.number || ''
                          );
                          (e.target as HTMLInputElement).blur();
                        }
                      }}
                      placeholder={singleSelectedItem.itemType === 'name' ? 'Name...' : 'Number...'}
                      className="flex-1 min-w-0 bg-[#242424] text-[#DEDEDE] text-sm font-bold tracking-wide uppercase px-2.5 py-1.5 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 bg-[#F25623] hover:bg-[#E04A19] text-white font-mono font-bold text-[11px] uppercase rounded-xl transition-colors cursor-pointer shrink-0"
                    >
                      Save
                    </button>
                  </form>
                  <div className="text-xs text-[#9E9E9E] font-mono flex items-center justify-between">
                    <span>Design Code: <strong className="text-[#DEDEDE]">{singleSelectedItem.designCode}</strong></span>
                    {singleSelectedItem.isChestNumber && (
                      <span className="text-[#7CD4A0] font-semibold">Front Chest</span>
                    )}
                  </div>
                </div>

                {/* Free Angle Rotation Controls */}
                <div className="bento-well p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-[#9E9E9E] uppercase text-[10px] font-bold">Free Angle Rotation:</span>
                    <strong className="text-[#FF8C66]">{currentSelectionRotation}°</strong>
                  </div>

                  <input
                    type="range"
                    min="0"
                    max="360"
                    step="1"
                    value={currentSelectionRotation}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      handleRotationSliderStart();
                    }}
                    onTouchStart={(e) => {
                      e.stopPropagation();
                      handleRotationSliderStart();
                    }}
                    onKeyDown={() => handleRotationSliderStart()}
                    onChange={(e) => handleRotationSliderChange(parseInt(e.target.value, 10) || 0)}
                    onPointerUp={handleRotationSliderCommit}
                    onPointerCancel={handleRotationSliderCommit}
                    onTouchEnd={handleRotationSliderCommit}
                    onKeyUp={handleRotationSliderCommit}
                    onBlur={handleRotationSliderCommit}
                    className="w-full accent-[#F25623] cursor-pointer"
                    aria-label="Free Angle Rotation"
                  />

                  <div className="grid grid-cols-4 gap-1.5 pt-1">
                    {[0, 90, 180, 270].map((angle) => (
                      <button
                        type="button"
                        key={angle}
                        onClick={() => handleSetSelectedRotation(angle)}
                        className={`py-1 text-[10px] font-mono font-bold rounded-lg border cursor-pointer transition-colors ${
                          currentSelectionRotation % 360 === angle
                            ? 'bg-[#F25623] text-white border-[#F25623]'
                            : 'bg-[#242424] text-[#9E9E9E] border-white/[0.06] hover:text-[#DEDEDE]'
                        }`}
                      >
                        {angle}°
                      </button>
                    ))}
                  </div>
                </div>

                {/* Align to Sheet (Single Object Alignment) */}
                {renderAlignPalette()}

                {/* Name Ungroup Control (Straight & Curved Names) */}
                {singleSelectedItem.itemType === 'name' &&
                  tokenizeNameCharacters(singleSelectedItem.customerName || '').filter((t) => t !== ' ').length > 1 && (
                    <div className="bento-well border-white/[0.08] p-3 space-y-2">
                      <div className="flex items-center gap-2 text-[#DEDEDE] text-xs font-bold font-mono">
                        <Unlink className="w-4 h-4 text-[#F25623]" strokeWidth={1.75} />
                        <span>Name Ungrouping</span>
                      </div>
                      <p className="text-[10px] text-[#9E9E9E] font-mono">
                        Ungroup "{singleSelectedItem.customerName}" into independent letters so each character can be moved, resized, or rotated individually.
                      </p>
                      <button
                        type="button"
                        onClick={() => handleUngroupSelectedName(singleSelectedItem)}
                        className="w-full py-2 bg-[#353535] hover:bg-[#4D4D4D] text-[#DEDEDE] text-xs font-semibold font-mono rounded-xl border border-white/[0.08] flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                      >
                        <Unlink className="w-3.5 h-3.5 text-[#F25623]" strokeWidth={1.75} />
                        <span>Ungroup Name into Letters</span>
                      </button>
                    </div>
                  )}

                {/* Digit Splitting Control for Multi-Digit Numbers */}
                {singleSelectedItem.itemType === 'number' && singleSelectedItem.number.replace(/\D/g, '').length > 1 && (
                  <div className="bg-[#E2B93B]/10 border border-[#E2B93B]/25 p-3 rounded-2xl space-y-2">
                    <div className="flex items-center gap-2 text-[#E8C468] text-xs font-bold font-mono">
                      <Split className="w-4 h-4" strokeWidth={1.75} />
                      <span>Multi-Digit Number Optimization</span>
                    </div>
                    <p className="text-[10px] text-[#DEDEDE]/75 font-mono">
                      Split "{singleSelectedItem.number}" into independent movable digits to fill narrow DTF gaps and minimize film waste.
                    </p>
                    <button
                      type="button"
                      onClick={() => handleSplitSelectedDigits()}
                      className="w-full py-2 bg-[#E2B93B] hover:bg-[#EAC554] text-[#171717] text-xs font-bold font-mono rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                    >
                      <Split className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>Split into Single Digits</span>
                    </button>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleDuplicateSelected}
                    title="Duplicate selected item"
                    className="flex items-center justify-center gap-1.5 p-2.5 bg-[#222222] hover:bg-[#353535] border border-white/[0.06] rounded-xl text-[#DEDEDE] text-xs font-semibold transition-all cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-[#7CD4A0]" strokeWidth={1.75} />
                    <span className="text-[10px] uppercase font-mono">Duplicate</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDeleteSelected}
                    title="Delete selected item"
                    className="flex items-center justify-center gap-1.5 p-2.5 bg-[#222222] hover:bg-[#EB5757]/15 border border-white/[0.06] hover:border-[#EB5757]/35 rounded-xl text-[#DEDEDE] hover:text-[#F29B9B] text-xs font-semibold transition-all cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-[#EB5757]" strokeWidth={1.75} />
                    <span className="text-[10px] uppercase font-mono">Delete</span>
                  </button>
                </div>

                {/* Generate Small Chest Number Button for Back Numbers */}
                {singleSelectedItem.itemType === 'number' && !singleSelectedItem.isChestNumber && (
                  <button
                    type="button"
                    onClick={() => handleGenerateChestNumberForSelected()}
                    className="w-full py-2.5 px-3 bg-[#6FCF97]/12 hover:bg-[#6FCF97]/20 border border-[#6FCF97]/30 text-[#7CD4A0] hover:text-[#98E2B7] rounded-xl text-xs font-semibold font-mono flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <Shirt className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>Create Front Chest Number ({(singleSelectedItem.preset?.smallChestNumberHeightInches || 3.0).toFixed(1)}″)</span>
                  </button>
                )}

                {/* Manual Position Controls */}
                <div className="grid grid-cols-2 gap-3 bento-well p-3 font-mono text-xs">
                  <div>
                    <label className="text-[#8E8E8E] text-[10px] uppercase block mb-1">X Pos (Inches):</label>
                    <input
                      type="number"
                      step="0.1"
                      value={singleSelectedItem.x}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value) || 0;
                        applyCanvasItemsWithHistory((prev) =>
                          prev.map((i) => (i.id === singleSelectedItem.id ? { ...i, x: val } : i))
                        );
                      }}
                      className="w-full bg-[#242424] text-[#DEDEDE] px-2.5 py-1.5 rounded-xl border border-white/[0.08] focus:border-[#F25623]/60 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="text-[#8E8E8E] text-[10px] uppercase block mb-1">Y Pos (Inches):</label>
                    <input
                      type="number"
                      step="0.1"
                      value={singleSelectedItem.y}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value) || 0;
                        applyCanvasItemsWithHistory((prev) =>
                          prev.map((i) => (i.id === singleSelectedItem.id ? { ...i, y: val } : i))
                        );
                      }}
                      className="w-full bg-[#242424] text-[#DEDEDE] px-2.5 py-1.5 rounded-xl border border-white/[0.08] focus:border-[#F25623]/60 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="text-[#8E8E8E] text-[10px] uppercase block mb-1">
                      {singleSelectedItem.itemType === 'name' ? 'Name Width (In):' : singleSelectedItem.itemType === 'number' ? 'Num Width (In):' : 'Width (In):'}
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      value={singleSelectedItem.width}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        if (!Number.isFinite(val) || val <= 0) return;
                        applyCanvasItemsWithHistory((prev) =>
                          prev.map((i) => (i.id === singleSelectedItem.id ? { ...i, width: val } : i))
                        );
                      }}
                      className="w-full bg-[#242424] text-[#DEDEDE] px-2.5 py-1.5 rounded-xl border border-white/[0.08] focus:border-[#F25623]/60 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="text-[#8E8E8E] text-[10px] uppercase block mb-1">
                      {singleSelectedItem.itemType === 'name' ? 'Name Height (In):' : singleSelectedItem.itemType === 'number' ? 'Num Height (In):' : 'Height (In):'}
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      value={singleSelectedItem.height}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        if (!Number.isFinite(val) || val <= 0) return;
                        applyCanvasItemsWithHistory((prev) =>
                          prev.map((i) => {
                            if (i.id !== singleSelectedItem.id) return i;
                            const updatedCapH =
                              typeof i.letterCapHeightInches === 'number' && i.height > 0
                                ? parseFloat(((i.letterCapHeightInches * val) / i.height).toFixed(2))
                                : i.letterCapHeightInches;
                            return { ...i, height: val, letterCapHeightInches: updatedCapH };
                          })
                        );
                      }}
                      className="w-full bg-[#242424] text-[#DEDEDE] px-2.5 py-1.5 rounded-xl border border-white/[0.08] focus:border-[#F25623]/60 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            ) : selectedItemIds.length > 1 ? (
              /* Multi Selection Batch Tools */
              <div className="space-y-4 font-mono text-xs">
                {/* Adobe Alignment Palette (Selection & Sheet) */}
                {renderAlignPalette()}

                {/* Spacing Distribution */}
                <div className="bento-well p-3 space-y-2">
                  <span className="text-[#9E9E9E] text-[10px] uppercase font-bold block">
                    Distribute Equal Spacing:
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleDistribute('horizontal')}
                      className="p-2 bg-[#252525] hover:bg-[#383838] border border-white/[0.06] rounded-xl text-[10px] font-bold text-[#DEDEDE] uppercase cursor-pointer"
                    >
                      Horizontally
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDistribute('vertical')}
                      className="p-2 bg-[#252525] hover:bg-[#383838] border border-white/[0.06] rounded-xl text-[10px] font-bold text-[#DEDEDE] uppercase cursor-pointer"
                    >
                      Vertically
                    </button>
                  </div>
                </div>

                {/* Unified Group Nudge & Scale Controls */}
                <div className="bento-well p-3 space-y-3">
                  <span className="text-[#9E9E9E] text-[10px] uppercase font-bold block">
                    Unified Group Position &amp; Nudge:
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleGroupNudge(0, -0.1)}
                      className="py-1.5 bg-[#252525] hover:bg-[#383838] border border-white/[0.06] rounded-lg text-[10px] font-bold text-[#DEDEDE] cursor-pointer"
                    >
                      ↑ 0.1"
                    </button>
                    <button
                      type="button"
                      onClick={() => handleGroupNudge(0, 0.1)}
                      className="py-1.5 bg-[#252525] hover:bg-[#383838] border border-white/[0.06] rounded-lg text-[10px] font-bold text-[#DEDEDE] cursor-pointer"
                    >
                      ↓ 0.1"
                    </button>
                    <button
                      type="button"
                      onClick={() => handleGroupNudge(-0.1, 0)}
                      className="py-1.5 bg-[#252525] hover:bg-[#383838] border border-white/[0.06] rounded-lg text-[10px] font-bold text-[#DEDEDE] cursor-pointer"
                    >
                      ← 0.1"
                    </button>
                    <button
                      type="button"
                      onClick={() => handleGroupNudge(0.1, 0)}
                      className="py-1.5 bg-[#252525] hover:bg-[#383838] border border-white/[0.06] rounded-lg text-[10px] font-bold text-[#DEDEDE] cursor-pointer"
                    >
                      → 0.1"
                    </button>
                  </div>

                  {/* Independent Width & Height Group Scaling */}
                  <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                    <span className="text-[#DEDEDE] text-[10px] uppercase font-bold block">
                      Independent Group Scaling:
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="bg-[#242424] p-2 rounded-xl border border-white/[0.06] space-y-1">
                        <span className="text-[#9E9E9E] text-[9px] uppercase font-bold block">Group Width Only:</span>
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            onClick={() => handleGroupScaleWidth(0.95)}
                            className="py-1 bg-[#171717] hover:bg-[#353535] border border-white/[0.06] rounded-lg text-[10px] font-bold text-[#DEDEDE] cursor-pointer"
                          >
                            W -5%
                          </button>
                          <button
                            type="button"
                            onClick={() => handleGroupScaleWidth(1.05)}
                            className="py-1 bg-[#171717] hover:bg-[#353535] border border-white/[0.06] rounded-lg text-[10px] font-bold text-[#DEDEDE] cursor-pointer"
                          >
                            W +5%
                          </button>
                        </div>
                      </div>

                      <div className="bg-[#242424] p-2 rounded-xl border border-white/[0.06] space-y-1">
                        <span className="text-[#9E9E9E] text-[9px] uppercase font-bold block">Group Height Only:</span>
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            onClick={() => handleGroupScaleHeight(0.95)}
                            className="py-1 bg-[#171717] hover:bg-[#353535] border border-white/[0.06] rounded-lg text-[10px] font-bold text-[#DEDEDE] cursor-pointer"
                          >
                            H -5%
                          </button>
                          <button
                            type="button"
                            onClick={() => handleGroupScaleHeight(1.05)}
                            className="py-1 bg-[#171717] hover:bg-[#353535] border border-white/[0.06] rounded-lg text-[10px] font-bold text-[#DEDEDE] cursor-pointer"
                          >
                            H +5%
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleGroupScale(0.95)}
                        className="py-1.5 bg-[#242424] hover:bg-[#353535] border border-white/[0.06] rounded-xl text-[10px] font-bold text-[#E8C468] cursor-pointer"
                      >
                        Uniform Scale (-5%)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleGroupScale(1.05)}
                        className="py-1.5 bg-[#242424] hover:bg-[#353535] border border-white/[0.06] rounded-xl text-[10px] font-bold text-[#E8C468] cursor-pointer"
                      >
                        Uniform Scale (+5%)
                      </button>
                    </div>
                  </div>

                  {/* Batch Set Exact Dimensions */}
                  <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                    <span className="text-[#9E9E9E] text-[10px] uppercase font-bold block">
                      Batch Dimension Inputs:
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[#8E8E8E] text-[9px] uppercase block mb-1">Set Width (All):</label>
                        <div className="flex space-x-1">
                          <input
                            type="number"
                            step="0.25"
                            placeholder='14.0"'
                            id="batch-width-input"
                            className="w-full bg-[#242424] text-[#DEDEDE] px-2.5 py-1.5 rounded-xl border border-white/[0.08] text-xs focus:border-[#F25623]/60 focus:outline-none"
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                const val = parseFloat((e.target as HTMLInputElement).value);
                                if (!isNaN(val)) handleBatchSetWidth(val);
                              }
                            }}
                          />
                        </div>
                      </div>
                      <div>
                        <label className="text-[#8E8E8E] text-[9px] uppercase block mb-1">Set Height (All):</label>
                        <div className="flex space-x-1">
                          <input
                            type="number"
                            step="0.25"
                            placeholder='2.5"'
                            id="batch-height-input"
                            className="w-full bg-[#242424] text-[#DEDEDE] px-2.5 py-1.5 rounded-xl border border-white/[0.08] text-xs focus:border-[#F25623]/60 focus:outline-none"
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                const val = parseFloat((e.target as HTMLInputElement).value);
                                if (!isNaN(val)) handleBatchSetHeight(val);
                              }
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Batch Digit & Name Optimization (Split / Ungroup / Merge) */}
                {(() => {
                  const selItems = canvasItems.filter((i) => selectedItemIds.includes(i.id));
                  const multiDigitNumbers = selItems.filter((i) => i.itemType === 'number' && i.number.replace(/\D/g, '').length > 1);
                  const selectedNumbers = selItems.filter((i) => i.itemType === 'number');
                  const multiCharNames = selItems.filter(
                    (i) => i.itemType === 'name' && tokenizeNameCharacters(i.customerName || '').filter((t) => t !== ' ').length > 1
                  );
                  const selectedNames = selItems.filter((i) => i.itemType === 'name');

                  if (
                    multiDigitNumbers.length === 0 &&
                    selectedNumbers.length < 2 &&
                    multiCharNames.length === 0 &&
                    selectedNames.length < 2
                  ) {
                    return null;
                  }

                  return (
                    <div className="space-y-3">
                      {(multiCharNames.length > 0 || selectedNames.length >= 2) && (
                        <div className="bento-well border-white/[0.08] p-3 space-y-2">
                          <div className="flex items-center gap-2 text-[#DEDEDE] text-xs font-bold font-mono">
                            <Unlink className="w-4 h-4 text-[#F25623]" strokeWidth={1.75} />
                            <span>Name Ungrouping &amp; Grouping</span>
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            {multiCharNames.length > 0 && (
                              <button
                                type="button"
                                onClick={() => handleUngroupSelectedName()}
                                className="py-1.5 px-2 bg-[#353535] hover:bg-[#4D4D4D] text-[#DEDEDE] text-[10px] font-bold uppercase font-mono rounded-xl border border-white/[0.08] flex items-center justify-center gap-1 cursor-pointer"
                                title="Ungroup selected names into independent editable letters"
                              >
                                <Unlink className="w-3.5 h-3.5 text-[#F25623]" strokeWidth={1.75} />
                                <span>Ungroup ({multiCharNames.length})</span>
                              </button>
                            )}

                            {selectedNames.length >= 2 && (
                              <button
                                type="button"
                                onClick={handleMergeSelectedNames}
                                className="py-1.5 px-2 bg-[#6FCF97]/20 hover:bg-[#6FCF97]/30 text-[#98E2B7] text-[10px] font-bold uppercase font-mono rounded-xl border border-[#6FCF97]/35 flex items-center justify-center gap-1 cursor-pointer"
                                title="Merge selected letters/parts left-to-right into a single grouped name"
                              >
                                <Link className="w-3.5 h-3.5" strokeWidth={1.75} />
                                <span>Group Name ({selectedNames.length})</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {(multiDigitNumbers.length > 0 || selectedNumbers.length >= 2) && (
                        <div className="bg-[#E2B93B]/10 border border-[#E2B93B]/25 p-3 rounded-2xl space-y-2">
                          <div className="flex items-center gap-2 text-[#E8C468] text-xs font-bold font-mono">
                            <Split className="w-4 h-4" strokeWidth={1.75} />
                            <span>Digit Splitting &amp; Merging</span>
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            {multiDigitNumbers.length > 0 && (
                              <button
                                type="button"
                                onClick={() => handleSplitSelectedDigits()}
                                className="py-1.5 px-2 bg-[#E2B93B] hover:bg-[#EAC554] text-[#171717] text-[10px] font-bold uppercase font-mono rounded-xl flex items-center justify-center gap-1 cursor-pointer"
                                title="Split all selected multi-digit numbers into independent digits"
                              >
                                <Unlink className="w-3.5 h-3.5" strokeWidth={1.75} />
                                <span>Split Digits ({multiDigitNumbers.length})</span>
                              </button>
                            )}

                            {selectedNumbers.length >= 2 && (
                              <button
                                type="button"
                                onClick={handleMergeSelectedDigits}
                                className="py-1.5 px-2 bg-[#6FCF97]/20 hover:bg-[#6FCF97]/30 text-[#98E2B7] text-[10px] font-bold uppercase font-mono rounded-xl border border-[#6FCF97]/35 flex items-center justify-center gap-1 cursor-pointer"
                                title="Merge selected single digits left-to-right into a single number item"
                              >
                                <Link className="w-3.5 h-3.5" strokeWidth={1.75} />
                                <span>Merge Digits ({selectedNumbers.length})</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Batch Free Angle Rotation */}
                <div className="bento-well p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-[#9E9E9E] uppercase text-[10px] font-bold">
                      Free Angle Rotation:
                    </span>
                    <strong className="text-[#FF8C66]">{currentSelectionRotation}°</strong>
                  </div>

                  <input
                    type="range"
                    min="0"
                    max="360"
                    step="1"
                    value={currentSelectionRotation}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      handleRotationSliderStart();
                    }}
                    onTouchStart={(e) => {
                      e.stopPropagation();
                      handleRotationSliderStart();
                    }}
                    onKeyDown={() => handleRotationSliderStart()}
                    onChange={(e) => handleRotationSliderChange(parseInt(e.target.value, 10) || 0)}
                    onPointerUp={handleRotationSliderCommit}
                    onPointerCancel={handleRotationSliderCommit}
                    onTouchEnd={handleRotationSliderCommit}
                    onKeyUp={handleRotationSliderCommit}
                    onBlur={handleRotationSliderCommit}
                    className="w-full accent-[#F25623] cursor-pointer"
                    aria-label="Free Angle Rotation"
                  />

                  <div className="grid grid-cols-4 gap-1.5 pt-1">
                    {[0, 90, 180, 270].map((angle) => (
                      <button
                        type="button"
                        key={angle}
                        onClick={() => handleSetSelectedRotation(angle)}
                        className={`py-1 text-[10px] font-mono font-bold rounded-lg border cursor-pointer transition-colors ${
                          currentSelectionRotation % 360 === angle
                            ? 'bg-[#F25623] text-white border-[#F25623]'
                            : 'bg-[#242424] text-[#9E9E9E] border-white/[0.06] hover:text-[#DEDEDE]'
                        }`}
                      >
                        {angle}°
                      </button>
                    ))}
                  </div>
                </div>

                {/* Batch Actions */}
                <div className="grid grid-cols-2 gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleDuplicateSelected}
                    className="py-2.5 bg-[#222222] hover:bg-[#353535] border border-white/[0.06] rounded-xl text-[#7CD4A0] text-[10px] font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>Duplicate All</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDeleteSelected}
                    className="py-2.5 bg-[#222222] hover:bg-[#EB5757]/15 border border-white/[0.06] hover:border-[#EB5757]/35 rounded-xl text-[#F29B9B] text-[10px] font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>Delete All</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="bento-well p-6 sm:p-7 border-dashed border-white/[0.1] text-center space-y-4">
                <div>
                  <MousePointer className="w-8 h-8 text-[#666666] mx-auto mb-2" strokeWidth={1.75} />
                  <p className="text-xs text-[#DEDEDE] font-bold uppercase tracking-wider">No Element Selected</p>
                  <p className="text-[11px] text-[#8E8E8E] mt-1 font-mono">
                    Click or drag a selection marquee box over elements to inspect, move, or rotate.
                  </p>
                </div>

                <div className="pt-2 border-t border-white/[0.06]">
                  <button
                    type="button"
                    onClick={openAddModal}
                    className="w-full py-2.5 px-4 bg-[#353535] hover:bg-[#464646] border border-[#6FCF97]/35 text-[#DEDEDE] text-xs font-semibold rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-95"
                  >
                    <Plus className="w-4 h-4 text-[#7CD4A0]" strokeWidth={1.75} />
                    <span>Add Name / Number</span>
                  </button>
                </div>
              </div>
            )}
          </div>
          )}

          {/* Roll Print Metrics Dashboard */}
          {(() => {
            const activeCostRateTk = getRatePer39InchesTk(layoutSettings.costPer39InchesTk);
            const perInchRateTk = (activeCostRateTk / 39).toFixed(2);
            const activeEstimatedCostTk = calculateRollCostTk(metrics.totalRollLengthInches || 0, activeCostRateTk);

            const handleSaveCostRate = (e?: React.FormEvent) => {
              if (e) e.preventDefault();
              const parsed = parseFloat(costRateDraft);
              if (!Number.isFinite(parsed) || parsed < 0) return;
              const updatedSettings: LayoutSettings = {
                ...layoutSettings,
                costPer39InchesTk: parsed,
              };
              setLayoutSettings(updatedSettings);
              setIsEditingCostRate(false);
            };

            return (
              <div className="bento-card p-5 font-mono text-xs space-y-3">
                <h3 className="text-xs font-bold text-[#DEDEDE] mb-2 flex items-center justify-between font-sans">
                  <span>DTF Roll Print Stats</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCostRateDraft(String(activeCostRateTk));
                        setIsEditingCostRate((prev) => !prev);
                      }}
                      className="flex items-center gap-1 px-2 py-1 rounded-xl border border-white/[0.08] bg-[#1B1B1B] hover:bg-[#353535] text-[10px] font-mono text-[#DEDEDE] transition-colors cursor-pointer"
                      title="Change Taka rate per 39 inches"
                    >
                      <Settings className="w-3 h-3 text-[#7CD4A0]" strokeWidth={1.75} />
                      <span>Rate</span>
                    </button>
                    <span className="text-[#FF8C66] font-mono font-bold">{rollWidthInches}" Width</span>
                  </div>
                </h3>

                <div className="grid grid-cols-2 gap-3">
                  <div className="bento-well p-3">
                    <div className="text-[10px] text-[#8E8E8E] uppercase">Total Roll Inches</div>
                    <div className="text-lg font-bold text-[#DEDEDE] mt-0.5 tabular-nums">
                      {metrics.totalRollLengthInches}" <span className="text-xs text-[#8E8E8E] font-normal">({metrics.totalRollLengthMeters}m)</span>
                    </div>
                  </div>

                  <div className="bento-well p-3">
                    <div className="text-[10px] text-[#8E8E8E] uppercase">Efficiency %</div>
                    <div className="text-lg font-bold text-[#7CD4A0] mt-0.5 tabular-nums">
                      {metrics.efficiencyPercentage}%
                    </div>
                  </div>
                </div>

                <div className="bento-well p-3 space-y-1.5 text-[#9E9E9E]">
                  <div className="flex justify-between">
                    <span>Total Items Packed:</span>
                    <strong className="text-[#DEDEDE]">{metrics.totalNamesCount} Names / {metrics.totalNumbersCount} Numbers</strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Film Waste:</span>
                    <strong className="text-[#E8C468]">{metrics.wastePercentage}%</strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Est. Print Time:</span>
                    <strong className="text-[#FF8C66]">~{metrics.estimatedPrintTimeMinutes} Mins</strong>
                  </div>
                  <div className="flex justify-between items-center border-t border-white/[0.06] pt-1.5 mt-1.5">
                    <span>
                      Est. Cost <span className="text-[10px] text-[#8E8E8E]">({activeCostRateTk} Tk/39")</span>:
                    </span>
                    <strong className="text-[#7CD4A0] text-sm">{activeEstimatedCostTk} Tk</strong>
                  </div>
                </div>

                {isEditingCostRate && (
                  <form
                    onSubmit={handleSaveCostRate}
                    className="bento-well p-3 border-[#6FCF97]/30 space-y-2.5"
                  >
                    <div className="flex items-center justify-between text-[10px] uppercase font-bold text-[#7CD4A0]">
                      <span>Cost Rate Settings (Tk / 39")</span>
                      <span className="text-[#9E9E9E] font-normal">~{perInchRateTk} Tk/in</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={costRateDraft}
                        onChange={(e) => setCostRateDraft(e.target.value)}
                        className="flex-1 bg-[#242424] text-[#DEDEDE] px-2.5 py-1.5 rounded-xl border border-white/[0.08] focus:border-[#6FCF97]/60 focus:outline-none text-xs font-bold"
                        placeholder="290"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 bg-[#6FCF97]/25 hover:bg-[#6FCF97]/35 text-[#98E2B7] border border-[#6FCF97]/40 rounded-xl font-bold uppercase text-[10px] cursor-pointer"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCostRateDraft(String(DEFAULT_RATE_PER_39_INCHES_TK));
                          setLayoutSettings({
                            ...layoutSettings,
                            costPer39InchesTk: DEFAULT_RATE_PER_39_INCHES_TK,
                          });
                          setIsEditingCostRate(false);
                        }}
                        className="px-2.5 py-1.5 bg-[#2E2E2E] hover:bg-[#404040] text-[#DEDEDE] rounded-xl font-bold uppercase text-[10px] cursor-pointer"
                        title="Reset to 290 Tk per 39 inches"
                      >
                        290
                      </button>
                    </div>
                  </form>
                )}
              </div>
            );
          })()}
        </div>
        )}
      </div>

      {/* Add New Name / Number Modal */}
      {isAddModalOpen && (
        <div
          className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-hidden"
          onClick={() => setIsAddModalOpen(false)}
        >
          <div
            className="bento-shell w-full max-w-md max-h-[calc(100dvh-1rem)] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between bg-[#242424] shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-[#353535] border border-[#6FCF97]/30 text-[#7CD4A0]">
                  <Plus className="w-4 h-4" strokeWidth={1.75} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#DEDEDE]">
                    Add New Name / Number
                  </h3>
                  <p className="text-[11px] text-[#9E9E9E] font-mono">
                    Auto-places in open sheet space without moving existing items.
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close Add modal"
                title="Close"
                onClick={() => setIsAddModalOpen(false)}
                className="p-2 text-[#9E9E9E] hover:text-white rounded-xl hover:bg-[#3A3A3A] cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            <form onSubmit={handleAddNewCanvasItem} className="p-5 space-y-4 font-mono text-xs overflow-y-auto overscroll-contain flex-1 min-h-0">
              {/* Item Type Selector */}
              <div>
                <label className="text-[10px] text-[#9E9E9E] uppercase font-bold block mb-1.5">
                  Item Type
                </label>
                <div className="grid grid-cols-3 gap-1.5 bg-[#171717] p-1 rounded-xl border border-white/[0.06]">
                  {(
                    [
                      { id: 'both', label: 'Name + Num' },
                      { id: 'name', label: 'Name Only' },
                      { id: 'number', label: 'Number Only' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setAddMode(opt.id);
                        setAddFormError('');
                      }}
                      className={`py-1.5 px-2 rounded-lg text-[11px] font-bold uppercase transition-all cursor-pointer ${
                        addMode === opt.id
                          ? 'bg-[#F25623] text-white shadow-sm'
                          : 'text-[#9E9E9E] hover:text-[#DEDEDE]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Design / Font Selector */}
              <div>
                <label className="text-[10px] text-[#9E9E9E] uppercase font-bold block mb-1.5">
                  Design / Font Preset
                </label>
                <select
                  value={addPresetCode}
                  onChange={(e) => {
                    const code = e.target.value;
                    setAddPresetCode(code);
                    const matched = availablePresets.find((p) => p.code === code);
                    if (matched) {
                      setAddChestNumber(Boolean(matched.hasSmallChestNumber));
                    }
                  }}
                  className="w-full bg-[#171717] text-[#DEDEDE] px-3 py-2 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none text-xs"
                >
                  {availablePresets.map((p) => (
                    <option key={p.id} value={p.code}>
                      {p.code} — {p.teamName} ({p.fontFamily})
                    </option>
                  ))}
                </select>
              </div>

              {/* Name / Number Inputs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {addMode !== 'number' && (
                  <div className={addMode === 'name' ? 'sm:col-span-2' : ''}>
                    <label className="text-[10px] text-[#9E9E9E] uppercase font-bold block mb-1.5">
                      Name
                    </label>
                    <input
                      type="text"
                      autoFocus
                      value={addNameText}
                      onChange={(e) => {
                        setAddNameText(e.target.value.toUpperCase());
                        setAddFormError('');
                      }}
                      placeholder="e.g. NEYMAR JR"
                      className="w-full bg-[#171717] text-[#DEDEDE] px-3 py-2 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none uppercase font-bold"
                    />
                  </div>
                )}

                {addMode !== 'name' && (
                  <div className={addMode === 'number' ? 'sm:col-span-2' : ''}>
                    <label className="text-[10px] text-[#9E9E9E] uppercase font-bold block mb-1.5">
                      Number
                    </label>
                    <input
                      type="text"
                      autoFocus={addMode === 'number'}
                      value={addNumberText}
                      onChange={(e) => {
                        setAddNumberText(e.target.value.toUpperCase());
                        setAddFormError('');
                      }}
                      placeholder="e.g. 10"
                      className="w-full bg-[#171717] text-[#DEDEDE] px-3 py-2 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none uppercase font-bold"
                    />
                  </div>
                )}
              </div>

              {/* Size & Chest Number Options */}
              <div className="grid grid-cols-2 gap-3 items-end">
                <div>
                  <label className="text-[10px] text-[#9E9E9E] uppercase font-bold block mb-1.5">
                    Garment Size
                  </label>
                  <select
                    value={addGarmentSize}
                    onChange={(e) => setAddGarmentSize(e.target.value as GarmentSize)}
                    className="w-full bg-[#171717] text-[#DEDEDE] px-2.5 py-2 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none text-xs"
                  >
                    <option value="Adult">Adult (100%)</option>
                    <option value="Youth">Youth (80%)</option>
                    <option value="Infant">Infant (65%)</option>
                  </select>
                </div>

                {addMode !== 'name' && (
                  <label className="flex items-center gap-2 bg-[#171717] px-3 py-2 rounded-xl border border-white/[0.08] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={addChestNumber}
                      onChange={(e) => setAddChestNumber(e.target.checked)}
                      className="accent-[#6FCF97]"
                    />
                    <span className="text-[11px] text-[#DEDEDE] font-bold">+ Front Chest #</span>
                  </label>
                )}
              </div>

              {addFormError && (
                <div className="text-[#F29B9B] text-[11px] bg-[#EB5757]/12 border border-[#EB5757]/30 px-3 py-2 rounded-xl">
                  {addFormError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-[#353535] hover:bg-[#444444] text-[#DEDEDE] text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#F25623] hover:bg-[#E04A19] text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Add to Sheet</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
