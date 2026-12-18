import React, { useState, useEffect, useMemo } from 'react';
import {
  Search,
  Plus,
  Edit2,
  Trash2,
  Copy,
  Check,
  X,
  Type,
  Palette,
  Sparkles,
  Shield,
  Layers,
  Info,
  Image as ImageIcon,
  FileImage,
  CheckCircle2,
  UploadCloud,
  Loader2,
  Cloud,
  Database,
  RefreshCw,
  AlertCircle,
  Folder,
  FolderUp,
  Files,
  CheckCheck,
  Upload,
  Shirt,
  Activity,
  Wrench,
  AlertTriangle,
  ExternalLink,
} from 'lucide-react';
import { DesignPreset } from '../types';
import { registerCustomFont } from '../utils/fontLoader';
import { generateSampleNumberAssets } from '../utils/numberAssetHelper';
import { ALL_LETTER_KEYS, generateSampleLetterAssets } from '../utils/letterAssetHelper';
import { trimTransparentImageCanvas } from '../utils/imageTrimmer';
import {
  savePresetToD1,
  deletePresetFromD1,
  saveLocalPresets,
  uploadAssetToR2,
  fetchPresetsFromD1,
  checkCloudflareStatus,
  fetchDatabaseDiagnostics,
  runDatabaseMigration,
  DatabaseDiagnostics,
} from '../utils/d1Api';

interface DatabaseManagerProps {
  presets: DesignPreset[];
  setPresets: React.Dispatch<React.SetStateAction<DesignPreset[]>>;
  onSelectPresetForTesting?: (presetCode: string) => void;
}

export const DatabaseManager: React.FC<DatabaseManagerProps> = ({
  presets,
  setPresets,
  onSelectPresetForTesting,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedLeague, setSelectedLeague] = useState<string>('All');
  const [editingPreset, setEditingPreset] = useState<DesignPreset | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [uploadFontStatus, setUploadFontStatus] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [isSavingCloud, setIsSavingCloud] = useState(false);
  const [uploadingAssetKey, setUploadingAssetKey] = useState<string | null>(null);
  const [isRefreshingCloud, setIsRefreshingCloud] = useState(false);
  const [bulkUploadProgress, setBulkUploadProgress] = useState<{
    isActive: boolean;
    totalFiles: number;
    currentFileIndex: number;
    currentFileName: string;
    matchedNumbers: number;
    matchedLetters: number;
    unmatchedFiles: string[];
    status: 'idle' | 'processing' | 'done' | 'error';
    message: string;
  }>({
    isActive: false,
    totalFiles: 0,
    currentFileIndex: 0,
    currentFileName: '',
    matchedNumbers: 0,
    matchedLetters: 0,
    unmatchedFiles: [],
    status: 'idle',
    message: '',
  });
  const [cloudStatus, setCloudStatus] = useState<{
    connected: boolean;
    database: string;
    storage: string;
    checked: boolean;
  }>({
    connected: false,
    database: 'Checking...',
    storage: 'Checking...',
    checked: false,
  });

  // Database Diagnostics & Schema Auto-Migration State
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [diagnosticsData, setDiagnosticsData] = useState<DatabaseDiagnostics | null>(null);
  const [isMigrating, setIsMigrating] = useState(false);
  const [cloudWarning, setCloudWarning] = useState<string | null>(null);
  const [migrationLog, setMigrationLog] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const refreshCloudStatus = () => {
    checkCloudflareStatus().then((res) => {
      setCloudStatus({
        connected: res.connected,
        database: res.database,
        storage: res.storage,
        checked: true,
      });
      if (res.migrationNeeded) {
        setCloudWarning('Schema Update Needed: Your Cloudflare D1 database is missing newly added columns (such as hasSmallChestNumber). Click "Inspect Cloud D1" to run one-click auto-migration.');
      }
    });
  };

  useEffect(() => {
    refreshCloudStatus();
  }, []);

  const handleOpenDiagnostics = async () => {
    setShowDiagnostics(true);
    setMigrationLog(null);
    const diag = await fetchDatabaseDiagnostics();
    setDiagnosticsData(diag);
  };

  const handleRunMigration = async () => {
    setIsMigrating(true);
    setMigrationLog(null);
    try {
      const res = await runDatabaseMigration();
      if (res.success) {
        setMigrationLog({
          message: `Database schema migration succeeded! (${(res.migrated || []).join(', ') || 'Schema up to date'})`,
          type: 'success',
        });
        const diag = await fetchDatabaseDiagnostics();
        setDiagnosticsData(diag);
        setCloudWarning(null);
        refreshCloudStatus();
        setStatusMessage('D1 database schema migrated successfully!');
      } else {
        setMigrationLog({
          message: `Migration notice: ${res.error || 'Check Cloudflare D1 connection in dashboard'}`,
          type: 'error',
        });
      }
    } catch (e: any) {
      setMigrationLog({ message: `Migration request failed: ${e.message}`, type: 'error' });
    } finally {
      setIsMigrating(false);
    }
  };

  const handleRefreshFromCloud = async () => {
    setIsRefreshingCloud(true);
    setStatusMessage('Syncing latest presets from Cloudflare D1 Database...');
    try {
      const latest = await fetchPresetsFromD1();
      setPresets(latest);
      setStatusMessage(`Synced ${latest.length} presets from Cloudflare D1 Database!`);
      refreshCloudStatus();
    } catch (err: any) {
      setStatusMessage('Sync notice: using cached presets');
    } finally {
      setIsRefreshingCloud(false);
      setTimeout(() => setStatusMessage(''), 4000);
    }
  };

  // League filters
  const leagues = ['All', 'La Liga', 'Premier League', 'Serie A', 'Bundesliga', 'Ligue 1', 'MLS', 'International', 'Retro', 'Custom'];

  const filteredPresets = useMemo(() => {
    return presets
      .filter((p) => {
        const matchesSearch =
          p.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
          p.teamName.toLowerCase().includes(searchTerm.toLowerCase()) ||
          p.league.toLowerCase().includes(searchTerm.toLowerCase());
        const matchesLeague = selectedLeague === 'All' || p.league === selectedLeague;
        return matchesSearch && matchesLeague;
      })
      .sort((a, b) => {
        const aCustom = a.league === 'Custom' || a.isCustom || (a.code && a.code.startsWith('SJ-CUSTOM'));
        const bCustom = b.league === 'Custom' || b.isCustom || (b.code && b.code.startsWith('SJ-CUSTOM'));
        if (aCustom && !bCustom) return -1;
        if (!aCustom && bCustom) return 1;

        const aTime = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
        const bTime = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
        return bTime - aTime;
      });
  }, [presets, searchTerm, selectedLeague]);

  const handleCreateNew = () => {
    const newPreset: DesignPreset = {
      id: `preset-custom-${Date.now()}`,
      code: `SJ-CUSTOM-${Math.floor(100 + Math.random() * 900)}`,
      teamName: 'Custom Team',
      league: 'Custom',
      season: '2024-25',
      fontFamily: 'Oswald',
      textColor: '#FFFFFF',
      strokeColor: '#000000',
      strokeWidth: 4,
      textEffect: 'none',
      curvedTextArch: false, // Curved / Arched text toggle OFF by default
      enableArcPath: false,
      arcCurvature: 24,
      isCustom: true,
      updatedAt: new Date().toISOString(),
      numberStyle: {
        fontFamily: 'Oswald',
        fillColor: '#FFFFFF',
        strokeColor: '#000000',
        strokeWidth: 6,
        badgeIcon: 'crest',
      },
      defaultNameWidthInches: 12.0,
      defaultNameHeightInches: 2.2,
      defaultNumberHeightInches: 9.5,
      hasSmallChestNumber: false, // Small chest number toggle OFF by default
      smallChestNumberHeightInches: 3.0, // Default chest number height in inches
      notes: 'New custom design specification preset.',
    };
    setEditingPreset(newPreset);
    setIsCreating(true);
  };

  const handleDuplicate = async (preset: DesignPreset) => {
    const duplicated: DesignPreset = {
      ...preset,
      id: `preset-copy-${Date.now()}`,
      code: `${preset.code}-COPY`,
      teamName: `${preset.teamName} (Copy)`,
      hasSmallChestNumber: Boolean(preset.hasSmallChestNumber),
      smallChestNumberHeightInches:
        preset.smallChestNumberHeightInches != null
          ? Number(preset.smallChestNumberHeightInches)
          : 3.0,
      updatedAt: new Date().toISOString(),
    };

    // Immediate local state update
    setPresets((prev) => {
      const updated = [duplicated, ...prev];
      saveLocalPresets(updated);
      return updated;
    });

    setStatusMessage(`Duplicated preset "${duplicated.code}" created successfully!`);
    setTimeout(() => setStatusMessage(''), 4000);

    // Sync to Cloudflare D1
    await savePresetToD1(duplicated);
  };

  const handleDelete = async (id: string, code: string) => {
    if (window.confirm(`Are you sure you want to delete preset "${code}" from cloud and local database?`)) {
      const cleanCode = (code || '').trim().toUpperCase();

      // Immediate local state update across id & code
      setPresets((prev) => {
        const updated = prev.filter(
          (p) => p.id !== id && (!p.code || p.code.trim().toUpperCase() !== cleanCode)
        );
        saveLocalPresets(updated);
        return updated;
      });

      if (editingPreset && (editingPreset.id === id || editingPreset.code?.toUpperCase() === cleanCode)) {
        setEditingPreset(null);
        setIsCreating(false);
      }

      setStatusMessage(`Preset "${code}" permanently deleted from cloud & local database.`);
      setTimeout(() => setStatusMessage(''), 4500);

      // Sync deletion to Cloudflare D1 & permanent delete registry
      await deletePresetFromD1(id, code);
    }
  };

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPreset) return;

    setIsSavingCloud(true);
    const presetToSave: DesignPreset = {
      ...editingPreset,
      code: (editingPreset.code || '').trim().toUpperCase(),
      hasSmallChestNumber: Boolean(editingPreset.hasSmallChestNumber),
      smallChestNumberHeightInches:
        editingPreset.smallChestNumberHeightInches != null
          ? Number(editingPreset.smallChestNumberHeightInches)
          : 3.0,
      updatedAt: new Date().toISOString(),
    };

    // 1. Immediate local state update so UI is ultra-responsive
    setPresets((prevPresets) => {
      const existingIdx = prevPresets.findIndex(
        (p) => p.id === presetToSave.id || p.code.toUpperCase() === presetToSave.code.toUpperCase()
      );
      let updated: DesignPreset[];
      if (existingIdx >= 0) {
        updated = [...prevPresets];
        updated[existingIdx] = presetToSave;
      } else {
        updated = [presetToSave, ...prevPresets];
      }
      saveLocalPresets(updated);
      return updated;
    });

    const savedCode = presetToSave.code;

    // 2. Persist to Cloudflare D1 database (with all R2 asset URLs included)
    try {
      const result = await savePresetToD1(presetToSave);
      if (result.success && result.preset) {
        const finalP = result.preset;
        setPresets((prev) => {
          const idx = prev.findIndex((p) => p.code.toUpperCase() === finalP.code.toUpperCase());
          let next: DesignPreset[];
          if (idx >= 0) {
            next = [...prev];
            next[idx] = finalP;
          } else {
            next = [finalP, ...prev];
          }
          saveLocalPresets(next);
          return next;
        });
        setCloudWarning(null);
        setStatusMessage(`Preset "${savedCode}" successfully saved to Cloudflare D1 Database & R2!`);
      } else {
        const errMsg = result.error || 'D1 database column or connection error';
        setCloudWarning(`Cloud Sync Notice: Preset "${savedCode}" is saved in browser cache, but could not be permanently written to Cloudflare D1 (${errMsg}). Click "Inspect Cloud D1" to run auto-migration.`);
        setStatusMessage(`Preset "${savedCode}" saved locally (Cloud D1 notice: ${result.error})`);
      }
    } catch (err: any) {
      console.warn('D1 sync notice:', err);
      const errMsg = err?.message || 'Network or database error';
      setCloudWarning(`Cloud Sync Notice: Preset "${savedCode}" is saved locally, but failed to sync to Cloudflare D1 (${errMsg}).`);
      setStatusMessage(`Preset "${savedCode}" saved locally.`);
    } finally {
      setIsSavingCloud(false);
      setEditingPreset(null);
      setIsCreating(false);
      refreshCloudStatus();
      setTimeout(() => setStatusMessage(''), 5000);
    }
  };

  const handleCustomFontUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editingPreset) return;

    try {
      setUploadFontStatus('Uploading font to Cloudflare R2...');
      const fontName = file.name.replace(/\.[^/.]+$/, '').trim();
      const sanitizedCode = (editingPreset.code || 'custom').replace(/[^a-zA-Z0-9_-]/g, '_');
      const r2Key = `fonts/${sanitizedCode}_${Date.now()}_${file.name}`;

      const reader = new FileReader();
      reader.onload = async (event) => {
        const fontDataUrl = event.target?.result as string;

        // Register in DOM immediately
        const registeredName = await registerCustomFont(fontName, fontDataUrl);

        // Upload to Cloudflare R2 bucket (env.MY_BUCKET)
        const uploadRes = await uploadAssetToR2(r2Key, fontDataUrl, file.type || 'font/ttf');
        const finalUrl = uploadRes.url || fontDataUrl;

        setEditingPreset({
          ...editingPreset,
          fontFamily: registeredName,
          customFontDataUrl: finalUrl,
        });

        setUploadFontStatus(`Font "${file.name}" uploaded to Cloudflare R2 successfully!`);
      };
      reader.readAsDataURL(file);
    } catch (err) {
      setUploadFontStatus('Failed to upload font file.');
    }
  };

  const handleNumberAssetUpload = async (digit: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editingPreset) return;

    setUploadingAssetKey(`num-${digit}`);
    const reader = new FileReader();
    reader.onload = async (event) => {
      const dataUrl = event.target?.result as string;
      const trimmed = await trimTransparentImageCanvas(dataUrl);

      // Upload trimmed PNG to Cloudflare R2 bucket
      const sanitizedCode = (editingPreset.code || 'custom').replace(/[^a-zA-Z0-9_-]/g, '_');
      const r2Key = `numbers/${sanitizedCode}_digit_${digit}_${Date.now()}.png`;

      const uploadRes = await uploadAssetToR2(r2Key, trimmed.dataUrl, 'image/png');
      const finalAssetUrl = uploadRes.url || trimmed.dataUrl;

      setEditingPreset((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          numberAssets: {
            ...(prev.numberAssets || {}),
            [digit]: finalAssetUrl,
          },
        };
      });
      setUploadingAssetKey(null);
    };
    reader.readAsDataURL(file);
  };

  const handleClearNumberAsset = (digit: string) => {
    if (!editingPreset) return;
    setEditingPreset((prev) => {
      if (!prev) return prev;
      const updated = { ...(prev.numberAssets || {}) };
      delete updated[digit];
      return {
        ...prev,
        numberAssets: updated,
      };
    });
  };

  const handleGenerateSampleNumberAssets = () => {
    if (!editingPreset) return;
    const sampleAssets = generateSampleNumberAssets(
      editingPreset.fontFamily,
      editingPreset.textColor,
      editingPreset.strokeColor
    );
    setEditingPreset((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        numberAssets: sampleAssets,
      };
    });
  };

  const handleLetterAssetUpload = async (letter: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editingPreset) return;

    setUploadingAssetKey(`let-${letter}`);
    const reader = new FileReader();
    reader.onload = async (event) => {
      const dataUrl = event.target?.result as string;
      const trimmed = await trimTransparentImageCanvas(dataUrl);

      // Upload trimmed PNG to Cloudflare R2 bucket
      const sanitizedCode = (editingPreset.code || 'custom').replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeLetterKey = letter === '.' ? 'DOT' : letter.replace(/[^a-zA-Z0-9_-]/g, '_');
      const r2Key = `letters/${sanitizedCode}_letter_${safeLetterKey}_${Date.now()}.png`;

      const uploadRes = await uploadAssetToR2(r2Key, trimmed.dataUrl, 'image/png');
      const finalAssetUrl = uploadRes.url || trimmed.dataUrl;

      setEditingPreset((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          letterAssets: {
            ...(prev.letterAssets || {}),
            [letter]: finalAssetUrl,
          },
        };
      });
      setUploadingAssetKey(null);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleClearLetterAsset = (letter: string) => {
    if (!editingPreset) return;
    setEditingPreset((prev) => {
      if (!prev) return prev;
      const updated = { ...(prev.letterAssets || {}) };
      delete updated[letter];
      return {
        ...prev,
        letterAssets: updated,
      };
    });
  };

  const handleGenerateSampleLetterAssets = () => {
    if (!editingPreset) return;
    const sampleAssets = generateSampleLetterAssets(
      editingPreset.fontFamily,
      editingPreset.textColor,
      editingPreset.strokeColor
    );
    setEditingPreset((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        letterAssets: sampleAssets,
      };
    });
  };

  /**
   * Helper to parse filenames into Number digits (0-9) or Letter characters (A-Z)
   */
  const parseAssetFromFileName = (
    filename: string,
    targetScope: 'all' | 'numbers' | 'letters' = 'all'
  ): { type: 'number' | 'letter' | null; key: string } => {
    const baseName = filename.replace(/\.[^/.]+$/, '').trim();
    if (!baseName) return { type: null, key: '' };

    // 1. Exact single digit 0-9
    if ((targetScope === 'all' || targetScope === 'numbers') && /^[0-9]$/.test(baseName)) {
      return { type: 'number', key: baseName };
    }

    // 2. Exact single letter A-Z or special characters (Ö, É, A', Dot '.')
    if (targetScope === 'all' || targetScope === 'letters') {
      const norm = baseName.toUpperCase();
      if (norm === '.' || norm === 'DOT' || norm === 'PERIOD' || norm === 'FULLSTOP') {
        return { type: 'letter', key: '.' };
      }
      if (norm === 'Ö' || norm === 'OE') return { type: 'letter', key: 'Ö' };
      if (norm === 'É' || norm === 'E_ACUTE' || norm === 'E-ACUTE' || norm === 'EACUTE') return { type: 'letter', key: 'É' };
      if (norm === "A'" || norm === 'A_APOS' || norm === 'A_QUOTE' || norm === 'A-APOS' || norm === 'A_PRIME' || norm === "K'" || norm === 'K_APOS') return { type: 'letter', key: "A'" };
      if (/^[a-zA-Z]$/.test(baseName)) {
        return { type: 'letter', key: baseName.toUpperCase() };
      }
    }

    // 3. Number prefix patterns: "num_0", "number_1", "digit-2", "n3", "0_white", "0-jersey"
    if (targetScope === 'all' || targetScope === 'numbers') {
      const numPrefixMatch = baseName.match(/^(?:num|number|digit|n|no|d)[_\-\s]?([0-9])$/i);
      if (numPrefixMatch) return { type: 'number', key: numPrefixMatch[1] };

      const numSuffixMatch = baseName.match(/^([0-9])[_\-\s](?:white|black|color|cut|stroke|gold|red|blue|vector|png|layer|jersey|back|front)/i);
      if (numSuffixMatch) return { type: 'number', key: numSuffixMatch[1] };

      const numBoundaryMatch = baseName.match(/^[_\-\s]*([0-9])[_\-\s]*$/);
      if (numBoundaryMatch) return { type: 'number', key: numBoundaryMatch[1] };
    }

    // 4. Letter prefix patterns: "letter_a", "char_B", "let-C", "alpha_d", "name_e", "A_white", "B_font", "letter_Ö", "letter_É", "letter_A'", "letter_dot"
    if (targetScope === 'all' || targetScope === 'letters') {
      if (
        /^(?:letter|char|let|alpha|name|font|l)[_\-\s]?(?:dot|period|fullstop|\.)$/i.test(baseName) ||
        /^(?:dot|period|\.)[_\-\s](?:white|black|color|cut|stroke|gold|red|blue|vector|png|layer|jersey|font|char)/i.test(baseName)
      ) {
        return { type: 'letter', key: '.' };
      }

      const letSpecialMatch = baseName.match(/^(?:letter|char|let|alpha|name|font|l)[_\-\s]?(ö|é|a'|k'|oe|e_acute|a_apos|a_quote|k_apos)$/i);
      if (letSpecialMatch) {
        const sm = letSpecialMatch[1].toUpperCase();
        if (sm === 'Ö' || sm === 'OE') return { type: 'letter', key: 'Ö' };
        if (sm === 'É' || sm === 'E_ACUTE') return { type: 'letter', key: 'É' };
        if (sm === "A'" || sm === 'A_APOS' || sm === 'A_QUOTE' || sm === "K'" || sm === 'K_APOS') return { type: 'letter', key: "A'" };
      }

      const letPrefixMatch = baseName.match(/^(?:letter|char|let|alpha|name|font|l)[_\-\s]?([a-zA-Z])$/i);
      if (letPrefixMatch) return { type: 'letter', key: letPrefixMatch[1].toUpperCase() };

      const letSuffixMatch = baseName.match(/^([a-zA-ZöéÖÉ]|a'|k')[_\-\s](?:white|black|color|cut|stroke|gold|red|blue|vector|png|layer|jersey|font|char)/i);
      if (letSuffixMatch) {
        const sm = letSuffixMatch[1].toUpperCase();
        return { type: 'letter', key: sm === "K'" ? "A'" : sm };
      }

      const letBoundaryMatch = baseName.match(/^[_\-\s]*([a-zA-ZöéÖÉ]|a'|k')[_\-\s]*$/i);
      if (letBoundaryMatch) {
        const sm = letBoundaryMatch[1].toUpperCase();
        return { type: 'letter', key: sm === "K'" ? "A'" : sm };
      }
    }

    // Scope specific fallback
    if (targetScope === 'numbers') {
      const dMatch = baseName.match(/([0-9])/);
      if (dMatch) return { type: 'number', key: dMatch[1] };
    }

    if (targetScope === 'letters') {
      const cMatch = baseName.match(/(?:^|[^a-zA-Z])([a-zA-Z])(?:$|[^a-zA-Z])/);
      if (cMatch) return { type: 'letter', key: cMatch[1].toUpperCase() };
    }

    return { type: null, key: '' };
  };

  /**
   * Bulk uploads and processes entire folders or multi-selected image files
   * Maps digits 0-9 to numberAssets and A-Z to letterAssets with Cloudflare R2 persistence!
   */
  const handleBulkAssetUpload = async (
    files: FileList | File[] | null,
    targetScope: 'all' | 'numbers' | 'letters' = 'all'
  ) => {
    if (!files || files.length === 0 || !editingPreset) return;

    const fileArray = Array.from(files).filter((file) => {
      return (
        file.type.startsWith('image/') ||
        /\.(png|jpe?g|webp|svg)$/i.test(file.name)
      );
    });

    if (fileArray.length === 0) {
      setBulkUploadProgress({
        isActive: true,
        totalFiles: 0,
        currentFileIndex: 0,
        currentFileName: '',
        matchedNumbers: 0,
        matchedLetters: 0,
        unmatchedFiles: [],
        status: 'error',
        message: 'No valid image files (.png, .webp, .svg, .jpg) found.',
      });
      return;
    }

    setBulkUploadProgress({
      isActive: true,
      totalFiles: fileArray.length,
      currentFileIndex: 0,
      currentFileName: fileArray[0].name,
      matchedNumbers: 0,
      matchedLetters: 0,
      unmatchedFiles: [],
      status: 'processing',
      message: `Analyzing and uploading ${fileArray.length} image assets...`,
    });

    const newNumbers: Record<string, string> = { ...(editingPreset.numberAssets || {}) };
    const newLetters: Record<string, string> = { ...(editingPreset.letterAssets || {}) };
    const unmatched: string[] = [];
    let numCount = 0;
    let letCount = 0;

    const sanitizedCode = (editingPreset.code || 'custom').replace(/[^a-zA-Z0-9_-]/g, '_');

    for (let i = 0; i < fileArray.length; i++) {
      const file = fileArray[i];
      const match = parseAssetFromFileName(file.name, targetScope);

      setBulkUploadProgress((prev) => ({
        ...prev,
        currentFileIndex: i + 1,
        currentFileName: file.name,
        message: `Processing (${i + 1}/${fileArray.length}): ${file.name} ${match.type ? `→ [${match.type.toUpperCase()}: ${match.key}]` : ''}`,
      }));

      if (!match.type || !match.key) {
        unmatched.push(file.name);
        continue;
      }

      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (e) => resolve(e.target?.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });

        // Trim transparent bounding borders for crisp rendering
        const trimmed = await trimTransparentImageCanvas(dataUrl);

        // Upload to Cloudflare R2
        if (match.type === 'number') {
          const digit = match.key;
          const r2Key = `numbers/${sanitizedCode}_digit_${digit}_${Date.now()}.png`;
          const uploadRes = await uploadAssetToR2(r2Key, trimmed.dataUrl, 'image/png');
          const finalUrl = uploadRes.url || trimmed.dataUrl;
          newNumbers[digit] = finalUrl;
          numCount++;
        } else if (match.type === 'letter') {
          const char = match.key;
          const r2Key = `letters/${sanitizedCode}_letter_${char}_${Date.now()}.png`;
          const uploadRes = await uploadAssetToR2(r2Key, trimmed.dataUrl, 'image/png');
          const finalUrl = uploadRes.url || trimmed.dataUrl;
          newLetters[char] = finalUrl;
          letCount++;
        }

        // Live state update so grid fills in real time
        setEditingPreset((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            numberAssets: { ...newNumbers },
            letterAssets: { ...newLetters },
          };
        });

        setBulkUploadProgress((prev) => ({
          ...prev,
          matchedNumbers: numCount,
          matchedLetters: letCount,
        }));
      } catch (err) {
        console.warn(`Failed to process ${file.name}:`, err);
        unmatched.push(file.name);
      }
    }

    setBulkUploadProgress({
      isActive: true,
      totalFiles: fileArray.length,
      currentFileIndex: fileArray.length,
      currentFileName: '',
      matchedNumbers: numCount,
      matchedLetters: letCount,
      unmatchedFiles: unmatched,
      status: 'done',
      message: `Bulk Upload Completed! Successfully added ${numCount} Number(s) & ${letCount} Letter(s).`,
    });
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      {/* Top Header Controls */}
      <div className="bento-shell p-5 sm:p-6 mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#DEDEDE] flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-[#353535] border border-white/[0.08] flex items-center justify-center shrink-0">
              <Layers className="w-5 h-5 text-[#F25623]" strokeWidth={1.75} />
            </span>
            <span>Design &amp; Font Management Database</span>
          </h1>
          <p className="text-xs text-[#9E9E9E] mt-1.5">
            Store, map, and edit team fonts, colors, strokes, and vector styles for football clubs &amp; custom design codes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleOpenDiagnostics}
            title="Inspect Cloudflare D1 database connection, table columns, and schema"
            className="flex items-center gap-2 px-3.5 py-2.5 bg-[#323232] hover:bg-[#444444] text-[#DEDEDE] border border-white/[0.08] text-xs font-semibold rounded-xl transition-all duration-200 cursor-pointer"
          >
            <Activity className="w-4 h-4 text-[#DEDEDE]" strokeWidth={1.75} />
            <span>Cloud Diagnostics</span>
          </button>

          <button
            type="button"
            onClick={handleRefreshFromCloud}
            disabled={isRefreshingCloud}
            title="Sync all presets directly from Cloudflare D1"
            className="flex items-center gap-2 px-3.5 py-2.5 bg-[#323232] hover:bg-[#444444] text-[#DEDEDE] border border-white/[0.08] text-xs font-semibold rounded-xl transition-all duration-200 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 text-[#BDBDBD] ${isRefreshingCloud ? 'animate-spin text-[#F25623]' : ''}`} strokeWidth={1.75} />
            <span>{isRefreshingCloud ? 'Syncing...' : 'Sync Cloud D1'}</span>
          </button>

          <button
            type="button"
            onClick={handleCreateNew}
            title="Create a new club font & design preset"
            className="flex items-center gap-2 px-4 py-2.5 bg-[#F25623] hover:bg-[#E04A19] text-white font-semibold text-xs rounded-xl shadow-md transition-all duration-200 cursor-pointer active:scale-[0.98]"
          >
            <Plus className="w-4 h-4" strokeWidth={1.75} />
            <span>Add New Design Code</span>
          </button>
        </div>
      </div>

      {/* Cloudflare Persistent Warning / Repair Banner if Cloud Sync encountered an issue */}
      {cloudWarning && (
        <div className="mb-6 p-4 rounded-2xl border bg-[#E2B93B]/10 border-[#E2B93B]/30 text-[#E8C468] text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#E8C468] shrink-0 mt-0.5" strokeWidth={1.75} />
            <div>
              <p className="font-semibold text-[#F0D488]">Cloudflare D1 Synchronization Notice</p>
              <p className="text-[#DEDEDE]/80 mt-0.5 text-[11px] leading-relaxed font-mono">{cloudWarning}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRunMigration}
              disabled={isMigrating}
              title="Run automatic schema repair on Cloudflare D1"
              className="px-3.5 py-2 bg-[#E2B93B] hover:bg-[#EAC554] text-[#171717] font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <Wrench className={`w-3.5 h-3.5 ${isMigrating ? 'animate-spin' : ''}`} strokeWidth={1.75} />
              <span>{isMigrating ? 'Migrating D1...' : 'Auto-Repair D1 Schema'}</span>
            </button>
            <button
              type="button"
              onClick={() => setCloudWarning(null)}
              className="p-1.5 text-[#BDBDBD] hover:text-white rounded-xl hover:bg-white/[0.08] cursor-pointer"
              title="Dismiss warning"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      )}

      {/* Cloud Connectivity Status Bar */}
      <div className="mb-6 px-4 py-3 rounded-2xl border border-white/[0.06] bg-[#222222] flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
        <div className="flex items-center gap-2.5">
          <span className={`w-2.5 h-2.5 rounded-full ${cloudStatus.connected ? 'bg-[#7CD4A0]' : 'bg-[#E8C468]'}`} />
          <span className="text-[#A8A8A8]">
            D1 Database: <strong className="text-[#DEDEDE]">{cloudStatus.database}</strong>
          </span>
          <span className="text-[#555555]">|</span>
          <span className="text-[#A8A8A8]">
            R2 Bucket: <strong className="text-[#DEDEDE]">{cloudStatus.storage}</strong>
          </span>
        </div>

        <div className="flex items-center gap-2.5 text-[11px] text-[#9E9E9E]">
          <button
            type="button"
            onClick={handleOpenDiagnostics}
            title="Inspect Cloudflare D1 & R2 health diagnostics"
            className="text-[#DEDEDE] hover:text-white hover:underline flex items-center gap-1 font-semibold cursor-pointer"
          >
            <Activity className="w-3.5 h-3.5 text-[#F25623]" strokeWidth={1.75} />
            <span>Inspect Health</span>
          </button>
          <span className="text-[#555555]">•</span>
          <span>{presets.length} Presets Available</span>
          <span className="text-[#555555]">•</span>
          <span className="text-[#7CD4A0] font-semibold">Multi-Device Cloud Ready</span>
        </div>
      </div>

      {/* Status Feedback Notification */}
      {statusMessage && (
        <div className="mb-6 p-3.5 bg-[#6FCF97]/12 border border-[#6FCF97]/30 rounded-2xl flex items-center gap-3 text-[#98E2B7] text-xs font-mono transition-all">
          <CheckCircle2 className="w-4 h-4 text-[#7CD4A0] shrink-0" strokeWidth={1.75} />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="bento-card p-4 mb-8 flex flex-col lg:flex-row gap-3.5 justify-between items-stretch lg:items-center">
        <div className="relative w-full lg:w-72 xl:w-80 shrink-0">
          <Search className="w-4 h-4 absolute left-3.5 top-2.5 text-[#8E8E8E]" strokeWidth={1.75} />
          <input
            type="text"
            placeholder="Search Design Code, Team, or Season..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-[#171717] text-[#DEDEDE] pl-10 pr-4 py-2 rounded-xl border border-white/[0.07] focus:border-[#F25623]/70 focus:outline-none text-xs font-mono placeholder:text-[#666666]"
          />
        </div>

        <div className="flex items-center flex-wrap gap-1.5 w-full lg:w-auto">
          <span className="text-[11px] text-[#9E9E9E] font-medium whitespace-nowrap mr-1">League:</span>
          {leagues.map((lg) => (
            <button
              type="button"
              key={lg}
              onClick={() => setSelectedLeague(lg)}
              title={`Filter presets by ${lg}`}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold whitespace-nowrap transition-all duration-200 cursor-pointer ${
                selectedLeague === lg
                  ? 'bg-[#F25623] text-white shadow-sm'
                  : 'bg-[#1D1D1D] text-[#A8A8A8] border border-white/[0.06] hover:text-[#DEDEDE] hover:bg-[#353535]'
              }`}
            >
              {lg}
            </button>
          ))}
        </div>
      </div>

      {/* Presets Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {filteredPresets.map((preset) => (
          <div
            key={preset.id}
            className="bento-card p-5 hover:bg-[#313131] transition-all duration-200 flex flex-col justify-between group"
          >
            <div>
              {/* Top Code Badge & League */}
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center flex-wrap gap-1.5">
                  <span className="font-mono font-bold text-xs px-2.5 py-1 bg-[#1B1B1B] text-[#DEDEDE] border border-white/[0.08] rounded-xl">
                    {preset.code}
                  </span>
                  {(preset.curvedTextArch || preset.enableArcPath || preset.textEffect === 'arc') && (
                    <span className="text-[10px] font-mono font-semibold px-2 py-0.5 bg-[#E2B93B]/12 text-[#E8C468] border border-[#E2B93B]/25 rounded-lg">
                      Arc {preset.arcCurvature || preset.arcAmount || 24}°
                    </span>
                  )}
                  {preset.hasSmallChestNumber && (
                    <span className="text-[10px] font-mono font-semibold px-2 py-0.5 bg-[#6FCF97]/12 text-[#7CD4A0] border border-[#6FCF97]/25 rounded-lg flex items-center gap-1">
                      <Shirt className="w-3 h-3" strokeWidth={1.75} />
                      <span>Front #{preset.smallChestNumberHeightInches || 3.0}"</span>
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-mono uppercase text-[#9E9E9E] bg-[#1D1D1D] px-2.5 py-1 rounded-lg border border-white/[0.05] shrink-0">
                  {preset.league}
                </span>
              </div>

              <h3 className="font-bold text-[#DEDEDE] text-base tracking-tight mb-0.5">{preset.teamName}</h3>
              <p className="text-xs text-[#9E9E9E] font-mono mb-4">{preset.season} • {preset.fontFamily}</p>

              {/* Live Preview Box */}
              <div className="bento-well p-4 mb-4 flex flex-col items-center justify-center min-h-[112px] relative overflow-hidden">
                {(preset.curvedTextArch || preset.enableArcPath || preset.textEffect === 'arc') ? (
                  <svg className="w-full h-12 overflow-visible" viewBox="0 0 200 45">
                    <defs>
                      <path
                        id={`card-arc-path-${preset.id}`}
                        d={`M 10,${38 + ((preset.arcCurvature || 24) * 0.25)} Q 100,${12 - ((preset.arcCurvature || 24) * 0.2)} 190,${38 + ((preset.arcCurvature || 24) * 0.25)}`}
                        fill="transparent"
                      />
                    </defs>
                    <text
                      fill={preset.textColor || '#FFFFFF'}
                      stroke={preset.strokeColor || '#000000'}
                      strokeWidth={preset.strokeWidth > 0 ? Math.min(2.5, preset.strokeWidth * 0.4) : 0}
                      style={{
                        fontFamily: preset.fontFamily || 'Oswald, sans-serif',
                        fontWeight: 900,
                        fontSize: '17px',
                        letterSpacing: `${preset.letterSpacing || 2}px`,
                      }}
                    >
                      <textPath
                        href={`#card-arc-path-${preset.id}`}
                        startOffset="50%"
                        textAnchor="middle"
                      >
                        RONALDO
                      </textPath>
                    </text>
                  </svg>
                ) : (
                  <div
                    className="text-center font-black tracking-wide mb-1"
                    style={{
                      fontFamily: preset.fontFamily,
                      color: preset.textColor,
                      WebkitTextStroke: `${preset.strokeWidth > 0 ? preset.strokeWidth / 2 : 0}px ${preset.strokeColor}`,
                      fontSize: '20px',
                      letterSpacing: `${preset.letterSpacing || 2}px`,
                    }}
                  >
                    RONALDO
                  </div>
                )}

                <div className="flex items-center justify-center space-x-4 my-1">
                  {/* Main Large Back Number */}
                  <div className="flex flex-col items-center">
                    {preset.numberAssets && (preset.numberAssets['7'] || Object.values(preset.numberAssets)[0]) ? (
                      <div className="h-12 flex items-center justify-center">
                        <img
                          src={preset.numberAssets['7'] || Object.values(preset.numberAssets)[0]}
                          alt="Digit Graphic"
                          className="max-h-12 object-contain filter drop-shadow"
                        />
                      </div>
                    ) : (
                      <div
                        className="text-center font-black"
                        style={{
                          fontFamily: preset.numberStyle?.fontFamily || preset.fontFamily,
                          color: preset.numberStyle?.fillColor || preset.textColor,
                          WebkitTextStroke: `${(preset.numberStyle?.strokeWidth || 4) / 2}px ${preset.numberStyle?.strokeColor || preset.strokeColor}`,
                          fontSize: '44px',
                          lineHeight: '1',
                        }}
                      >
                        7
                      </div>
                    )}
                    {preset.hasSmallChestNumber && (
                      <span className="text-[8px] font-mono text-[#8E8E8E] uppercase mt-0.5">Back ({(preset.defaultNumberHeightInches || 9.5).toFixed(1)}″)</span>
                    )}
                  </div>

                  {/* Secondary Small Chest Number (World Cup style front) */}
                  {preset.hasSmallChestNumber && (
                    <div className="flex flex-col items-center pl-3 border-l border-white/[0.08]">
                      {preset.numberAssets && (preset.numberAssets['7'] || Object.values(preset.numberAssets)[0]) ? (
                        <div className="h-6 flex items-center justify-center">
                          <img
                            src={preset.numberAssets['7'] || Object.values(preset.numberAssets)[0]}
                            alt="Chest Digit"
                            className="max-h-6 object-contain filter drop-shadow"
                          />
                        </div>
                      ) : (
                        <div
                          className="text-center font-black"
                          style={{
                            fontFamily: preset.numberStyle?.fontFamily || preset.fontFamily,
                            color: preset.numberStyle?.fillColor || preset.textColor,
                            WebkitTextStroke: `${Math.max(1, (preset.numberStyle?.strokeWidth || 4) / 4)}px ${preset.numberStyle?.strokeColor || preset.strokeColor}`,
                            fontSize: '20px',
                            lineHeight: '1',
                          }}
                        >
                          7
                        </div>
                      )}
                      <span className="text-[8px] font-mono text-[#7CD4A0] font-bold uppercase mt-0.5">Chest ({(preset.smallChestNumberHeightInches || 3.0).toFixed(1)}″)</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Specs Summary */}
              <div className="grid grid-cols-2 gap-2 text-[11px] font-mono text-[#9E9E9E] border-t border-white/[0.06] pt-3 mb-4">
                <div className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full border border-white/20" style={{ backgroundColor: preset.textColor }} />
                  <span>Text: {preset.textColor}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <FileImage className="w-3.5 h-3.5 text-[#F25623]" strokeWidth={1.75} />
                  <span>
                    {preset.numberAssets && Object.keys(preset.numberAssets).length > 0
                      ? `${Object.keys(preset.numberAssets).length} PNG Assets`
                      : 'Vector Font'}
                  </span>
                </div>
              </div>
            </div>

            {/* Actions Bar */}
            <div className="flex items-center justify-between pt-3 border-t border-white/[0.06]">
              <button
                type="button"
                onClick={() => {
                  setEditingPreset({
                    ...preset,
                    hasSmallChestNumber: Boolean(preset.hasSmallChestNumber),
                    smallChestNumberHeightInches:
                      preset.smallChestNumberHeightInches != null
                        ? Number(preset.smallChestNumberHeightInches)
                        : 3.0,
                  });
                  setIsCreating(false);
                }}
                title={`Edit specifications and assets for ${preset.code}`}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#383838] hover:bg-[#4D4D4D] text-xs font-semibold text-[#DEDEDE] transition-colors cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5 text-[#F25623]" strokeWidth={1.75} />
                <span>Edit Specs</span>
              </button>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleDuplicate(preset)}
                  className="p-2 text-[#9E9E9E] hover:text-[#DEDEDE] rounded-xl hover:bg-[#3A3A3A] transition-colors cursor-pointer"
                  title="Duplicate Preset"
                >
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(preset.id, preset.code)}
                  className="p-2 text-[#9E9E9E] hover:text-[#EB5757] rounded-xl hover:bg-[#EB5757]/12 transition-colors cursor-pointer"
                  title="Delete Preset"
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Empty State */}
      {filteredPresets.length === 0 && (
        <div className="bento-card text-center py-16 p-8 flex flex-col items-center justify-center">
          <Palette className="w-12 h-12 text-[#666666] mb-3" strokeWidth={1.75} />
          <h3 className="text-base font-bold text-[#DEDEDE] mb-1">
            {searchTerm || selectedLeague !== 'All' ? 'No Matching Presets Found' : 'No Design Presets Available'}
          </h3>
          <p className="text-xs text-[#8E8E8E] font-mono max-w-md mb-6">
            {searchTerm || selectedLeague !== 'All'
              ? 'Try adjusting your search terms or league filter.'
              : 'Add your custom jersey fonts, colors, and digit PNG assets by clicking the button below.'}
          </p>
          <button
            type="button"
            onClick={handleCreateNew}
            className="flex items-center gap-2 px-5 py-2.5 bg-[#F25623] hover:bg-[#E04A19] text-white font-semibold text-xs rounded-xl shadow-md transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" strokeWidth={1.75} />
            <span>Add Your First Design Code</span>
          </button>
        </div>
      )}

      {/* Edit / Create Preset Modal */}
      {editingPreset && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <div className="bento-shell max-w-2xl w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-white/[0.06] bg-[#242424] shrink-0">
              <h2 className="text-sm sm:text-base font-bold text-[#DEDEDE] flex items-center gap-2.5 min-w-0 pr-3">
                <Palette className="w-5 h-5 text-[#F25623] shrink-0" strokeWidth={1.75} />
                <span className="truncate">{isCreating ? 'Create New Design Preset' : `Edit Preset: ${editingPreset.code}`}</span>
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                title="Close modal"
                onClick={() => {
                  setEditingPreset(null);
                  setIsCreating(false);
                }}
                className="p-2 text-[#9E9E9E] hover:text-white rounded-xl hover:bg-[#3A3A3A] transition-colors shrink-0 cursor-pointer"
              >
                <X className="w-5 h-5" strokeWidth={1.75} />
              </button>
            </div>

            <form onSubmit={handleSavePreset} className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4 space-y-4">
              {/* Top Form Fields */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-semibold text-[#BDBDBD] mb-1.5">
                    Design Code (Matching Key)
                  </label>
                  <input
                    type="text"
                    required
                    value={editingPreset.code}
                    onChange={(e) => setEditingPreset({ ...editingPreset, code: e.target.value.toUpperCase() })}
                    className="w-full bg-[#171717] text-[#DEDEDE] px-3 py-2 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none text-xs font-mono"
                    placeholder="e.g. SJ-Y5EMT or BARCELONA 2016-17"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#BDBDBD] mb-1.5">
                    Team Name
                  </label>
                  <input
                    type="text"
                    required
                    value={editingPreset.teamName}
                    onChange={(e) => setEditingPreset({ ...editingPreset, teamName: e.target.value })}
                    className="w-full bg-[#171717] text-[#DEDEDE] px-3 py-2 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none text-xs font-mono"
                    placeholder="e.g. AC Milan"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#BDBDBD] mb-1.5">
                    League / Category
                  </label>
                  <select
                    value={editingPreset.league}
                    onChange={(e) => setEditingPreset({ ...editingPreset, league: e.target.value })}
                    className="w-full bg-[#171717] text-[#DEDEDE] px-3 py-2 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none text-xs font-mono"
                  >
                    {leagues.filter((l) => l !== 'All').map((lg) => (
                      <option key={lg} value={lg}>
                        {lg}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#BDBDBD] mb-1.5">
                    Season / Era
                  </label>
                  <input
                    type="text"
                    value={editingPreset.season}
                    onChange={(e) => setEditingPreset({ ...editingPreset, season: e.target.value })}
                    className="w-full bg-[#171717] text-[#DEDEDE] px-3 py-2 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none text-xs font-mono"
                    placeholder="e.g. 2024-25 or Classic"
                  />
                </div>
              </div>

              {/* Font Selector & Custom Font Upload */}
              <div className="bento-well p-4">
                <h3 className="text-xs font-semibold text-[#DEDEDE] mb-3 flex items-center gap-2">
                  <Type className="w-4 h-4 text-[#F25623]" strokeWidth={1.75} />
                  <span>Font Specification &amp; Cloudflare R2 Upload</span>
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-medium text-[#9E9E9E] mb-1">
                      Font Family
                    </label>
                    <input
                      type="text"
                      value={editingPreset.fontFamily}
                      onChange={(e) => setEditingPreset({ ...editingPreset, fontFamily: e.target.value })}
                      className="w-full bg-[#242424] text-[#DEDEDE] px-3 py-2 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none text-xs font-mono"
                      placeholder="e.g. Oswald, Bebas Neue, Impact"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-[#9E9E9E] mb-1">
                      Upload Custom Font (.ttf / .woff / .otf) to Cloudflare R2
                    </label>
                    <input
                      type="file"
                      accept=".ttf,.woff,.woff2,.otf"
                      onChange={handleCustomFontUpload}
                      className="text-xs text-[#9E9E9E] file:mr-2.5 file:py-1.5 file:px-3 file:rounded-xl file:border file:border-white/[0.08] file:text-xs file:font-semibold file:bg-[#353535] file:text-[#DEDEDE] hover:file:bg-[#4D4D4D] file:cursor-pointer"
                    />
                  </div>
                </div>
                {uploadFontStatus && (
                  <p className="text-[11px] font-mono text-[#7CD4A0] mt-2.5 flex items-center gap-1.5">
                    <Cloud className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>{uploadFontStatus}</span>
                  </p>
                )}
              </div>

              {/* Specialized Text Shaping & Curved Text Arch Configuration */}
              <div className={`p-4 rounded-2xl border transition-all ${
                editingPreset.curvedTextArch || editingPreset.enableArcPath || editingPreset.textEffect === 'arc'
                  ? 'bg-[#2C2420] border-[#F25623]/40'
                  : 'bento-well'
              }`}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center flex-wrap gap-2">
                      <span className="text-xs font-semibold text-[#DEDEDE] flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-[#F25623]" strokeWidth={1.75} />
                        <span>Curved Text Arch / Enable Arc Path</span>
                      </span>
                      <span className={`text-[10px] font-mono px-2.5 py-0.5 rounded-lg font-semibold ${
                        editingPreset.curvedTextArch || editingPreset.enableArcPath || editingPreset.textEffect === 'arc'
                          ? 'bg-[#F25623]/20 text-[#FF8C66] border border-[#F25623]/40'
                          : 'bg-[#2A2A2A] text-[#9E9E9E] border border-white/[0.06]'
                      }`}>
                        {editingPreset.curvedTextArch || editingPreset.enableArcPath || editingPreset.textEffect === 'arc'
                          ? 'Curved Arc (ON)'
                          : 'OFF (Straight Text)'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#9E9E9E] font-mono">
                      When enabled, name text automatically follows a smooth, proportional, and balanced upward arc curve (matching classic sports jersey arched text).
                    </p>
                  </div>

                  {/* Toggle Switch */}
                  <label className="relative inline-flex items-center cursor-pointer select-none shrink-0" title="Toggle Curved Text Arch">
                    <input
                      type="checkbox"
                      checked={Boolean(editingPreset.curvedTextArch || editingPreset.enableArcPath || editingPreset.textEffect === 'arc')}
                      onChange={(e) => {
                        const isChecked = e.target.checked;
                        setEditingPreset({
                          ...editingPreset,
                          curvedTextArch: isChecked,
                          enableArcPath: isChecked,
                          textEffect: isChecked ? 'arc' : 'none',
                          arcCurvature: editingPreset.arcCurvature || editingPreset.arcAmount || 24,
                          arcAmount: editingPreset.arcAmount || editingPreset.arcCurvature || 24,
                        });
                      }}
                      className="sr-only peer"
                    />
                    <div className="w-12 h-6 bg-[#353535] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-[#DEDEDE] peer-checked:after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#F25623]"></div>
                    <span className="ml-2.5 text-xs font-mono font-bold text-[#DEDEDE]">
                      {Boolean(editingPreset.curvedTextArch || editingPreset.enableArcPath || editingPreset.textEffect === 'arc') ? 'ON' : 'OFF'}
                    </span>
                  </label>
                </div>

                {/* Expanded Controls when Arc Path is Enabled */}
                {(editingPreset.curvedTextArch || editingPreset.enableArcPath || editingPreset.textEffect === 'arc') && (
                  <div className="mt-4 pt-4 border-t border-white/[0.08] space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs font-mono">
                          <span className="text-[#DEDEDE] font-semibold text-[11px]">
                            Arc Curvature Angle:
                          </span>
                          <span className="text-[#FF8C66] font-bold px-2.5 py-0.5 bg-[#171717] rounded-lg border border-white/[0.08]">
                            {editingPreset.arcCurvature || editingPreset.arcAmount || 24}°
                          </span>
                        </div>
                        <input
                          type="range"
                          min="10"
                          max="45"
                          step="1"
                          value={editingPreset.arcCurvature || editingPreset.arcAmount || 24}
                          onChange={(e) => {
                            const val = parseInt(e.target.value) || 24;
                            setEditingPreset({
                              ...editingPreset,
                              arcCurvature: val,
                              arcAmount: val,
                            });
                          }}
                          className="w-full accent-[#F25623] cursor-pointer"
                        />
                        <div className="flex items-center justify-between gap-1.5 pt-1">
                          {[
                            { label: 'Subtle', deg: 15 },
                            { label: 'Classic Jersey', deg: 24 },
                            { label: 'Pronounced', deg: 35 },
                          ].map((presetArch) => {
                            const currentVal = editingPreset.arcCurvature || editingPreset.arcAmount || 24;
                            return (
                              <button
                                key={presetArch.deg}
                                type="button"
                                onClick={() =>
                                  setEditingPreset({
                                    ...editingPreset,
                                    arcCurvature: presetArch.deg,
                                    arcAmount: presetArch.deg,
                                  })
                                }
                                className={`flex-1 py-1.5 px-2 text-[10px] font-mono font-semibold rounded-xl border transition-all cursor-pointer ${
                                  currentVal === presetArch.deg
                                    ? 'bg-[#F25623] text-white border-[#F25623]'
                                    : 'bg-[#1D1D1D] text-[#A8A8A8] border-white/[0.06] hover:text-[#DEDEDE]'
                                }`}
                              >
                                {presetArch.label} ({presetArch.deg}°)
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Live Curved Arc Visual Preview */}
                      <div className="bg-[#171717] p-3 rounded-xl border border-white/[0.06] flex flex-col items-center justify-center relative overflow-hidden h-24">
                        <div className="absolute top-1.5 left-2.5 text-[9px] font-mono text-[#8E8E8E] uppercase">
                          Live Curve Preview (Balanced Arch)
                        </div>
                        <svg className="w-full h-16 overflow-visible" viewBox="0 0 300 60">
                          <defs>
                            <path
                              id={`preview-arc-path-${editingPreset.id}`}
                              d={`M 15,${52 + ((editingPreset.arcCurvature || 24) * 0.35)} Q 150,${16 - ((editingPreset.arcCurvature || 24) * 0.25)} 285,${52 + ((editingPreset.arcCurvature || 24) * 0.35)}`}
                              fill="transparent"
                            />
                          </defs>
                          <text
                            fill={editingPreset.textColor || '#FFFFFF'}
                            stroke={editingPreset.strokeColor || '#000000'}
                            strokeWidth={editingPreset.strokeWidth ? Math.min(3, editingPreset.strokeWidth * 0.4) : 0}
                            style={{
                              fontFamily: editingPreset.fontFamily || 'Oswald, sans-serif',
                              fontWeight: 900,
                              fontSize: '20px',
                              letterSpacing: `${editingPreset.letterSpacing || 2}px`,
                            }}
                          >
                            <textPath
                              href={`#preview-arc-path-${editingPreset.id}`}
                              startOffset="50%"
                              textAnchor="middle"
                            >
                              {editingPreset.teamName ? editingPreset.teamName.toUpperCase().slice(0, 12) : 'RONALDO'}
                            </textPath>
                          </text>
                        </svg>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Small / Chest Numbers (Front of Jersey) Customization */}
              <div
                className={`p-4 rounded-2xl border transition-all duration-300 space-y-4 ${
                  editingPreset.hasSmallChestNumber
                    ? 'bg-[#6FCF97]/[0.08] border-[#6FCF97]/35'
                    : 'bento-well'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div
                      className={`p-2 rounded-xl border transition-colors ${
                        editingPreset.hasSmallChestNumber
                          ? 'bg-[#6FCF97]/15 border-[#6FCF97]/35 text-[#7CD4A0]'
                          : 'bg-[#2A2A2A] border-white/[0.06] text-[#9E9E9E]'
                      }`}
                    >
                      <Shirt className="w-5 h-5" strokeWidth={1.75} />
                    </div>
                    <div>
                      <div className="flex items-center flex-wrap gap-2">
                        <h4 className="text-xs font-semibold text-[#DEDEDE]">
                          Small / Chest Numbers (Front of Jersey)
                        </h4>
                        <span
                          className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded-lg border transition-colors ${
                            editingPreset.hasSmallChestNumber
                              ? 'bg-[#6FCF97]/15 text-[#98E2B7] border-[#6FCF97]/35'
                              : 'bg-[#2A2A2A] text-[#8E8E8E] border-white/[0.06]'
                          }`}
                        >
                          {editingPreset.hasSmallChestNumber ? 'CHEST NUMBER ON' : 'OFF (BACK NUMBER ONLY)'}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#9E9E9E] font-mono mt-0.5">
                        Automatically copies the main jersey number and creates a secondary, smaller chest/front number (similar to World Cup jerseys, while large number stays on back).
                      </p>
                    </div>
                  </div>

                  {/* Toggle Switch */}
                  <label className="relative inline-flex items-center cursor-pointer select-none shrink-0 ml-4" title="Toggle Front Chest Number">
                    <input
                      type="checkbox"
                      checked={Boolean(editingPreset.hasSmallChestNumber)}
                      onChange={(e) => {
                        const isChecked = e.target.checked;
                        setEditingPreset({
                          ...editingPreset,
                          hasSmallChestNumber: isChecked,
                          smallChestNumberHeightInches: isChecked
                            ? (editingPreset.smallChestNumberHeightInches || 3.0)
                            : editingPreset.smallChestNumberHeightInches,
                        });
                      }}
                      className="sr-only peer"
                    />
                    <div className="w-12 h-6 bg-[#353535] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-[#DEDEDE] peer-checked:after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#5FB884]"></div>
                    <span className="ml-2 text-xs font-mono font-bold text-[#DEDEDE] min-w-[32px]">
                      {editingPreset.hasSmallChestNumber ? 'ON' : 'OFF'}
                    </span>
                  </label>
                </div>

                {/* Secondary input and controls revealed when Toggle is ON */}
                {editingPreset.hasSmallChestNumber && (
                  <div className="pt-3 border-t border-white/[0.08] space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Height in Inches Input & Quick Presets */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="block text-[11px] font-semibold text-[#7CD4A0]">
                            Front Chest Number Height (Inches)
                          </label>
                          <span className="text-[11px] font-mono font-bold text-[#DEDEDE] bg-[#171717] border border-[#6FCF97]/30 px-2 py-0.5 rounded-lg">
                            {(editingPreset.smallChestNumberHeightInches || 3.0).toFixed(1)}″
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            step="0.1"
                            min="1.0"
                            max="6.0"
                            value={editingPreset.smallChestNumberHeightInches ?? 3.0}
                            onChange={(e) => {
                              const val = parseFloat(e.target.value) || 3.0;
                              setEditingPreset({
                                ...editingPreset,
                                smallChestNumberHeightInches: val,
                              });
                            }}
                            className="w-full bg-[#171717] text-[#DEDEDE] px-3 py-2 rounded-xl border border-[#6FCF97]/35 focus:border-[#7CD4A0] focus:outline-none text-xs font-mono font-bold"
                            placeholder="3.0"
                          />
                          <span className="text-xs font-mono text-[#9E9E9E]">Inches</span>
                        </div>

                        {/* Quick Size Preset Buttons */}
                        <div className="flex items-center justify-between gap-1.5 pt-1">
                          {[
                            { label: '2.5″', size: 2.5 },
                            { label: '3.0″ (Standard)', size: 3.0 },
                            { label: '3.5″ (World Cup)', size: 3.5 },
                            { label: '4.0″', size: 4.0 },
                          ].map((item) => {
                            const currentVal = editingPreset.smallChestNumberHeightInches ?? 3.0;
                            const isSelected = Math.abs(currentVal - item.size) < 0.05;
                            return (
                              <button
                                key={item.size}
                                type="button"
                                onClick={() =>
                                  setEditingPreset({
                                    ...editingPreset,
                                    smallChestNumberHeightInches: item.size,
                                  })
                                }
                                className={`flex-1 py-1.5 px-1.5 text-[10px] font-mono font-semibold rounded-xl border transition-all cursor-pointer ${
                                  isSelected
                                    ? 'bg-[#6FCF97]/25 text-[#98E2B7] border-[#6FCF97]/50'
                                    : 'bg-[#171717] text-[#9E9E9E] border-white/[0.06] hover:text-[#DEDEDE]'
                                }`}
                              >
                                {item.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Live Scale Visual Comparison */}
                      <div className="bg-[#171717] p-3 rounded-xl border border-white/[0.06] flex flex-col items-center justify-center relative overflow-hidden min-h-[100px]">
                        <div className="absolute top-1.5 left-2.5 text-[9px] font-mono text-[#8E8E8E] uppercase">
                          Scale Comparison (Back vs Chest)
                        </div>

                        <div className="flex items-end justify-center space-x-6 pt-3">
                          {/* Back Number Preview */}
                          <div className="flex flex-col items-center">
                            {editingPreset.numberAssets && (editingPreset.numberAssets['7'] || Object.values(editingPreset.numberAssets)[0]) ? (
                              <img
                                src={editingPreset.numberAssets['7'] || Object.values(editingPreset.numberAssets)[0]}
                                alt="Back Digit"
                                className="h-14 object-contain filter drop-shadow"
                              />
                            ) : (
                              <div
                                className="font-black text-center"
                                style={{
                                  fontFamily: editingPreset.numberStyle?.fontFamily || editingPreset.fontFamily,
                                  color: editingPreset.numberStyle?.fillColor || editingPreset.textColor,
                                  WebkitTextStroke: `${(editingPreset.numberStyle?.strokeWidth || 4) / 3}px ${editingPreset.numberStyle?.strokeColor || editingPreset.strokeColor}`,
                                  fontSize: '44px',
                                  lineHeight: '1',
                                }}
                              >
                                7
                              </div>
                            )}
                            <div className="text-[9px] font-mono text-[#9E9E9E] mt-1">
                              Back: <span className="text-[#DEDEDE] font-bold">{(editingPreset.defaultNumberHeightInches || 9.5).toFixed(1)}″</span>
                            </div>
                          </div>

                          {/* Front Chest Number Preview */}
                          <div className="flex flex-col items-center pl-4 border-l border-white/[0.08]">
                            {editingPreset.numberAssets && (editingPreset.numberAssets['7'] || Object.values(editingPreset.numberAssets)[0]) ? (
                              <img
                                src={editingPreset.numberAssets['7'] || Object.values(editingPreset.numberAssets)[0]}
                                alt="Chest Digit"
                                style={{
                                  height: `${Math.max(16, 56 * ((editingPreset.smallChestNumberHeightInches || 3.0) / (editingPreset.defaultNumberHeightInches || 9.5)))}px`,
                                }}
                                className="object-contain filter drop-shadow"
                              />
                            ) : (
                              <div
                                className="font-black text-center"
                                style={{
                                  fontFamily: editingPreset.numberStyle?.fontFamily || editingPreset.fontFamily,
                                  color: editingPreset.numberStyle?.fillColor || editingPreset.textColor,
                                  WebkitTextStroke: `${Math.max(1, (editingPreset.numberStyle?.strokeWidth || 4) / 6)}px ${editingPreset.numberStyle?.strokeColor || editingPreset.strokeColor}`,
                                  fontSize: `${Math.max(14, 44 * ((editingPreset.smallChestNumberHeightInches || 3.0) / (editingPreset.defaultNumberHeightInches || 9.5)))}px`,
                                  lineHeight: '1',
                                }}
                              >
                                7
                              </div>
                            )}
                            <div className="text-[9px] font-mono text-[#7CD4A0] mt-1 font-bold">
                              Chest: <span>{(editingPreset.smallChestNumberHeightInches || 3.0).toFixed(1)}″</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Smart Bulk Folder & Multi-File Auto-Importer */}
              <div className="bento-well p-4 border-[#F25623]/25 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-semibold text-[#DEDEDE] flex items-center gap-2">
                      <FolderUp className="w-4 h-4 text-[#F25623]" strokeWidth={1.75} />
                      <span>Bulk Folder / Multi-File Auto-Importer</span>
                    </h3>
                    <p className="text-[11px] text-[#9E9E9E] font-mono mt-0.5">
                      Upload an entire folder or select multiple images for Numbers (0-9) and Letters (A-Z). Files like <span className="text-[#FF8C66] font-bold">0.png–9.png</span> auto-map to digits and <span className="text-[#FF8C66] font-bold">A.png–Z.png</span> auto-map to name letters!
                    </p>
                  </div>

                  {/* Master upload action buttons */}
                  <div className="flex items-center gap-2 shrink-0">
                    <label
                      title="Upload a folder containing 0-9 & A-Z PNG files"
                      className="cursor-pointer px-3 py-2 bg-[#F25623] hover:bg-[#E04A19] text-white text-xs font-semibold rounded-xl shadow-sm flex items-center gap-1.5 transition-all"
                    >
                      <Folder className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>Upload Folder</span>
                      <input
                        type="file"
                        {...({ webkitdirectory: '', directory: '', multiple: true } as any)}
                        onChange={(e) => {
                          handleBulkAssetUpload(e.target.files, 'all');
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>

                    <label
                      title="Select multiple digit and letter image files"
                      className="cursor-pointer px-3 py-2 bg-[#353535] hover:bg-[#4D4D4D] text-[#DEDEDE] border border-white/[0.08] text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-all"
                    >
                      <Files className="w-3.5 h-3.5 text-[#F25623]" strokeWidth={1.75} />
                      <span>Select Files</span>
                      <input
                        type="file"
                        multiple
                        accept="image/png,image/svg+xml,image/webp,image/jpeg"
                        onChange={(e) => {
                          handleBulkAssetUpload(e.target.files, 'all');
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                {/* Real-time Progress Bar & Status */}
                {bulkUploadProgress.isActive && (
                  <div className="bg-[#171717] p-3 rounded-xl border border-white/[0.06] text-xs font-mono space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <div className="flex items-center gap-2">
                        {bulkUploadProgress.status === 'processing' && (
                          <Loader2 className="w-3.5 h-3.5 text-[#F25623] animate-spin" strokeWidth={1.75} />
                        )}
                        {bulkUploadProgress.status === 'done' && (
                          <CheckCheck className="w-3.5 h-3.5 text-[#7CD4A0]" strokeWidth={1.75} />
                        )}
                        {bulkUploadProgress.status === 'error' && (
                          <AlertCircle className="w-3.5 h-3.5 text-[#EB5757]" strokeWidth={1.75} />
                        )}
                        <span className="text-[#DEDEDE]">{bulkUploadProgress.message}</span>
                      </div>

                      <span className="text-[#9E9E9E] font-bold">
                        {bulkUploadProgress.totalFiles > 0
                          ? `${Math.round((bulkUploadProgress.currentFileIndex / bulkUploadProgress.totalFiles) * 100)}%`
                          : ''}
                      </span>
                    </div>

                    {bulkUploadProgress.totalFiles > 0 && (
                      <div className="w-full bg-[#2A2A2A] rounded-full h-1.5 overflow-hidden">
                        <div
                          className={`h-full transition-all duration-200 ${
                            bulkUploadProgress.status === 'done' ? 'bg-[#6FCF97]' : 'bg-[#F25623]'
                          }`}
                          style={{
                            width: `${(bulkUploadProgress.currentFileIndex / bulkUploadProgress.totalFiles) * 100}%`,
                          }}
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#9E9E9E] pt-1">
                      <div className="flex items-center gap-2.5">
                        <span className="px-2 py-0.5 rounded-lg bg-[#2A2A2A] text-[#DEDEDE] border border-white/[0.06]">
                          Numbers Mapped: <strong>{bulkUploadProgress.matchedNumbers}</strong>
                        </span>
                        <span className="px-2 py-0.5 rounded-lg bg-[#2A2A2A] text-[#DEDEDE] border border-white/[0.06]">
                          Letters Mapped: <strong>{bulkUploadProgress.matchedLetters}</strong>
                        </span>
                      </div>

                      {bulkUploadProgress.unmatchedFiles.length > 0 && (
                        <span className="text-[#E8C468]">
                          {bulkUploadProgress.unmatchedFiles.length} file(s) skipped (not named 0-9 or A-Z)
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Number PNG Asset Grid (0-9) */}
              <div className="bento-well p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
                  <div>
                    <h3 className="text-xs font-semibold text-[#DEDEDE] flex items-center gap-2">
                      <FileImage className="w-4 h-4 text-[#F25623]" strokeWidth={1.75} />
                      <span>Upload Number PNG Assets (0-9) to Cloudflare R2</span>
                    </h3>
                    <p className="text-[10px] text-[#8E8E8E] font-mono mt-0.5">
                      High-res transparent PNGs stored in Cloudflare R2 and served globally.
                    </p>
                  </div>
                  <div className="flex items-center flex-wrap gap-1.5">
                    <label
                      className="cursor-pointer px-2.5 py-1 bg-[#2E2E2E] hover:bg-[#404040] text-[#DEDEDE] text-[10px] font-semibold rounded-xl border border-white/[0.06] flex items-center gap-1 transition-colors"
                      title="Upload a folder containing 0.png - 9.png"
                    >
                      <Folder className="w-3 h-3 text-[#F25623]" strokeWidth={1.75} />
                      <span>Folder (0-9)</span>
                      <input
                        type="file"
                        {...({ webkitdirectory: '', directory: '', multiple: true } as any)}
                        onChange={(e) => {
                          handleBulkAssetUpload(e.target.files, 'numbers');
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    <label
                      className="cursor-pointer px-2.5 py-1 bg-[#2E2E2E] hover:bg-[#404040] text-[#DEDEDE] text-[10px] font-semibold rounded-xl border border-white/[0.06] flex items-center gap-1 transition-colors"
                      title="Select multiple digit files (0-9)"
                    >
                      <Files className="w-3 h-3 text-[#F25623]" strokeWidth={1.75} />
                      <span>Files</span>
                      <input
                        type="file"
                        multiple
                        accept="image/png,image/svg+xml,image/webp,image/jpeg"
                        onChange={(e) => {
                          handleBulkAssetUpload(e.target.files, 'numbers');
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={handleGenerateSampleNumberAssets}
                      className="px-2.5 py-1 bg-[#2E2E2E] hover:bg-[#404040] text-[#DEDEDE] text-[10px] font-semibold rounded-xl border border-white/[0.06] flex items-center gap-1 transition-colors cursor-pointer"
                      title="Auto-generate matching sample vector number graphics for digits 0-9"
                    >
                      <Sparkles className="w-3 h-3 text-[#E8C468]" strokeWidth={1.75} />
                      <span>Sample 0-9</span>
                    </button>
                    {editingPreset.numberAssets && Object.keys(editingPreset.numberAssets).length > 0 && (
                      <button
                        type="button"
                        onClick={() => setEditingPreset({ ...editingPreset, numberAssets: {} })}
                        title="Remove all number PNG assets"
                        className="px-2.5 py-1 bg-[#242424] hover:bg-[#EB5757]/15 text-[#9E9E9E] hover:text-[#EB5757] text-[10px] font-semibold rounded-xl border border-white/[0.06] cursor-pointer"
                      >
                        Clear All
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-5 sm:grid-cols-10 gap-2 pt-1">
                  {['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => {
                    const hasAsset = editingPreset.numberAssets && editingPreset.numberAssets[digit];
                    const isUploadingThis = uploadingAssetKey === `num-${digit}`;
                    return (
                      <div
                        key={digit}
                        className={`relative group bg-[#242424] border ${
                          hasAsset ? 'border-[#F25623]/45' : 'border-white/[0.06] hover:border-white/[0.15]'
                        } rounded-xl p-1.5 flex flex-col items-center justify-between min-h-[90px] transition-all`}
                      >
                        <span className="text-[10px] font-mono font-bold text-[#9E9E9E] bg-[#171717] px-1.5 py-0.2 rounded-md border border-white/[0.06]">
                          {digit}
                        </span>

                        <div className="my-1 flex items-center justify-center h-9 w-full">
                          {isUploadingThis ? (
                            <Loader2 className="w-4 h-4 text-[#F25623] animate-spin" strokeWidth={1.75} />
                          ) : hasAsset ? (
                            <img
                              src={hasAsset}
                              alt={`Digit ${digit}`}
                              className="max-h-9 max-w-full object-contain filter drop-shadow"
                            />
                          ) : (
                            <span className="text-[#555555] font-mono text-xs font-bold">{digit}</span>
                          )}
                        </div>

                        <div className="flex items-center space-x-1 w-full justify-center">
                          <label className="cursor-pointer text-[9px] font-semibold bg-[#353535] hover:bg-[#F25623] hover:text-white text-[#DEDEDE] px-1.5 py-0.5 rounded-lg border border-white/[0.06] transition-all text-center w-full truncate">
                            {hasAsset ? 'Change' : '+ R2'}
                            <input
                              type="file"
                              accept="image/png,image/svg+xml,image/webp"
                              onChange={(e) => handleNumberAssetUpload(digit, e)}
                              className="hidden"
                            />
                          </label>
                          {hasAsset && (
                            <button
                              type="button"
                              onClick={() => handleClearNumberAsset(digit)}
                              className="text-[#8E8E8E] hover:text-[#EB5757] p-0.5 cursor-pointer"
                              title="Remove graphic"
                            >
                              <X className="w-3 h-3" strokeWidth={1.75} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Letter PNG Asset Grid (A-Z + Special: Ö, É, A') */}
              <div className="bento-well p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
                  <div>
                    <h3 className="text-xs font-semibold text-[#DEDEDE] flex items-center gap-2">
                      <ImageIcon className="w-4 h-4 text-[#F25623]" strokeWidth={1.75} />
                      <span>Upload Letter &amp; Special Character Assets (A-Z, Ö, É, A') to Cloudflare R2</span>
                    </h3>
                    <p className="text-[10px] text-[#8E8E8E] font-mono mt-0.5">
                      Custom PNG cuts for A-Z letters and special characters (Ö, É, A') saved in R2.
                    </p>
                  </div>
                  <div className="flex items-center flex-wrap gap-1.5">
                    <label
                      className="cursor-pointer px-2.5 py-1 bg-[#2E2E2E] hover:bg-[#404040] text-[#DEDEDE] text-[10px] font-semibold rounded-xl border border-white/[0.06] flex items-center gap-1 transition-colors"
                      title="Upload a folder containing letter assets (A-Z, Ö, É, A')"
                    >
                      <Folder className="w-3 h-3 text-[#F25623]" strokeWidth={1.75} />
                      <span>Folder</span>
                      <input
                        type="file"
                        {...({ webkitdirectory: '', directory: '', multiple: true } as any)}
                        onChange={(e) => {
                          handleBulkAssetUpload(e.target.files, 'letters');
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    <label
                      className="cursor-pointer px-2.5 py-1 bg-[#2E2E2E] hover:bg-[#404040] text-[#DEDEDE] text-[10px] font-semibold rounded-xl border border-white/[0.06] flex items-center gap-1 transition-colors"
                      title="Select multiple letter files (A-Z)"
                    >
                      <Files className="w-3 h-3 text-[#F25623]" strokeWidth={1.75} />
                      <span>Files</span>
                      <input
                        type="file"
                        multiple
                        accept="image/png,image/svg+xml,image/webp,image/jpeg"
                        onChange={(e) => {
                          handleBulkAssetUpload(e.target.files, 'letters');
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={handleGenerateSampleLetterAssets}
                      className="px-2.5 py-1 bg-[#2E2E2E] hover:bg-[#404040] text-[#DEDEDE] text-[10px] font-semibold rounded-xl border border-white/[0.06] flex items-center gap-1 transition-colors cursor-pointer"
                      title="Auto-generate sample A-Z vector letter graphics"
                    >
                      <Sparkles className="w-3 h-3 text-[#E8C468]" strokeWidth={1.75} />
                      <span>Sample A-Z</span>
                    </button>
                    {editingPreset.letterAssets && Object.keys(editingPreset.letterAssets).length > 0 && (
                      <button
                        type="button"
                        onClick={() => setEditingPreset({ ...editingPreset, letterAssets: {} })}
                        title="Remove all letter PNG assets"
                        className="px-2.5 py-1 bg-[#242424] hover:bg-[#EB5757]/15 text-[#9E9E9E] hover:text-[#EB5757] text-[10px] font-semibold rounded-xl border border-white/[0.06] cursor-pointer"
                      >
                        Clear All
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-6 sm:grid-cols-10 md:grid-cols-15 gap-1.5 max-h-52 overflow-y-auto p-2 bg-[#171717] rounded-xl border border-white/[0.05]">
                  {ALL_LETTER_KEYS.map((letter) => {
                    const hasAsset = editingPreset.letterAssets && editingPreset.letterAssets[letter];
                    const isUploadingThis = uploadingAssetKey === `let-${letter}`;
                    const isSpecialChar = ['Ö', 'É', "A'"].includes(letter);
                    return (
                      <div
                        key={letter}
                        className={`relative group bg-[#242424] border ${
                          hasAsset
                            ? isSpecialChar ? 'border-[#E2B93B]/60' : 'border-[#F25623]/45'
                            : isSpecialChar ? 'border-[#E2B93B]/25 bg-[#E2B93B]/[0.05]' : 'border-white/[0.06] hover:border-white/[0.15]'
                        } rounded-xl p-1 flex flex-col items-center justify-between min-h-[75px] transition-all`}
                      >
                        <span className={`text-[9px] font-mono font-bold ${isSpecialChar ? 'text-[#E8C468] border-[#E2B93B]/30 bg-[#171717]' : 'text-[#9E9E9E] border-white/[0.06] bg-[#171717]'} px-1 rounded border`}>
                          {letter}
                        </span>

                        <div className="my-0.5 flex items-center justify-center h-6 w-full">
                          {isUploadingThis ? (
                            <Loader2 className="w-3 h-3 text-[#F25623] animate-spin" strokeWidth={1.75} />
                          ) : hasAsset ? (
                            <img
                              src={hasAsset}
                              alt={`Letter ${letter}`}
                              className="max-h-6 max-w-full object-contain filter drop-shadow"
                            />
                          ) : (
                            <span className={`${isSpecialChar ? 'text-[#E8C468]/70' : 'text-[#555555]'} font-mono text-[10px] font-bold`}>{letter}</span>
                          )}
                        </div>

                        <div className="flex items-center space-x-1 w-full justify-center">
                          <label className={`cursor-pointer text-[8px] font-semibold ${isSpecialChar ? 'bg-[#E2B93B]/15 hover:bg-[#E2B93B]/30 text-[#E8C468] border-[#E2B93B]/25' : 'bg-[#353535] hover:bg-[#F25623] hover:text-white text-[#DEDEDE] border-white/[0.06]'} px-1 py-0.5 rounded-md border transition-all text-center w-full truncate`}>
                            {hasAsset ? 'Edit' : '+R2'}
                            <input
                              type="file"
                              accept="image/png,image/svg+xml,image/webp"
                              onChange={(e) => handleLetterAssetUpload(letter, e)}
                              className="hidden"
                            />
                          </label>
                          {hasAsset && (
                            <button
                              type="button"
                              onClick={() => handleClearLetterAsset(letter)}
                              title={`Remove ${letter} asset`}
                              className="text-[#8E8E8E] hover:text-[#EB5757] p-0.5 cursor-pointer"
                            >
                              <X className="w-2.5 h-2.5" strokeWidth={1.75} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Dedicated Dot (.) PNG Asset Upload Section */}
              <div className="bento-well p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-semibold text-[#E8C468] flex items-center gap-2">
                      <ImageIcon className="w-4 h-4" strokeWidth={1.75} />
                      <span>Upload Dot / Period Asset ( . ) to Cloudflare R2</span>
                    </h3>
                    <p className="text-[10px] text-[#8E8E8E] font-mono mt-0.5">
                      Used automatically for initials &amp; dots in jersey names (e.g., C.RONALDO, R.SHOFIK, SS.SOJIB).
                    </p>
                  </div>

                  <div className="flex items-center space-x-3 bg-[#242424] px-3 py-2 rounded-xl border border-white/[0.06]">
                    <div className="flex flex-col items-center justify-center w-12 h-12 rounded-xl bg-[#171717] border border-white/[0.08] p-1.5 relative">
                      <span className="absolute -top-1.5 -left-1.5 text-[9px] font-mono font-bold bg-[#E2B93B]/20 text-[#E8C468] border border-[#E2B93B]/35 px-1 rounded">
                        .
                      </span>
                      {uploadingAssetKey === 'let-.' ? (
                        <Loader2 className="w-4 h-4 text-[#E8C468] animate-spin" strokeWidth={1.75} />
                      ) : editingPreset.letterAssets?.['.'] ? (
                        <img
                          src={editingPreset.letterAssets['.']}
                          alt="Dot Asset (.)"
                          className="max-h-8 max-w-full object-contain filter drop-shadow"
                        />
                      ) : (
                        <span className="text-[#8E8E8E] font-mono text-lg font-black leading-none">.</span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="cursor-pointer px-3 py-1.5 bg-[#E2B93B]/15 hover:bg-[#E2B93B]/25 text-[#E8C468] text-[11px] font-semibold rounded-xl border border-[#E2B93B]/35 transition-all">
                        {editingPreset.letterAssets?.['.'] ? 'Edit Dot PNG' : '+ Upload Dot PNG'}
                        <input
                          type="file"
                          accept="image/png,image/svg+xml,image/webp,image/jpeg"
                          onChange={(e) => handleLetterAssetUpload('.', e)}
                          className="hidden"
                        />
                      </label>
                      {editingPreset.letterAssets?.['.'] && (
                        <button
                          type="button"
                          onClick={() => handleClearLetterAsset('.')}
                          className="px-2.5 py-1.5 bg-[#1D1D1D] hover:bg-[#EB5757]/15 text-[#9E9E9E] hover:text-[#EB5757] text-[11px] font-semibold rounded-xl border border-white/[0.06] flex items-center gap-1 cursor-pointer"
                          title="Remove dot asset"
                        >
                          <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                          <span>Clear</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Color & Stroke Specifications */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 bento-well p-4">
                <div>
                  <label className="block text-[11px] font-medium text-[#9E9E9E] mb-1.5">
                    Text Fill Color
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={editingPreset.textColor}
                      onChange={(e) => setEditingPreset({ ...editingPreset, textColor: e.target.value })}
                      className="w-8 h-8 rounded-lg border border-white/[0.12] bg-transparent cursor-pointer"
                    />
                    <input
                      type="text"
                      value={editingPreset.textColor}
                      onChange={(e) => setEditingPreset({ ...editingPreset, textColor: e.target.value })}
                      className="w-full bg-[#242424] text-[#DEDEDE] px-2 py-1.5 rounded-xl border border-white/[0.08] text-xs font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#9E9E9E] mb-1.5">
                    Outer Stroke Color
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={editingPreset.strokeColor}
                      onChange={(e) => setEditingPreset({ ...editingPreset, strokeColor: e.target.value })}
                      className="w-8 h-8 rounded-lg border border-white/[0.12] bg-transparent cursor-pointer"
                    />
                    <input
                      type="text"
                      value={editingPreset.strokeColor}
                      onChange={(e) => setEditingPreset({ ...editingPreset, strokeColor: e.target.value })}
                      className="w-full bg-[#242424] text-[#DEDEDE] px-2 py-1.5 rounded-xl border border-white/[0.08] text-xs font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#9E9E9E] mb-1.5">
                    Outer Stroke (PX)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="20"
                    value={editingPreset.strokeWidth}
                    onChange={(e) => setEditingPreset({ ...editingPreset, strokeWidth: parseInt(e.target.value) || 0 })}
                    className="w-full bg-[#242424] text-[#DEDEDE] px-3 py-1.5 rounded-xl border border-white/[0.08] text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#9E9E9E] mb-1.5">
                    Text Effect
                  </label>
                  <select
                    value={editingPreset.curvedTextArch || editingPreset.enableArcPath || editingPreset.textEffect === 'arc' ? 'arc' : editingPreset.textEffect}
                    onChange={(e) => {
                      const newEffect = e.target.value as any;
                      const isArc = newEffect === 'arc';
                      setEditingPreset({
                        ...editingPreset,
                        textEffect: newEffect,
                        curvedTextArch: isArc,
                        enableArcPath: isArc,
                        arcCurvature: editingPreset.arcCurvature || editingPreset.arcAmount || 24,
                        arcAmount: editingPreset.arcAmount || editingPreset.arcCurvature || 24,
                      });
                    }}
                    className="w-full bg-[#242424] text-[#DEDEDE] px-3 py-1.5 rounded-xl border border-white/[0.08] text-xs font-mono"
                  >
                    <option value="none">Flat (Standard Line)</option>
                    <option value="arc">Curved Arch (Upward Arc Path)</option>
                    <option value="italic">Italic Slant</option>
                    <option value="drop-shadow">Drop Shadow</option>
                  </select>
                </div>

                {editingPreset.textEffect === 'arc' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-[#FF8C66] mb-1">
                      Arc Curve Angle: <strong>{editingPreset.arcAmount || 15}°</strong>
                    </label>
                    <input
                      type="range"
                      min="5"
                      max="45"
                      value={editingPreset.arcAmount || 15}
                      onChange={(e) =>
                        setEditingPreset({ ...editingPreset, arcAmount: parseInt(e.target.value) || 15 })
                      }
                      className="w-full accent-[#F25623] cursor-pointer my-1"
                    />
                  </div>
                )}
              </div>

              {/* Default Dimensions */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bento-well p-4">
                <div>
                  <label className="block text-[11px] font-medium text-[#9E9E9E] mb-1">
                    Name Width (Inches)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={editingPreset.defaultNameWidthInches}
                    onChange={(e) =>
                      setEditingPreset({ ...editingPreset, defaultNameWidthInches: parseFloat(e.target.value) || 12.0 })
                    }
                    className="w-full bg-[#242424] text-[#DEDEDE] px-3 py-2 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#9E9E9E] mb-1">
                    Name Height (Inches)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={editingPreset.defaultNameHeightInches}
                    onChange={(e) =>
                      setEditingPreset({ ...editingPreset, defaultNameHeightInches: parseFloat(e.target.value) || 2.2 })
                    }
                    className="w-full bg-[#242424] text-[#DEDEDE] px-3 py-2 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#9E9E9E] mb-1">
                    Number Height (Inches)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={editingPreset.defaultNumberHeightInches}
                    onChange={(e) =>
                      setEditingPreset({ ...editingPreset, defaultNumberHeightInches: parseFloat(e.target.value) || 9.5 })
                    }
                    className="w-full bg-[#242424] text-[#DEDEDE] px-3 py-2 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#9E9E9E] mb-1">
                    Letter Spacing (PX)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={typeof editingPreset.letterSpacing === 'number' ? editingPreset.letterSpacing : 3}
                    onChange={(e) =>
                      setEditingPreset({ ...editingPreset, letterSpacing: parseFloat(e.target.value) || 0 })
                    }
                    className="w-full bg-[#242424] text-[#DEDEDE] px-3 py-2 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#BDBDBD] mb-1.5">
                  Notes / Description
                </label>
                <input
                  type="text"
                  value={editingPreset.notes || ''}
                  onChange={(e) => setEditingPreset({ ...editingPreset, notes: e.target.value })}
                  className="w-full bg-[#171717] text-[#DEDEDE] px-3 py-2 rounded-xl border border-white/[0.08] focus:border-[#F25623]/70 focus:outline-none text-xs font-mono placeholder:text-[#666666]"
                  placeholder="e.g. Official club font specification"
                />
              </div>

              </div>

              <div className="flex items-center justify-end gap-3 px-5 sm:px-6 py-3.5 border-t border-white/[0.06] bg-[#242424] shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setEditingPreset(null);
                    setIsCreating(false);
                  }}
                  className="px-4 py-2 text-[#A8A8A8] hover:text-[#DEDEDE] rounded-xl hover:bg-[#353535] text-xs font-semibold transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingCloud}
                  className="px-5 sm:px-6 py-2.5 bg-[#F25623] text-white font-semibold rounded-xl shadow-md hover:bg-[#E04A19] text-xs flex items-center gap-2 disabled:opacity-50 transition-all cursor-pointer"
                >
                  {isSavingCloud ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                      <span>Saving to Cloudflare D1 &amp; R2...</span>
                    </>
                  ) : (
                    <>
                      <UploadCloud className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>Save Preset Specification</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cloudflare D1 & R2 Diagnostics and Schema Repair Modal */}
      {showDiagnostics && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <div className="bento-shell w-full max-w-3xl max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden font-mono text-xs">
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-white/[0.06] bg-[#242424] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0 pr-3">
                <Database className="w-5 h-5 text-[#F25623] shrink-0" strokeWidth={1.75} />
                <h2 className="text-sm sm:text-base font-bold text-[#DEDEDE] font-sans truncate">
                  Cloudflare D1 &amp; R2 Diagnostics &amp; Schema Repair
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close diagnostics"
                title="Close diagnostics"
                onClick={() => setShowDiagnostics(false)}
                className="p-2 text-[#9E9E9E] hover:text-white rounded-xl hover:bg-[#3A3A3A] shrink-0 cursor-pointer"
              >
                <X className="w-5 h-5" strokeWidth={1.75} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-5 space-y-5">
              {/* Status Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bento-well p-4">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[#9E9E9E] uppercase text-[10px] font-bold">D1 Database Status</span>
                    <span
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase ${
                        diagnosticsData?.d1Connected ? 'bg-[#6FCF97]/15 text-[#7CD4A0]' : 'bg-[#EB5757]/15 text-[#F29B9B]'
                      }`}
                    >
                      {diagnosticsData?.d1Connected ? 'Connected' : 'Offline / Error'}
                    </span>
                  </div>
                  <p className="text-[#DEDEDE] font-bold">{diagnosticsData?.d1DatabaseName || 'spideyjerseydtf (MY_DB)'}</p>
                  <p className="text-[#8E8E8E] text-[11px] mt-1">
                    Presets stored in D1: <strong className="text-[#DEDEDE]">{diagnosticsData?.presetCount ?? '—'}</strong>
                  </p>
                  {diagnosticsData?.d1Error && (
                    <p className="text-[#F29B9B] text-[11px] mt-2 bg-[#EB5757]/10 p-2 rounded-xl border border-[#EB5757]/25">
                      Error: {diagnosticsData.d1Error}
                    </p>
                  )}
                </div>

                <div className="bento-well p-4">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[#9E9E9E] uppercase text-[10px] font-bold">R2 Storage Bucket</span>
                    <span
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase ${
                        diagnosticsData?.r2BucketBound ? 'bg-[#6FCF97]/15 text-[#7CD4A0]' : 'bg-[#E2B93B]/15 text-[#E8C468]'
                      }`}
                    >
                      {diagnosticsData?.r2BucketBound ? 'Bound' : 'Not Bound'}
                    </span>
                  </div>
                  <p className="text-[#DEDEDE] font-bold">{diagnosticsData?.r2BucketName || 'spidery-assets'}</p>
                  <p className="text-[#8E8E8E] text-[11px] mt-1">
                    Stores custom TTF/OTF fonts and PNG numbers
                  </p>
                </div>
              </div>

              {/* Column Schema Verification Card */}
              <div className="bento-well p-4">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-[#DEDEDE] font-bold uppercase text-[11px] flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[#F25623]" strokeWidth={1.75} />
                    <span>Database Schema &amp; Column Audit (design_presets table)</span>
                  </span>
                  <span className="text-[#8E8E8E] text-[10px]">
                    {diagnosticsData?.columns ? `${diagnosticsData.columns.length} columns verified` : 'Checking...'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-[#242424] border border-white/[0.06]">
                    <span className="text-[#DEDEDE]">hasSmallChestNumber (Chest toggle):</span>
                    {diagnosticsData?.hasSmallChestNumber ? (
                      <span className="text-[#7CD4A0] font-bold flex items-center gap-1">
                        <CheckCheck className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>Present (OK)</span>
                      </span>
                    ) : (
                      <span className="text-[#E8C468] font-bold flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>Missing in D1</span>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-[#242424] border border-white/[0.06]">
                    <span className="text-[#DEDEDE]">smallChestNumberHeightInches (Chest size):</span>
                    {diagnosticsData?.hasSmallChestNumberHeightInches ? (
                      <span className="text-[#7CD4A0] font-bold flex items-center gap-1">
                        <CheckCheck className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>Present (OK)</span>
                      </span>
                    ) : (
                      <span className="text-[#E8C468] font-bold flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>Missing in D1</span>
                      </span>
                    )}
                  </div>
                </div>

                {diagnosticsData?.migrationNeeded && (
                  <div className="mt-3 p-3 bg-[#E2B93B]/10 border border-[#E2B93B]/30 rounded-xl text-[#E8C468] text-[11px]">
                    <strong>Action Required:</strong> Your Cloudflare D1 database table was created before the chest number columns were introduced. Click the button below to auto-upgrade your database without losing any existing presets!
                  </div>
                )}
              </div>

              {/* Migration Action Button */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 bento-well">
                <div>
                  <h4 className="font-bold text-[#DEDEDE]">One-Click D1 Database Auto-Migration</h4>
                  <p className="text-[#9E9E9E] text-[11px] mt-0.5">
                    Ensures all missing columns (chest number toggle, heights, outlines) and unique indexes are added safely.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleRunMigration}
                  disabled={isMigrating}
                  className="px-5 py-2.5 bg-[#F25623] hover:bg-[#E04A19] text-white font-semibold text-xs rounded-xl transition-all flex items-center gap-2 shrink-0 disabled:opacity-50 cursor-pointer"
                >
                  <Wrench className={`w-4 h-4 ${isMigrating ? 'animate-spin' : ''}`} strokeWidth={1.75} />
                  <span>{isMigrating ? 'Migrating D1 Schema...' : 'Run Auto-Migration Now'}</span>
                </button>
              </div>

              {/* Migration result log */}
              {migrationLog && (
                <div
                  className={`p-3 rounded-xl border text-[11px] ${
                    migrationLog.type === 'success'
                      ? 'bg-[#6FCF97]/12 border-[#6FCF97]/30 text-[#98E2B7]'
                      : 'bg-[#EB5757]/12 border-[#EB5757]/30 text-[#F29B9B]'
                  }`}
                >
                  {migrationLog.message}
                </div>
              )}

              {/* Bengali & English Checklist Guide */}
              <div className="p-4 bento-well text-[11px] text-[#DEDEDE] space-y-2">
                <h4 className="font-bold text-[#DEDEDE] text-xs flex items-center gap-2">
                  <span>Cloudflare চেকলিস্ট ও সমস্যা সমাধানের গাইড (What to check):</span>
                </h4>
                <ol className="list-decimal pl-5 space-y-1.5 text-[#9E9E9E]">
                  <li>
                    <strong className="text-[#DEDEDE]">D1 Database Schema:</strong> নতুন প্রিসেট যোগ করতে গেলে <code className="text-[#E8C468]">hasSmallChestNumber</code> এবং <code className="text-[#E8C468]">smallChestNumberHeightInches</code> কলাম D1 টেবিলে থাকতে হবে। উপরের <strong>"Run Auto-Migration Now"</strong> বোতামে ক্লিক করলে এটি স্বয়ংক্রিয়ভাবে D1 টেবিলে যুক্ত হয়ে যাবে।
                  </li>
                  <li>
                    <strong className="text-[#DEDEDE]">Cloudflare Worker Deployment:</strong> আপনি যদি সম্প্রতি কোড আপডেট করে থাকেন, তবে টার্মিনালে <code className="text-[#E8C468]">npx wrangler deploy</code> চালিয়ে ক্লাউডফ্লেয়ার লাইভ ওয়ার্কার আপডেট হয়েছে কিনা তা নিশ্চিত করুন।
                  </li>
                  <li>
                    <strong className="text-[#DEDEDE]">Cloudflare R2 Bucket Binding:</strong> ক্লাউড ড্যাশবোর্ডে <code className="text-[#E8C468]">spidery-assets</code> বাকেট তৈরি থাকতে হবে এবং <code className="text-[#E8C468]">wrangler.toml</code> ফাইলে <code className="text-[#E8C468]">MY_BUCKET</code> বাইন্ডিং ঠিক থাকতে হবে, যাতে ফন্ট ও ছবির বড় ফাইল ক্লাউডে সেভ হতে পারে।
                  </li>
                  <li>
                    <strong className="text-[#DEDEDE]">Auto-Fallback Protection:</strong> ক্লাউড সেভ কোনো কারণে ফেল করলে ডেটা যেন নষ্ট না হয় সেজন্য এটি ব্রাউজার লোকাল স্টোরেজে ব্যাকআপ থাকে। D1 মাইগ্রেশন রান করলেই এটি ক্লাউডে পার্মানেন্টলি সেভ হয়ে যাবে।
                  </li>
                </ol>
              </div>
            </div>

            <div className="px-5 sm:px-6 py-3.5 border-t border-white/[0.06] bg-[#242424] flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setShowDiagnostics(false)}
                className="px-5 py-2 bg-[#383838] hover:bg-[#4D4D4D] text-[#DEDEDE] rounded-xl font-semibold text-xs cursor-pointer"
              >
                Close Diagnostics
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

