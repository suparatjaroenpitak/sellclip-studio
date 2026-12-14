import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Check,
  CheckSquare,
  Clapperboard,
  Code2,
  Copy,
  Download,
  Eye,
  Flame,
  Heart,
  ImagePlus,
  LayoutGrid,
  Link2,
  List,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type { ProductItem, ProductSourcePlatform } from '@shared/types';
import {
  BROWSER_WAREHOUSE_EXTRACTOR_SNIPPET,
  exportProductsToCsv,
} from '@shared/product-pull';
import { fileToDataUrl, isElectronEnv, resolveMediaUrl, rpc } from '@renderer/lib/api';
import { useStudio } from '@renderer/lib/store';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FieldLabel,
  Input,
  PageHeader,
  Select,
  Textarea,
} from '@renderer/components/ui';

type WarehouseTab = 'all' | ProductSourcePlatform;

const WAREHOUSE_TABS: Array<{
  id: WarehouseTab;
  labelTh: string;
  labelEn: string;
  btnColor: string;
  badgeTone: 'teal' | 'amber' | 'sky' | 'emerald' | 'slate';
}> = [
  { id: 'all', labelTh: 'ทุกแพลตฟอร์ม', labelEn: 'All Platforms', btnColor: 'bg-teal-600 hover:bg-teal-700', badgeTone: 'teal' },
  { id: 'tiktok', labelTh: 'คลัง TikTok', labelEn: 'TikTok Showcase', btnColor: 'bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500', badgeTone: 'slate' },
  { id: 'shopee', labelTh: 'คลัง Shopee', labelEn: 'Shopee Affiliate', btnColor: 'bg-orange-600 hover:bg-orange-700', badgeTone: 'amber' },
  { id: 'lazada', labelTh: 'คลัง Lazada', labelEn: 'Lazada Affiliate', btnColor: 'bg-indigo-600 hover:bg-indigo-700', badgeTone: 'sky' },
  { id: 'facebook', labelTh: 'คลัง Facebook', labelEn: 'Facebook Shop', btnColor: 'bg-blue-600 hover:bg-blue-700', badgeTone: 'sky' },
  { id: 'manual', labelTh: 'อื่นๆ / เพิ่มเอง', labelEn: 'Other / Manual', btnColor: 'bg-emerald-600 hover:bg-emerald-700', badgeTone: 'emerald' },
];

const PLATFORM_GRADIENT: Record<ProductSourcePlatform, string> = {
  tiktok: 'linear-gradient(135deg, #0f172a 0%, #115e59 100%)',
  shopee: 'linear-gradient(135deg, #9a3412 0%, #ea580c 100%)',
  lazada: 'linear-gradient(135deg, #1e1b4b 0%, #4f46e5 100%)',
  facebook: 'linear-gradient(135deg, #1e3a8a 0%, #2563eb 100%)',
  manual: 'linear-gradient(135deg, #064e3b 0%, #0d9488 100%)',
};

export const ProductsPage: React.FC = () => {
  const { db, lang, refresh, notify } = useStudio();
  const navigate = useNavigate();
  const isTh = lang === 'th';

  const [tab, setTab] = useState<WarehouseTab>('all');
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<'latest' | 'commission' | 'sales' | 'price_asc' | 'price_desc'>('latest');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Busy flags
  const [pulling, setPulling] = useState(false);
  const [batchBusy, setBatchBusy] = useState<string | null>(null);
  const [enhancingId, setEnhancingId] = useState<string | null>(null);

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingProd, setEditingProd] = useState<ProductItem | null>(null);
  const [previewProd, setPreviewProd] = useState<ProductItem | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);

  // Add/Edit form fields
  const [formName, setFormName] = useState('');
  const [formExternalId, setFormExternalId] = useState('');
  const [formPlatform, setFormPlatform] = useState<ProductSourcePlatform>('shopee');
  const [formCategory, setFormCategory] = useState('อุปกรณ์เครื่องใช้ภายในบ้าน');
  const [formPrice, setFormPrice] = useState('199');
  const [formCommission, setFormCommission] = useState('10');
  const [formUrl, setFormUrl] = useState('');
  const [formPoints, setFormPoints] = useState('');
  const [formImages, setFormImages] = useState<string[]>([]);

  // Bulk Pull/Import modal fields
  const [bulkPlatform, setBulkPlatform] = useState<ProductSourcePlatform>('shopee');
  const [bulkText, setBulkText] = useState('');
  const [bulkImporting, setBulkImporting] = useState(false);

  const products = db?.products ?? [];
  const accounts = db?.accounts ?? [];

  const countsByTab = useMemo(() => {
    const map: Record<WarehouseTab, number> = {
      all: products.length,
      tiktok: 0,
      shopee: 0,
      lazada: 0,
      facebook: 0,
      manual: 0,
    };
    for (const p of products) {
      map[p.sourcePlatform] = (map[p.sourcePlatform] || 0) + 1;
    }
    return map;
  }, [products]);

  const categories = useMemo(() => {
    const set = new Set<string>(['ALL']);
    products.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set);
  }, [products]);

  const uncategorizedCount = products.filter((p) => !p.aiCategorized).length;
  const unrenamedCount = products.filter((p) => !p.aiRenamed).length;

  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = products.filter((p) => {
      if (tab !== 'all' && p.sourcePlatform !== tab) return false;
      if (categoryFilter !== 'ALL' && p.category !== categoryFilter) return false;
      if (favoritesOnly && !p.favorite) return false;
      if (q) {
        const hitName = p.name.toLowerCase().includes(q) || p.shortName.toLowerCase().includes(q);
        const hitId = (p.externalProductId || p.id).toLowerCase().includes(q);
        if (!hitName && !hitId) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'commission') return b.commissionRate - a.commissionRate;
      if (sortBy === 'sales') return (b.monthlySales || 0) - (a.monthlySales || 0);
      if (sortBy === 'price_asc') return a.price - b.price;
      if (sortBy === 'price_desc') return b.price - a.price;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [products, tab, categoryFilter, favoritesOnly, query, sortBy]);

  const matchingAccounts = useMemo(() => {
    if (tab === 'all' || tab === 'manual') {
      return accounts.filter((a) => ['tiktok', 'shopee', 'lazada', 'facebook'].includes(a.platform));
    }
    return accounts.filter((a) => a.platform === tab);
  }, [accounts, tab]);

  const openCreateModal = () => {
    setEditingProd(null);
    setFormName('');
    setFormExternalId('');
    setFormPlatform(tab === 'all' ? 'shopee' : tab);
    setFormCategory('อุปกรณ์เครื่องใช้ภายในบ้าน');
    setFormPrice('199');
    setFormCommission('10');
    setFormUrl('');
    setFormPoints('');
    setFormImages([]);
    setShowAddModal(true);
  };

  const openEditModal = (p: ProductItem) => {
    setEditingProd(p);
    setFormName(p.name);
    setFormExternalId(p.externalProductId || '');
    setFormPlatform(p.sourcePlatform);
    setFormCategory(p.category);
    setFormPrice(String(p.price));
    setFormCommission(String(p.commissionRate));
    setFormUrl(p.affiliateUrl);
    setFormPoints(p.sellingPoints.join('\n'));
    setFormImages(p.images);
    setShowAddModal(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) return;
    const payload = {
      name: formName.trim(),
      shortName: formName.trim().slice(0, 42),
      externalProductId: formExternalId.trim() || String(Date.now()).slice(-10),
      sourcePlatform: formPlatform,
      category: formCategory,
      price: Number(formPrice) || 0,
      commissionRate: Number(formCommission) || 8,
      affiliateUrl: formUrl.trim(),
      sellingPoints: formPoints
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      images: formImages,
    };

    if (editingProd) {
      await rpc('products.update', { id: editingProd.id, ...payload });
      notify(isTh ? 'อัปเดตสินค้าเรียบร้อย' : 'Product updated');
    } else {
      await rpc('products.create', payload);
      notify(isTh ? 'เพิ่มสินค้าเข้าคลังเรียบร้อย' : 'Product created');
    }
    setShowAddModal(false);
    await refresh();
  };

  const handlePullPlatform = async () => {
    setPulling(true);
    try {
      const targetPlatform: ProductSourcePlatform | 'all' = tab === 'manual' ? 'all' : tab;
      const res = await rpc<{
        addedCount: number;
        updatedCount: number;
        sessionOpened: boolean;
      }>('products.pullFromPlatform', {
        platform: targetPlatform,
        accountId: selectedAccountId || matchingAccounts[0]?.id || null,
        mode: isElectronEnv() && matchingAccounts.length > 0 && targetPlatform !== 'all' ? 'session' : 'market_sync',
      });
      await refresh();
      notify(
        isTh
          ? `ดึงสินค้าจาก ${targetPlatform === 'all' ? 'ทุกแพลตฟอร์ม' : targetPlatform.toUpperCase()} สำเร็จ! เพิ่มใหม่ ${res.addedCount} อัปเดต ${res.updatedCount} รายการ`
          : `Pulled ${targetPlatform.toUpperCase()}: +${res.addedCount} new, ${res.updatedCount} updated`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setPulling(false);
    }
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkText.trim()) return;
    setBulkImporting(true);
    try {
      const res = await rpc<{ addedCount: number; parsedCount: number }>('products.importBulk', {
        platform: bulkPlatform,
        rawText: bulkText,
        fetchMeta: true,
      });
      await refresh();
      setBulkText('');
      setShowImportModal(false);
      notify(
        isTh
          ? `นำเข้าสำเร็จ ${res.addedCount} รายการ (อ่านได้ ${res.parsedCount} รายการ)`
          : `Imported ${res.addedCount} products (${res.parsedCount} parsed)`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBulkImporting(false);
    }
  };

  const handleBatchCategorize = async () => {
    setBatchBusy('cat');
    try {
      const res = await rpc<{ count: number }>('products.batchCategorize', {
        ids: selectedIds.length ? selectedIds : undefined,
      });
      await refresh();
      notify(isTh ? `จัดหมวดหมู่ด้วย AI สำเร็จ ${res.count} รายการ` : `AI categorized ${res.count} items`);
    } finally {
      setBatchBusy(null);
    }
  };

  const handleBatchRename = async () => {
    setBatchBusy('rename');
    try {
      const res = await rpc<{ count: number }>('products.batchRename', {
        ids: selectedIds.length ? selectedIds : undefined,
      });
      await refresh();
      notify(isTh ? `ปรับชื่อสั้นด้วย AI สำเร็จ ${res.count} รายการ` : `AI renamed ${res.count} items`);
    } finally {
      setBatchBusy(null);
    }
  };

  const handleRefreshFromMarket = async () => {
    setBatchBusy('sync');
    try {
      const res = await rpc<{ updated: number }>('products.refreshFromMarket');
      await refresh();
      notify(isTh ? `อัปเดตข้อมูลจากตลาดแล้ว ${res.updated} รายการ` : `Refreshed ${res.updated} items from market`);
    } finally {
      setBatchBusy(null);
    }
  };

  const handleExport = (format: 'csv' | 'json') => {
    const targetList = selectedIds.length
      ? products.filter((p) => selectedIds.includes(p.id))
      : filteredProducts;
    const content =
      format === 'csv'
        ? exportProductsToCsv(targetList)
        : JSON.stringify(targetList, null, 2);
    const blob = new Blob([content], {
      type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sellclip-products-${tab}-${new Date().toISOString().slice(0, 10)}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    notify(isTh ? `ส่งออก ${targetList.length} รายการเป็น ${format.toUpperCase()} แล้ว` : `Exported ${targetList.length} products`);
  };

  const handleUploadImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBulkText(await file.text());
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  if (!db) return null;

  const activeTabMeta = WAREHOUSE_TABS.find((t) => t.id === tab) || WAREHOUSE_TABS[0];

  return (
    <div className="space-y-5">
      <PageHeader
        title={isTh ? 'คลังสินค้าของฉัน (ทุกแพลตฟอร์ม)' : 'My Product Warehouse (All Platforms)'}
        subtitle={
          isTh
            ? 'ดึงสินค้าจาก TikTok Showcase, Shopee Affiliate, Lazada Affiliate, Facebook หรือนำเข้าลิงก์/CSV/JSON รวมไว้ในคลังเดียว'
            : 'Pull products from TikTok Showcase, Shopee Affiliate, Lazada, Facebook, or bulk import URLs/CSV/JSON into one unified catalog.'
        }
      />

      {/* Top Studio Action Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={batchBusy === 'cat'}
          onClick={() => void handleBatchCategorize()}
        >
          <Sparkles className="h-3.5 w-3.5 text-teal-600" />
          {isTh ? `จัดหมวด AI (${uncategorizedCount || products.length})` : `AI Categorize (${uncategorizedCount || products.length})`}
        </Button>

        <Button
          size="sm"
          variant="secondary"
          disabled={batchBusy === 'rename'}
          onClick={() => void handleBatchRename()}
        >
          <Wand2 className="h-3.5 w-3.5 text-amber-500" />
          {isTh ? `ปรับชื่อ AI (${unrenamedCount || products.length})` : `AI Rename (${unrenamedCount || products.length})`}
        </Button>

        <Button
          size="sm"
          variant="secondary"
          disabled={batchBusy === 'sync'}
          onClick={() => void handleRefreshFromMarket()}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${batchBusy === 'sync' ? 'animate-spin' : ''}`} />
          {isTh ? 'อัปเดตจากตลาด' : 'Sync Market'}
        </Button>

        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            setBulkPlatform(tab === 'all' ? 'shopee' : tab);
            setShowImportModal(true);
          }}
        >
          <Upload className="h-3.5 w-3.5" />
          {isTh ? 'นำเข้า (ลิงก์ / CSV / JSON)' : 'Import'}
        </Button>

        <Button size="sm" variant="secondary" onClick={() => handleExport('csv')}>
          <Download className="h-3.5 w-3.5" />
          {isTh ? 'ส่งออก CSV' : 'Export CSV'}
        </Button>

        <Button size="sm" variant="primary" onClick={openCreateModal}>
          <Plus className="h-3.5 w-3.5" />
          {isTh ? 'เพิ่มสินค้าเอง' : 'Add Product'}
        </Button>
      </div>

      {/* Platform Warehouse Tabs */}
      <div className="flex flex-wrap gap-2">
        {WAREHOUSE_TABS.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                active
                  ? 'border-teal-500 bg-teal-600 text-white shadow-xs'
                  : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)] hover:border-teal-500/40 hover:text-[var(--studio-ink)]'
              }`}
            >
              <span>{isTh ? t.labelTh : t.labelEn}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  active ? 'bg-white/20 text-white' : 'bg-[var(--studio-surface-2)] text-[var(--studio-muted)]'
                }`}
              >
                {countsByTab[t.id]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Prominent Platform Pull Panel (just like the reference workflow!) */}
      <Card className="p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-[220px] flex-1">
            <FieldLabel>
              {isTh ? 'บัญชีแพลตฟอร์มสำหรับดึงคลังสินค้า' : 'Connected Account for Catalog Pull'}
            </FieldLabel>
            <Select
              value={selectedAccountId}
              onChange={(e) => setSelectedAccountId(e.target.value)}
            >
              <option value="">
                {matchingAccounts.length > 0
                  ? `${matchingAccounts[0].label} (${matchingAccounts[0].platform.toUpperCase()})`
                  : isTh
                    ? 'ซิงก์จากคลังกลางทุกแพลตฟอร์ม (หรือเพิ่มบัญชีที่หน้า บัญชีแพลตฟอร์ม)'
                    : 'Pull from Multi-Platform Catalog (or connect account in Accounts)'}
              </option>
              {matchingAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} {a.handle ? `(${a.handle})` : ''} — {a.platform.toUpperCase()}
                </option>
              ))}
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void handlePullPlatform()}
              disabled={pulling}
              className={`inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold text-white shadow-sm transition cursor-pointer disabled:opacity-50 ${activeTabMeta.btnColor}`}
            >
              <Download className={`h-4 w-4 ${pulling ? 'animate-bounce' : ''}`} />
              {pulling
                ? isTh
                  ? 'กำลังดึงสินค้า...'
                  : 'Pulling...'
                : tab === 'all' || tab === 'manual'
                  ? isTh
                    ? 'ดึงสินค้าจากทุกแพลตฟอร์ม'
                    : 'Pull All Platforms'
                  : isTh
                    ? `ดึงสินค้าจาก ${tab.charAt(0).toUpperCase() + tab.slice(1)}`
                    : `Pull from ${tab.charAt(0).toUpperCase() + tab.slice(1)}`}
            </button>

            <Button
              variant="secondary"
              onClick={() => {
                setBulkPlatform(tab === 'all' ? 'shopee' : tab);
                setShowImportModal(true);
              }}
            >
              <Link2 className="h-4 w-4 text-teal-600" />
              {isTh ? 'วางลิงก์ / ดึงจากหน้าเว็บจริง' : 'Paste URLs / Web Extractor'}
            </Button>
          </div>
        </div>
      </Card>

      {/* Search, Category, Sort, Favorites, View Mode & Multi-Select Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[210px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[var(--studio-muted)]" />
            <Input
              className="pl-9"
              placeholder={isTh ? 'ค้นหาชื่อ หรือ Product ID...' : 'Search name or Product ID...'}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <Select
            className="w-48"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c === 'ALL' ? (isTh ? 'ทุกหมวดหมู่' : 'All Categories') : c}
              </option>
            ))}
          </Select>

          <Select
            className="w-44"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          >
            <option value="latest">{isTh ? 'เรียง: เพิ่มล่าสุด' : 'Sort: Latest'}</option>
            <option value="commission">{isTh ? 'เรียง: คอมมิชชันสูงสุด' : 'Sort: Top Commission'}</option>
            <option value="sales">{isTh ? 'เรียง: ขายดีสุด' : 'Sort: Best Selling'}</option>
            <option value="price_asc">{isTh ? 'เรียง: ราคาต่ำ → สูง' : 'Sort: Price Low-High'}</option>
            <option value="price_desc">{isTh ? 'เรียง: ราคาสูง → ต่ำ' : 'Sort: Price High-Low'}</option>
          </Select>

          <Button
            size="sm"
            variant={favoritesOnly ? 'primary' : 'secondary'}
            onClick={() => setFavoritesOnly((v) => !v)}
          >
            <Heart className={`h-3.5 w-3.5 ${favoritesOnly ? 'fill-white' : ''}`} />
            {isTh ? 'ที่ถูกใจ' : 'Favorites'}
          </Button>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={selectMode ? 'amber' : 'secondary'}
            onClick={() => {
              setSelectMode((v) => !v);
              setSelectedIds([]);
            }}
          >
            <CheckSquare className="h-3.5 w-3.5" />
            {isTh ? 'เลือกหลายรายการ' : 'Multi-Select'}
          </Button>

          <div className="flex rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] p-0.5">
            <button
              onClick={() => setViewMode('grid')}
              className={`rounded-lg p-1.5 cursor-pointer ${
                viewMode === 'grid' ? 'bg-teal-600 text-white' : 'text-[var(--studio-muted)]'
              }`}
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={`rounded-lg p-1.5 cursor-pointer ${
                viewMode === 'list' ? 'bg-teal-600 text-white' : 'text-[var(--studio-muted)]'
              }`}
            >
              <List className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Multi-select batch actions bar */}
      {selectMode && (
        <Card className="flex flex-wrap items-center justify-between gap-2 border-teal-500/40 bg-teal-500/8 px-4 py-2.5">
          <div className="flex items-center gap-3 text-xs font-semibold">
            <span>
              {isTh ? `เลือกแล้ว ${selectedIds.length} รายการ` : `${selectedIds.length} selected`}
            </span>
            <button
              onClick={() =>
                setSelectedIds(
                  selectedIds.length === filteredProducts.length
                    ? []
                    : filteredProducts.map((p) => p.id),
                )
              }
              className="text-teal-700 underline cursor-pointer dark:text-teal-300"
            >
              {selectedIds.length === filteredProducts.length
                ? isTh
                  ? 'ยกเลิกทั้งหมด'
                  : 'Deselect all'
                : isTh
                  ? 'เลือกทั้งหมดในหน้านี้'
                  : 'Select all visible'}
            </button>
          </div>
          {selectedIds.length > 0 && (
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => handleExport('json')}>
                <Download className="h-3.5 w-3.5" /> Export JSON
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={async () => {
                  await rpc('products.deleteMany', { ids: selectedIds });
                  setSelectedIds([]);
                  await refresh();
                  notify(isTh ? 'ลบรายการที่เลือกแล้ว' : 'Deleted selected products', 'info');
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {isTh ? `ลบ (${selectedIds.length})` : `Delete (${selectedIds.length})`}
              </Button>
            </div>
          )}
        </Card>
      )}

      {/* Results Count */}
      <div className="text-xs font-semibold text-[var(--studio-muted)]">
        {filteredProducts.length} {isTh ? 'รายการ' : 'items'}
      </div>

      {/* Product Grid / List */}
      {filteredProducts.length === 0 ? (
        <EmptyState
          icon={<Package className="h-6 w-6" />}
          title={isTh ? 'ยังไม่มีสินค้าในหมวดนี้' : 'No Products in This View'}
          description={
            isTh
              ? 'กดปุ่ม "ดึงสินค้า" ด้านบนเพื่อซิงก์จากแพลตฟอร์ม หรือวางลิงก์สินค้า Shopee / TikTok / Lazada / Facebook'
              : 'Click the Pull button above to sync products from this platform or import URLs/CSV/JSON.'
          }
          action={
            <Button variant="primary" onClick={() => void handlePullPlatform()}>
              <Download className="h-4 w-4" />
              {isTh ? 'ดึงสินค้าเข้าคลังเลย' : 'Pull Platform Catalog'}
            </Button>
          }
        />
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {filteredProducts.map((prod) => {
            const img = prod.images[prod.mainImageIndex] || prod.images[0];
            const isChecked = selectedIds.includes(prod.id);
            return (
              <Card
                key={prod.id}
                className={`group flex flex-col justify-between overflow-hidden transition hover:-translate-y-0.5 hover:border-teal-500/40 ${
                  isChecked ? 'ring-2 ring-teal-500 border-teal-500' : ''
                }`}
              >
                <div>
                  {/* Cover Image Area */}
                  <div
                    className="relative aspect-[4/3] w-full overflow-hidden"
                    style={{ background: PLATFORM_GRADIENT[prod.sourcePlatform] }}
                  >
                    {img ? (
                      <img
                        src={resolveMediaUrl(img)}
                        alt={prod.shortName}
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center p-4 text-center text-white">
                        <Package className="h-10 w-10 opacity-75" />
                        <span className="mt-2 line-clamp-2 text-xs font-bold leading-snug opacity-95">
                          {prod.shortName}
                        </span>
                      </div>
                    )}

                    {/* Platform pill top-left */}
                    <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                      {selectMode && (
                        <button
                          onClick={() => toggleSelect(prod.id)}
                          className="rounded-lg bg-slate-900/80 p-1 text-white cursor-pointer"
                        >
                          {isChecked ? (
                            <CheckSquare className="h-4 w-4 text-teal-400" />
                          ) : (
                            <Square className="h-4 w-4" />
                          )}
                        </button>
                      )}
                      <span className="rounded-full bg-slate-950/75 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white backdrop-blur">
                        {prod.sourcePlatform}
                      </span>
                    </div>

                    {/* Favorite button top-right */}
                    <button
                      onClick={async () => {
                        await rpc('products.update', { id: prod.id, favorite: !prod.favorite });
                        await refresh();
                      }}
                      className="absolute top-2.5 right-2.5 rounded-full bg-slate-950/65 p-1.5 text-white backdrop-blur transition hover:bg-slate-950 cursor-pointer"
                    >
                      <Heart
                        className={`h-4 w-4 ${prod.favorite ? 'fill-rose-500 text-rose-500' : ''}`}
                      />
                    </button>

                    {/* Quick image upload bottom-right */}
                    <label
                      title={isTh ? 'เปลี่ยน/เพิ่มรูปสินค้า' : 'Upload product image'}
                      className="absolute right-2.5 bottom-2.5 cursor-pointer rounded-lg bg-slate-950/70 p-1.5 text-white opacity-0 backdrop-blur transition group-hover:opacity-100 hover:bg-teal-600"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const dataUrl = await fileToDataUrl(file);
                          await rpc('products.update', {
                            id: prod.id,
                            images: [dataUrl, ...prod.images],
                            mainImageIndex: 0,
                          });
                          await refresh();
                          notify(isTh ? 'อัปโหลดรูปสินค้าแล้ว' : 'Image updated');
                        }}
                      />
                    </label>
                  </div>

                  {/* Card Body */}
                  <div className="p-3.5">
                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                      <Badge tone="emerald">คอม {prod.commissionRate}%</Badge>
                      {prod.soldLabel && (
                        <Badge tone="amber">
                          <Flame className="h-3 w-3" />
                          {prod.soldLabel}
                        </Badge>
                      )}
                    </div>

                    <h3 className="line-clamp-2 min-h-[2.5rem] text-sm font-bold leading-snug">
                      {prod.shortName || prod.name}
                    </h3>
                    <div className="mt-1 truncate font-mono text-[11px] text-[var(--studio-muted)]">
                      ID {prod.externalProductId || prod.id}
                    </div>
                    <div className="mt-1 truncate text-[11px] text-teal-700 dark:text-teal-400">
                      {prod.category}
                    </div>
                  </div>
                </div>

                {/* Card Footer (Price + Icon Toolbar) */}
                <div className="flex items-center justify-between border-t border-[var(--studio-border)] px-3.5 py-2.5">
                  <span className="text-base font-extrabold text-[var(--studio-ink)]">
                    ฿{prod.price.toLocaleString()}
                  </span>
                  <div className="flex items-center gap-0.5">
                    <button
                      onClick={() => setPreviewProd(prod)}
                      title={isTh ? 'ดูรายละเอียด' : 'Preview'}
                      className="rounded-lg p-1.5 text-[var(--studio-muted)] hover:bg-[var(--studio-surface-2)] hover:text-[var(--studio-ink)] cursor-pointer"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => {
                        void navigator.clipboard.writeText(prod.affiliateUrl || prod.name);
                        notify(isTh ? 'คัดลอกลิงก์สินค้าแล้ว' : 'Copied affiliate link');
                      }}
                      title={isTh ? 'คัดลอกลิงก์' : 'Copy link'}
                      className="rounded-lg p-1.5 text-[var(--studio-muted)] hover:bg-[var(--studio-surface-2)] hover:text-[var(--studio-ink)] cursor-pointer"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => openEditModal(prod)}
                      title={isTh ? 'แก้ไขสินค้า' : 'Edit'}
                      className="rounded-lg p-1.5 text-[var(--studio-muted)] hover:bg-[var(--studio-surface-2)] hover:text-[var(--studio-ink)] cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      disabled={enhancingId === prod.id}
                      onClick={async () => {
                        setEnhancingId(prod.id);
                        try {
                          await rpc('products.aiEnhance', { id: prod.id });
                          await refresh();
                          notify(isTh ? 'AI ปรับชื่อและจุดขายแล้ว!' : 'AI enhanced!');
                        } finally {
                          setEnhancingId(null);
                        }
                      }}
                      title={isTh ? 'AI ปรับชื่อ & จุดขาย' : 'AI Enhance'}
                      className="rounded-lg p-1.5 text-teal-600 hover:bg-teal-500/12 cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => navigate(`/create?productId=${prod.id}`)}
                      title={isTh ? 'สร้างวิดีโอสินค้านี้' : 'Create video'}
                      className="rounded-lg p-1.5 text-amber-600 hover:bg-amber-500/15 cursor-pointer"
                    >
                      <Clapperboard className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={async () => {
                        await rpc('products.delete', { id: prod.id });
                        await refresh();
                        notify(isTh ? 'ลบสินค้าแล้ว' : 'Deleted', 'info');
                      }}
                      title={isTh ? 'ลบ' : 'Delete'}
                      className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/12 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card className="divide-y divide-[var(--studio-border)] overflow-hidden">
          {filteredProducts.map((prod) => (
            <div key={prod.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                {selectMode && (
                  <button onClick={() => toggleSelect(prod.id)} className="cursor-pointer">
                    {selectedIds.includes(prod.id) ? (
                      <CheckSquare className="h-4 w-4 text-teal-600" />
                    ) : (
                      <Square className="h-4 w-4 text-[var(--studio-muted)]" />
                    )}
                  </button>
                )}
                <Badge tone="teal">{prod.sourcePlatform.toUpperCase()}</Badge>
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold">{prod.shortName || prod.name}</div>
                  <div className="text-xs text-[var(--studio-muted)]">
                    ID {prod.externalProductId || prod.id} • {prod.category}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <Badge tone="emerald">คอม {prod.commissionRate}%</Badge>
                <span className="text-sm font-extrabold">฿{prod.price.toLocaleString()}</span>
                <Button size="sm" variant="primary" onClick={() => navigate(`/create?productId=${prod.id}`)}>
                  <Clapperboard className="h-3.5 w-3.5" /> {isTh ? 'สร้างคลิป' : 'Create'}
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}

      {/* Modal 1: Bulk Import & Live Multi-Platform Pull */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <Card className="max-h-[90vh] w-full max-w-2xl overflow-y-auto p-6">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold">
                  {isTh ? 'ดึงสินค้าจากทุกแพลตฟอร์ม (ลิงก์ / CSV / JSON / หน้าเว็บจริง)' : 'Multi-Platform Bulk Pull & Import'}
                </h2>
                <p className="text-xs text-[var(--studio-muted)]">
                  {isTh
                    ? 'รองรับ TikTok Shop, Shopee, Lazada, Facebook — วางลิงก์หลายบรรทัด, รหัสสินค้า, ไฟล์ CSV หรือ JSON จากหน้าคลัง'
                    : 'Paste multi-line URLs, Product IDs, CSV, or JSON from TikTok Showcase, Shopee, Lazada, or Facebook.'}
                </p>
              </div>
              <button onClick={() => setShowImportModal(false)} className="rounded-lg p-1.5 hover:bg-[var(--studio-surface-2)] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleBulkImport} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <FieldLabel>{isTh ? 'แพลตฟอร์มเริ่มต้น' : 'Default Platform'}</FieldLabel>
                  <Select
                    value={bulkPlatform}
                    onChange={(e) => setBulkPlatform(e.target.value as ProductSourcePlatform)}
                  >
                    <option value="tiktok">TikTok Showcase / Shop</option>
                    <option value="shopee">Shopee Affiliate TH</option>
                    <option value="lazada">Lazada Affiliate TH</option>
                    <option value="facebook">Facebook Commerce</option>
                    <option value="manual">อื่นๆ / Manual</option>
                  </Select>
                </div>
                <div>
                  <FieldLabel>{isTh ? 'อัปโหลดไฟล์ CSV / JSON' : 'Upload CSV / JSON File'}</FieldLabel>
                  <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--studio-border)] py-2 text-xs font-semibold hover:border-teal-500">
                    <Upload className="h-4 w-4 text-teal-600" />
                    {isTh ? 'เลือกไฟล์ .csv หรือ .json' : 'Choose .csv or .json'}
                    <input
                      type="file"
                      accept=".csv,.json,.txt"
                      className="hidden"
                      onChange={(e) => void handleUploadImportFile(e)}
                    />
                  </label>
                </div>
              </div>

              <div>
                <FieldLabel>
                  {isTh ? 'วางลิงก์สินค้า (บรรทัดละ 1 ลิงก์), Product ID, CSV หรือ JSON' : 'Paste URLs (1/line), Product IDs, CSV, or JSON'}
                </FieldLabel>
                <Textarea
                  rows={6}
                  placeholder={
                    'https://shopee.co.th/product/...\nhttps://www.tiktok.com/@shop/product/...\nhttps://www.lazada.co.th/products/...\nหรือวาง JSON ที่คัดลอกจากหน้าคลังแพลตฟอร์ม'
                  }
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  required
                />
              </div>

              {/* 1-Click Live Browser Warehouse Extractor Helper */}
              <div className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <Code2 className="h-4 w-4 text-teal-600" />
                    {isTh
                      ? 'สูตรดึงคลังสินค้าจากแท็บ TikTok / Shopee / Lazada ที่ล็อกอินไว้แล้ว (1 คลิก)'
                      : 'Live Tab Extractor for Logged-in TikTok / Shopee / Lazada'}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      void navigator.clipboard.writeText(BROWSER_WAREHOUSE_EXTRACTOR_SNIPPET);
                      notify(
                        isTh
                          ? 'คัดลอกสคริปต์แล้ว! วางใน Console (F12) หน้าคลัง Shopee/TikTok/Lazada แล้วนำ JSON มาวางด้านบน'
                          : 'Copied extractor snippet! Run in DevTools Console on your affiliate page, then paste JSON above.',
                      );
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {isTh ? 'คัดลอกสคริปต์ดึงหน้าเว็บ' : 'Copy Extractor Script'}
                  </Button>
                </div>
                <p className="mt-1 text-[11px] text-[var(--studio-muted)]">
                  {isTh
                    ? 'เปิดหน้าคลังสินค้า TikTok Showcase / Shopee Affiliate / Lazada ที่คุณล็อกอินไว้ กด F12 → Console → วางสคริปต์นี้ ระบบจะก๊อปปี้รายการสินค้าเป็น JSON พร้อมชื่อ รูป ราคา ค่าคอม แล้วนำมาวางช่องด้านบนได้ทันที'
                    : 'Open your logged-in affiliate catalog tab, paste this snippet in DevTools Console, and paste the copied JSON above.'}
                </p>
              </div>

              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setShowImportModal(false)}>
                  {isTh ? 'ยกเลิก' : 'Cancel'}
                </Button>
                <Button type="submit" variant="primary" disabled={bulkImporting}>
                  <Download className="h-4 w-4" />
                  {bulkImporting
                    ? isTh
                      ? 'กำลังดึงข้อมูล...'
                      : 'Importing...'
                    : isTh
                      ? 'นำเข้าคลังสินค้าเลย'
                      : 'Import Now'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* Modal 2: Add / Edit Product */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <Card className="max-h-[90vh] w-full max-w-lg overflow-y-auto p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold">
                {editingProd
                  ? isTh
                    ? 'แก้ไขข้อมูลสินค้า'
                    : 'Edit Product'
                  : isTh
                    ? 'เพิ่มสินค้าใหม่'
                    : 'Add New Product'}
              </h2>
              <button onClick={() => setShowAddModal(false)} className="rounded-lg p-1.5 hover:bg-[var(--studio-surface-2)] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveForm} className="space-y-3">
              <div>
                <FieldLabel>{isTh ? 'ชื่อสินค้า' : 'Product Name'}</FieldLabel>
                <Input value={formName} onChange={(e) => setFormName(e.target.value)} required />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldLabel>{isTh ? 'แพลตฟอร์ม' : 'Platform'}</FieldLabel>
                  <Select
                    value={formPlatform}
                    onChange={(e) => setFormPlatform(e.target.value as ProductSourcePlatform)}
                  >
                    <option value="tiktok">TikTok</option>
                    <option value="shopee">Shopee</option>
                    <option value="lazada">Lazada</option>
                    <option value="facebook">Facebook</option>
                    <option value="manual">Manual / อื่นๆ</option>
                  </Select>
                </div>
                <div>
                  <FieldLabel>Product ID</FieldLabel>
                  <Input value={formExternalId} onChange={(e) => setFormExternalId(e.target.value)} placeholder="เช่น 27613459050" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <FieldLabel>{isTh ? 'ราคา (฿)' : 'Price'}</FieldLabel>
                  <Input type="number" value={formPrice} onChange={(e) => setFormPrice(e.target.value)} />
                </div>
                <div>
                  <FieldLabel>{isTh ? 'ค่าคอม (%)' : 'Com %'}</FieldLabel>
                  <Input type="number" value={formCommission} onChange={(e) => setFormCommission(e.target.value)} />
                </div>
                <div>
                  <FieldLabel>{isTh ? 'หมวดหมู่' : 'Category'}</FieldLabel>
                  <Input value={formCategory} onChange={(e) => setFormCategory(e.target.value)} />
                </div>
              </div>
              <div>
                <FieldLabel>{isTh ? 'ลิงก์ Affiliate' : 'Affiliate Link'}</FieldLabel>
                <Input value={formUrl} onChange={(e) => setFormUrl(e.target.value)} placeholder="https://..." />
              </div>
              <div>
                <FieldLabel>{isTh ? 'จุดขายหลัก (บรรทัดละข้อ)' : 'Highlights'}</FieldLabel>
                <Textarea rows={3} value={formPoints} onChange={(e) => setFormPoints(e.target.value)} />
              </div>
              <div>
                <FieldLabel>{isTh ? 'รูปภาพสินค้า' : 'Product Photos'}</FieldLabel>
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--studio-border)] py-2.5 text-xs font-semibold hover:border-teal-500">
                  <ImagePlus className="h-4 w-4 text-teal-600" />
                  {formImages.length ? `${formImages.length} image(s) attached` : isTh ? 'อัปโหลดรูปสินค้า' : 'Upload Images'}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={async (e) => {
                      const files = Array.from(e.target.files || []);
                      const urls = await Promise.all(files.map(fileToDataUrl));
                      setFormImages((prev) => [...prev, ...urls]);
                    }}
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="secondary" onClick={() => setShowAddModal(false)}>
                  {isTh ? 'ยกเลิก' : 'Cancel'}
                </Button>
                <Button type="submit" variant="primary">
                  <Check className="h-4 w-4" />
                  {isTh ? 'บันทึกสินค้า' : 'Save'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* Modal 3: Product Quick Preview */}
      {previewProd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <Card className="w-full max-w-lg p-6">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex gap-1.5">
                  <Badge tone="teal">{previewProd.sourcePlatform.toUpperCase()}</Badge>
                  <Badge tone="emerald">คอม {previewProd.commissionRate}%</Badge>
                  <Badge tone="amber">฿{previewProd.price.toLocaleString()}</Badge>
                </div>
                <h2 className="mt-2 text-base font-bold">{previewProd.name}</h2>
                <p className="font-mono text-xs text-[var(--studio-muted)]">
                  ID {previewProd.externalProductId || previewProd.id}
                </p>
              </div>
              <button onClick={() => setPreviewProd(null)} className="rounded-lg p-1 hover:bg-[var(--studio-surface-2)] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            {previewProd.description && (
              <p className="mt-3 text-xs leading-relaxed text-[var(--studio-muted)]">
                {previewProd.description}
              </p>
            )}
            {previewProd.sellingPoints.length > 0 && (
              <ul className="mt-3 space-y-1 rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
                {previewProd.sellingPoints.map((pt) => (
                  <li key={pt}>✓ {pt}</li>
                ))}
              </ul>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setPreviewProd(null)}>
                {isTh ? 'ปิด' : 'Close'}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  const id = previewProd.id;
                  setPreviewProd(null);
                  navigate(`/create?productId=${id}`);
                }}
              >
                <Clapperboard className="h-4 w-4" />
                {isTh ? 'สร้างวิดีโอสินค้านี้' : 'Create Video'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};
