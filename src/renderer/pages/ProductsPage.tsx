import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Check,
  CheckSquare,
  Clapperboard,
  Code2,
  Copy,
  Download,
  ExternalLink,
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
  Zap,
} from 'lucide-react';
import type { LinkRefreshState, ProductItem, ProductSourcePlatform } from '@shared/types';
import {
  BESTSELLER_1K_CATEGORY,
  BROWSER_WAREHOUSE_EXTRACTOR_SNIPPET,
  exportProductsToCsv,
  getEffectiveSalesCount,
  isBestseller1k,
} from '@shared/product-pull';
import { fileToDataUrl, isElectronEnv, resolveMediaUrl, rpc, subscribeEvents } from '@renderer/lib/api';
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
}> = [
  { id: 'all', labelTh: 'ทุกแพลตฟอร์ม', labelEn: 'All Platforms', btnColor: 'bg-teal-600 hover:bg-teal-700' },
  { id: 'tiktok', labelTh: 'คลัง TikTok', labelEn: 'TikTok Showcase', btnColor: 'bg-slate-800 hover:bg-slate-700' },
  { id: 'shopee', labelTh: 'คลัง Shopee', labelEn: 'Shopee Affiliate', btnColor: 'bg-orange-600 hover:bg-orange-700' },
  { id: 'lazada', labelTh: 'คลัง Lazada', labelEn: 'Lazada Affiliate', btnColor: 'bg-indigo-600 hover:bg-indigo-700' },
  { id: 'facebook', labelTh: 'คลัง Facebook', labelEn: 'Facebook Shop', btnColor: 'bg-blue-600 hover:bg-blue-700' },
  { id: 'manual', labelTh: 'อื่นๆ / เพิ่มเอง', labelEn: 'Other / Manual', btnColor: 'bg-emerald-600 hover:bg-emerald-700' },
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
  const [pullMode, setPullMode] = useState<'auto' | 'url'>('auto');
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [pullKeyword, setPullKeyword] = useState('');
  const [pullSort, setPullSort] = useState<'sales' | 'commission'>('sales');
  const [quickUrlInput, setQuickUrlInput] = useState('');

  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<'latest' | 'commission' | 'sales' | 'price_asc' | 'price_desc'>('latest');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [pulling, setPulling] = useState(false);
  const [batchBusy, setBatchBusy] = useState<string | null>(null);
  const [enhancingId, setEnhancingId] = useState<string | null>(null);
  const [linkRefreshStatus, setLinkRefreshStatus] = useState<LinkRefreshState | null>(null);

  useEffect(() => {
    let active = true;
    void rpc<LinkRefreshState>('links.refreshStatus')
      .then((st) => {
        if (active && st) setLinkRefreshStatus(st);
      })
      .catch(() => {});
    const unsub = subscribeEvents((evt) => {
      if (evt.type === 'links-refreshed' && evt.payload) {
        setLinkRefreshStatus(evt.payload as LinkRefreshState);
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingProd, setEditingProd] = useState<ProductItem | null>(null);
  const [previewProd, setPreviewProd] = useState<ProductItem | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showShopeePullModal, setShowShopeePullModal] = useState(false);

  // Shopee Affiliate Pull Modal state (Image 2)
  const [shopeePullType, setShopeePullType] = useState<'category' | 'keyword'>('category');
  const [shopeeCategory, setShopeeCategory] = useState('Commissions XTRA');
  const [shopeeKeyword, setShopeeKeyword] = useState('');
  const [shopeeCount, setShopeeCount] = useState(20);
  const [shopeeSortBy, setShopeeSortBy] = useState<'sales' | 'commission'>('sales');
  const [shopeeSpeed, setShopeeSpeed] = useState<'slow' | 'normal' | 'fast'>('normal');
  const [shopeeFetchLinks, setShopeeFetchLinks] = useState(true);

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

  // Optional Advanced Import Modal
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
      if (p?.sourcePlatform) {
        map[p.sourcePlatform] = (map[p.sourcePlatform] || 0) + 1;
      }
    }
    return map;
  }, [products]);

  const categories = useMemo(() => {
    const set = new Set<string>([
      'ALL',
      BESTSELLER_1K_CATEGORY,
      'รถ',
      'อุปกรณ์รถ',
      'รถไฟฟ้า',
      'อุปกรณ์รถไฟฟ้า',
      'จักรยานและจักรยานไฟฟ้า',
      'Game',
      'Accessories',
    ]);
    products.forEach((p) => {
      if (p?.category) set.add(p.category);
    });
    return Array.from(set);
  }, [products]);

  const bestseller1kCount = useMemo(
    () => products.filter((p) => isBestseller1k(p)).length,
    [products],
  );

  const uncategorizedCount = products.filter((p) => !p.aiCategorized).length;
  const unrenamedCount = products.filter((p) => !p.aiRenamed).length;

  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = products.filter((p) => {
      if (!p) return false;
      if (tab !== 'all' && p.sourcePlatform !== tab) return false;
      if (categoryFilter === BESTSELLER_1K_CATEGORY) {
        if (!isBestseller1k(p)) return false;
      } else if (categoryFilter !== 'ALL' && p.category !== categoryFilter) {
        return false;
      }
      if (favoritesOnly && !p.favorite) return false;
      if (q) {
        const hay = `${p.name || ''} ${p.shortName || ''} ${p.externalProductId || ''} ${p.id || ''} ${p.category || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'commission') return (b.commissionRate || 0) - (a.commissionRate || 0);
      if (sortBy === 'sales') return getEffectiveSalesCount(b) - getEffectiveSalesCount(a);
      if (sortBy === 'price_asc') return (a.price || 0) - (b.price || 0);
      if (sortBy === 'price_desc') return (b.price || 0) - (a.price || 0);
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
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
    setFormName(p.name || '');
    setFormExternalId(p.externalProductId || '');
    setFormPlatform(p.sourcePlatform || 'shopee');
    setFormCategory(p.category || '');
    setFormPrice(String(p.price || 0));
    setFormCommission(String(p.commissionRate || 8));
    setFormUrl(p.affiliateUrl || '');
    setFormPoints((p.sellingPoints || []).join('\n'));
    setFormImages(p.images || []);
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
      sellingPoints: formPoints.split('\n').map((s) => s.trim()).filter(Boolean),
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

  // Direct 1-click auto-pull (ZERO CSV needed!)
  const executePlatformPull = async (autoPull?: {
    pullType: 'category' | 'keyword';
    categoryTab: string;
    keyword: string;
    sortBy: 'sales' | 'commission';
    limit: number;
    speed: 'slow' | 'normal' | 'fast';
    fetchAffiliateLinks: boolean;
  }) => {
    setPulling(true);
    try {
      const targetPlatform: ProductSourcePlatform | 'all' = tab === 'manual' ? 'all' : tab;
      const effectiveSort = autoPull ? autoPull.sortBy : pullSort;
      const res = await rpc<{
        addedCount: number;
        updatedCount: number;
        sessionOpened: boolean;
        interactiveAutoImport?: boolean;
      }>('products.pullFromPlatform', {
        platform: targetPlatform,
        accountId: selectedAccountId || matchingAccounts[0]?.id || null,
        keyword: autoPull ? autoPull.keyword : pullKeyword.trim(),
        sort: effectiveSort,
        limit: autoPull ? autoPull.limit : 20,
        autoPull,
        mode:
          isElectronEnv() && matchingAccounts.length > 0 && targetPlatform !== 'all'
            ? 'session'
            : 'market_sync',
      });
      await refresh();
      if (res.interactiveAutoImport) {
        const sortLabel = effectiveSort === 'commission' ? 'ค่าคอมสูงสุด' : 'ขายดีสุด';
        notify(
          isTh
            ? `เปิดหน้า ${targetPlatform.toUpperCase()} แล้ว (เรียง: ${sortLabel}) — เลือกสินค้าให้ครบ แล้วกดปุ่มเขียว "⚡ ดึงสินค้าหน้านี้เลย" บนหน้าต่างเบราว์เซอร์เมื่อพร้อม`
            : `${targetPlatform.toUpperCase()} opened (${effectiveSort}) — pick products, then click the green button when ready!`,
          'info',
        );
      } else {
        notify(
          isTh
            ? `ดึงสินค้าจาก ${targetPlatform === 'all' ? 'ทุกแพลตฟอร์ม' : targetPlatform.toUpperCase()} สำเร็จ! เพิ่มใหม่ ${res.addedCount} อัปเดต ${res.updatedCount} รายการ`
            : `Auto-pulled ${targetPlatform.toUpperCase()}: +${res.addedCount} new, ${res.updatedCount} updated`,
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setPulling(false);
    }
  };

  const handleDirectAutoPull = async () => {
    if (pullMode === 'url') {
      setPulling(true);
      try {
        if (!quickUrlInput.trim()) {
          notify(isTh ? 'กรุณาวางลิงก์สินค้าอย่างน้อย 1 ลิงก์' : 'Paste at least 1 product URL', 'error');
          return;
        }
        const res = await rpc<{ addedCount: number; parsedCount: number }>('products.importBulk', {
          platform: tab === 'all' ? 'shopee' : tab,
          rawText: quickUrlInput.trim(),
          fetchMeta: true,
        });
        setQuickUrlInput('');
        await refresh();
        notify(
          isTh
            ? `ดึงข้อมูลจากลิงก์เข้าคลังสำเร็จทันที ${res.addedCount} รายการ!`
            : `Auto-pulled ${res.addedCount} product(s) from URL!`,
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        setPulling(false);
      }
      return;
    }

    // For Shopee tab on Desktop with connected account, open the Shopee Affiliate Pull Config Modal
    // synced 1:1 with whatever keyword & sort order the user already picked on the toolbar!
    if (tab === 'shopee' && isElectronEnv() && matchingAccounts.length > 0) {
      const kw = pullKeyword.trim();
      setShopeeSortBy(pullSort);
      if (kw) {
        setShopeePullType('keyword');
        setShopeeKeyword(kw);
      } else {
        setShopeePullType('category');
        setShopeeKeyword('');
        if (pullSort === 'commission' && (shopeeCategory === 'Top Performing' || shopeeCategory === 'All')) {
          setShopeeCategory('Commissions XTRA');
        } else if (pullSort === 'sales' && (shopeeCategory === 'Commissions XTRA' || shopeeCategory === 'All')) {
          setShopeeCategory('Top Performing');
        }
      }
      setShowShopeePullModal(true);
      return;
    }

    await executePlatformPull();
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
          : `Imported ${res.addedCount} products`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBulkImporting(false);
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
    notify(isTh ? `ส่งออก ${targetList.length} รายการเป็น ${format.toUpperCase()} แล้ว` : `Exported ${targetList.length}`);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  if (!db) return null;

  const activeTabMeta = WAREHOUSE_TABS.find((t) => t.id === tab) || WAREHOUSE_TABS[0];

  return (
    <div className="space-y-5">
      <PageHeader
        title={isTh ? 'คลังสินค้าของฉัน' : 'My Product Warehouse'}
        subtitle={
          isTh
            ? 'กดดึงสินค้าเข้าคลังอัตโนมัติได้ทันทีทุกแพลตฟอร์ม (TikTok, Shopee, Lazada, Facebook) พร้อมรูปสินค้าและลิงก์ Affiliate ไม่ต้องสร้างไฟล์ CSV'
            : 'Auto-pull products with photos & affiliate links across TikTok, Shopee, Lazada, and Facebook in one click — no CSV needed.'
        }
      />

      {/* Top Studio Action Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={batchBusy === 'cat'}
          onClick={async () => {
            setBatchBusy('cat');
            try {
              const res = await rpc<{ count: number }>('products.batchCategorize', {
                ids: selectedIds.length ? selectedIds : undefined,
              });
              await refresh();
              notify(isTh ? `จัดหมวด AI สำเร็จ ${res.count} รายการ` : `Categorized ${res.count}`);
            } finally {
              setBatchBusy(null);
            }
          }}
        >
          <Sparkles className="h-3.5 w-3.5 text-teal-500" />
          {isTh ? `จัดหมวด AI (${uncategorizedCount || products.length})` : `AI Categorize (${uncategorizedCount || products.length})`}
        </Button>

        <Button
          size="sm"
          variant="secondary"
          disabled={batchBusy === 'rename'}
          onClick={async () => {
            setBatchBusy('rename');
            try {
              const res = await rpc<{ count: number }>('products.batchRename', {
                ids: selectedIds.length ? selectedIds : undefined,
              });
              await refresh();
              notify(isTh ? `ปรับชื่อ AI สำเร็จ ${res.count} รายการ` : `Renamed ${res.count}`);
            } finally {
              setBatchBusy(null);
            }
          }}
        >
          <Wand2 className="h-3.5 w-3.5 text-amber-500" />
          {isTh ? `ปรับชื่อ AI (${unrenamedCount || products.length})` : `AI Rename (${unrenamedCount || products.length})`}
        </Button>

        <Button
          size="sm"
          variant="secondary"
          disabled={batchBusy === 'sync'}
          onClick={async () => {
            setBatchBusy('sync');
            try {
              const res = await rpc<{ updated: number }>('products.refreshFromMarket');
              await refresh();
              notify(isTh ? `อัปเดตข้อมูลและรูปจากตลาดแล้ว ${res.updated} รายการ` : `Refreshed ${res.updated}`);
            } finally {
              setBatchBusy(null);
            }
          }}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${batchBusy === 'sync' ? 'animate-spin' : ''}`} />
          {isTh ? 'อัปเดตจากตลาด' : 'Sync Market'}
        </Button>

        <Button
          size="sm"
          variant="secondary"
          disabled={batchBusy === 'links' || Boolean(linkRefreshStatus?.running)}
          onClick={async () => {
            setBatchBusy('links');
            try {
              const res = await rpc<LinkRefreshState>('links.refreshNow');
              setLinkRefreshStatus(res);
              await refresh();
              notify(
                res.message || 'ตรวจสต็อกและอัปเดตลิงก์ปักตะกร้าเรียบร้อย!',
                res.removedOutOfStock ? 'info' : 'ok',
              );
            } catch (err) {
              notify(err instanceof Error ? err.message : String(err), 'error');
            } finally {
              setBatchBusy(null);
            }
          }}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 text-emerald-500 ${batchBusy === 'links' || linkRefreshStatus?.running ? 'animate-spin' : ''}`}
          />
          {isTh ? 'ตรวจสต็อก & ลบของหมด' : 'Check Stock & Clean'}
        </Button>

        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            setBulkPlatform(tab === 'all' ? 'shopee' : tab);
            setShowImportModal(true);
          }}
        >
          <Code2 className="h-3.5 w-3.5 text-teal-500" />
          {isTh ? 'ดึงจากหน้าเว็บที่ล็อกอิน / นำเข้าไฟล์' : 'Web Extractor / Import'}
        </Button>

        <Button size="sm" variant="secondary" onClick={() => handleExport('csv')}>
          <Download className="h-3.5 w-3.5" />
          {isTh ? 'ส่งออก' : 'Export'}
        </Button>

        <Button size="sm" variant="primary" onClick={openCreateModal}>
          <Plus className="h-3.5 w-3.5" />
          {isTh ? 'เพิ่มสินค้าเอง' : 'Add Product'}
        </Button>
      </div>

      {/* Live Background Stock Auto-Cleanup Status Strip */}
      {linkRefreshStatus && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                linkRefreshStatus.running
                  ? 'animate-ping bg-amber-500'
                  : linkRefreshStatus.enabled
                    ? 'bg-emerald-500'
                    : 'bg-slate-400'
              }`}
            />
            <span className="font-semibold text-[var(--studio-ink)] truncate">
              {isTh
                ? `ตรวจสต็อกและลบสินค้าหมดสต็อกอัตโนมัติทุก ${linkRefreshStatus.intervalMin} นาทีขณะเปิดโปรแกรม`
                : `Auto stock-check & out-of-stock cleanup every ${linkRefreshStatus.intervalMin}m while open`}
            </span>
          </div>
          <span className="text-[11px] text-[var(--studio-muted)] truncate max-w-full">
            {linkRefreshStatus.message}
          </span>
        </div>
      )}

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

      {/* Direct 1-Click Auto-Pull Panel (NO CSV REQUIRED!) */}
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setPullMode('auto')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer ${
                pullMode === 'auto'
                  ? 'bg-teal-600 text-white'
                  : 'bg-[var(--studio-surface-2)] text-[var(--studio-muted)]'
              }`}
            >
              <Zap className="h-3.5 w-3.5" />
              {isTh ? 'ดึงสินค้าอัตโนมัติ (1 คลิก ไม่ต้องใช้ CSV)' : 'Direct Auto-Pull (1-Click)'}
            </button>
            <button
              type="button"
              onClick={() => setPullMode('url')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer ${
                pullMode === 'url'
                  ? 'bg-teal-600 text-white'
                  : 'bg-[var(--studio-surface-2)] text-[var(--studio-muted)]'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              {isTh ? 'วางลิงก์สินค้าแล้วดึงทันที' : 'Paste Product Link(s)'}
            </button>
          </div>
          <span className="text-[11px] text-[var(--studio-muted)]">
            {isTh ? 'นำเข้าพร้อมรูปภาพและลิงก์ Affiliate อัตโนมัติ' : 'Automatically imports photos & affiliate links'}
          </span>
        </div>

        {pullMode === 'auto' ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
            <div className="md:col-span-3">
              <FieldLabel>{isTh ? 'บัญชีที่เชื่อม (ไม่บังคับ)' : 'Account (Optional)'}</FieldLabel>
              <Select
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
              >
                <option value="">
                  {matchingAccounts.length > 0
                    ? `${matchingAccounts[0].label} (${matchingAccounts[0].platform.toUpperCase()})`
                    : isTh
                      ? 'ดึงอัตโนมัติ (ไม่ต้องล็อกอิน)'
                      : 'Auto-Pull (No Login Needed)'}
                </option>
                {matchingAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label} — {a.platform.toUpperCase()}
                  </option>
                ))}
              </Select>
            </div>

            <div className="md:col-span-4">
              <FieldLabel>{isTh ? 'คำค้นหาสินค้า (เว้นว่าง = ดึงขายดีทั้งหมด)' : 'Keyword Filter (Blank = Top Picks)'}</FieldLabel>
              <Input
                placeholder={isTh ? 'เช่น พัดลม, กันแดด, หูฟัง, เสื้อ, เก้าอี้...' : 'e.g. fan, serum, earbuds...'}
                value={pullKeyword}
                onChange={(e) => setPullKeyword(e.target.value)}
              />
            </div>

            <div className="md:col-span-2">
              <FieldLabel>{isTh ? 'เรียงตาม' : 'Priority'}</FieldLabel>
              <Select
                value={pullSort}
                onChange={(e) => setPullSort(e.target.value as 'sales' | 'commission')}
              >
                <option value="sales">{isTh ? 'ขายดีสุด' : 'Top Sales'}</option>
                <option value="commission">{isTh ? 'ค่าคอมสูงสุด' : 'Top Com %'}</option>
              </Select>
            </div>

            <div className="md:col-span-3">
              <button
                type="button"
                onClick={() => void handleDirectAutoPull()}
                disabled={pulling}
                className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold text-white shadow-sm transition cursor-pointer disabled:opacity-50 ${activeTabMeta.btnColor}`}
              >
                <Download className={`h-4 w-4 ${pulling ? 'animate-bounce' : ''}`} />
                {pulling
                  ? isTh
                    ? 'กำลังดึงสินค้า...'
                    : 'Pulling...'
                  : tab === 'all' || tab === 'manual'
                    ? isTh
                      ? 'ดึงสินค้าทุกแพลตฟอร์ม'
                      : 'Pull All Platforms'
                    : isTh
                      ? `ดึงสินค้าจาก ${tab.charAt(0).toUpperCase() + tab.slice(1)}`
                      : `Pull ${tab}`}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              className="flex-1"
              placeholder={
                isTh
                  ? 'วางลิงก์สินค้า Shopee / TikTok / Lazada / Facebook (วางหลายลิงก์คั่นด้วยเว้นวรรคหรือเครื่องหมาย , ได้)...'
                  : 'Paste Shopee / TikTok / Lazada / Facebook URL(s)...'
              }
              value={quickUrlInput}
              onChange={(e) => setQuickUrlInput(e.target.value)}
            />
            <Button
              type="button"
              variant="primary"
              disabled={pulling}
              onClick={() => void handleDirectAutoPull()}
              className="shrink-0"
            >
              <Download className="h-4 w-4" />
              {pulling ? '...' : isTh ? 'ดึงเข้าคลังทันที' : 'Pull URL Now'}
            </Button>
          </div>
        )}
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
                {c === 'ALL'
                  ? isTh
                    ? 'ทุกหมวดหมู่'
                    : 'All Categories'
                  : c === BESTSELLER_1K_CATEGORY
                    ? `🔥 ${c} (${bestseller1kCount})`
                    : c}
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

      {selectMode && (
        <Card className="flex flex-wrap items-center justify-between gap-2 border-teal-500/40 bg-teal-500/8 px-4 py-2.5">
          <div className="flex items-center gap-3 text-xs font-semibold">
            <span>{isTh ? `เลือกแล้ว ${selectedIds.length} รายการ` : `${selectedIds.length} selected`}</span>
            <button
              onClick={() =>
                setSelectedIds(
                  selectedIds.length === filteredProducts.length
                    ? []
                    : filteredProducts.map((p) => p.id),
                )
              }
              className="text-teal-500 underline cursor-pointer"
            >
              {selectedIds.length === filteredProducts.length ? 'ยกเลิกทั้งหมด' : 'เลือกทั้งหมด'}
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
                  notify(isTh ? 'ลบรายการที่เลือกแล้ว' : 'Deleted', 'info');
                }}
              >
                <Trash2 className="h-3.5 w-3.5" /> ลบ ({selectedIds.length})
              </Button>
            </div>
          )}
        </Card>
      )}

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
              ? 'กดปุ่ม "ดึงสินค้า" ด้านบนเพื่อดึงสินค้าพร้อมรูปและลิงก์ Affiliate เข้าคลังทันทีโดยไม่ต้องใช้ CSV'
              : 'Click Pull above to import products with photos and affiliate links directly.'
          }
          action={
            <Button variant="primary" onClick={() => void handleDirectAutoPull()}>
              <Download className="h-4 w-4" />
              {isTh ? 'ดึงสินค้าเข้าคลังอัตโนมัติเลย' : 'Auto-Pull Catalog Now'}
            </Button>
          }
        />
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {filteredProducts.map((prod) => {
            const img = prod.images?.[prod.mainImageIndex] || prod.images?.[0];
            const isChecked = selectedIds.includes(prod.id);
            return (
              <Card
                key={prod.id}
                className={`group flex flex-col justify-between overflow-hidden transition hover:-translate-y-0.5 hover:border-teal-500/40 ${
                  isChecked ? 'ring-2 ring-teal-500 border-teal-500' : ''
                }`}
              >
                <div>
                  {/* Cover Image */}
                  <div
                    className="relative aspect-[4/3] w-full overflow-hidden"
                    style={{ background: PLATFORM_GRADIENT[prod.sourcePlatform] || PLATFORM_GRADIENT.manual }}
                  >
                    {img ? (
                      <img
                        src={resolveMediaUrl(img)}
                        alt={prod.shortName}
                        loading="lazy"
                        referrerPolicy="no-referrer"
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

                    <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                      {selectMode && (
                        <button
                          onClick={() => toggleSelect(prod.id)}
                          className="rounded-lg bg-slate-900/80 p-1 text-white cursor-pointer"
                        >
                          {isChecked ? <CheckSquare className="h-4 w-4 text-teal-400" /> : <Square className="h-4 w-4" />}
                        </button>
                      )}
                      <span className="rounded-full bg-slate-950/75 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white backdrop-blur">
                        {prod.sourcePlatform}
                      </span>
                    </div>

                    <button
                      onClick={async () => {
                        await rpc('products.update', { id: prod.id, favorite: !prod.favorite });
                        await refresh();
                      }}
                      className="absolute top-2.5 right-2.5 rounded-full bg-slate-950/65 p-1.5 text-white backdrop-blur transition hover:bg-slate-950 cursor-pointer"
                    >
                      <Heart className={`h-4 w-4 ${prod.favorite ? 'fill-rose-500 text-rose-500' : ''}`} />
                    </button>

                    <label
                      title={isTh ? 'เปลี่ยน/เพิ่มรูปสินค้า' : 'Upload photo'}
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
                            images: [dataUrl, ...(prod.images || [])],
                            mainImageIndex: 0,
                          });
                          await refresh();
                          notify(isTh ? 'อัปโหลดรูปสินค้าแล้ว' : 'Image updated');
                        }}
                      />
                    </label>
                  </div>

                  {/* Body */}
                  <div className="p-3.5">
                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                      <Badge tone="emerald">คอม {prod.commissionRate}%</Badge>
                      {isBestseller1k(prod) && (
                        <Badge tone="amber">
                          <Flame className="h-3 w-3" />
                          ขายดี 1,000+
                        </Badge>
                      )}
                      {prod.soldLabel && (!isBestseller1k(prod) || prod.soldLabel !== 'สินค้าใหม่') && (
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
                    <div className="mt-0.5 truncate text-[11px] text-teal-600 dark:text-teal-400">
                      {prod.category}
                    </div>

                    {/* Visible Affiliate Link Bar */}
                    <div className="mt-2 flex items-center justify-between gap-1.5 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-2.5 py-1.5 text-[11px]">
                      {prod.affiliateUrl ? (
                        <>
                          <a
                            href={prod.affiliateUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="flex min-w-0 items-center gap-1 truncate font-medium text-teal-600 hover:underline dark:text-teal-400"
                            title={prod.affiliateUrl}
                          >
                            <ExternalLink className="h-3 w-3 shrink-0" />
                            <span className="truncate">{prod.affiliateUrl.replace(/^https?:\/\//, '')}</span>
                          </a>
                          <button
                            onClick={() => {
                              void navigator.clipboard.writeText(prod.affiliateUrl);
                              notify(isTh ? 'คัดลอกลิงก์ Affiliate แล้ว!' : 'Copied affiliate link!');
                            }}
                            className="shrink-0 rounded p-0.5 text-[var(--studio-muted)] hover:text-[var(--studio-ink)] cursor-pointer"
                            title="คัดลอกลิงก์ Affiliate"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={() => openEditModal(prod)}
                          className="text-[11px] text-amber-500 hover:underline cursor-pointer"
                        >
                          + เพิ่มลิงก์ Affiliate
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Footer */}
                <div className="flex items-center justify-between border-t border-[var(--studio-border)] px-3.5 py-2.5">
                  <span className="text-base font-extrabold text-[var(--studio-ink)]">
                    ฿{(prod.price || 0).toLocaleString()}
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
                      onClick={() => openEditModal(prod)}
                      title={isTh ? 'แก้ไขสินค้า/ลิงก์' : 'Edit'}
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
                      className="rounded-lg p-1.5 text-teal-500 hover:bg-teal-500/12 cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => navigate(`/create?productId=${prod.id}`)}
                      title={isTh ? 'สร้างวิดีโอสินค้านี้' : 'Create video'}
                      className="rounded-lg p-1.5 text-amber-500 hover:bg-amber-500/15 cursor-pointer"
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
          {filteredProducts.map((prod) => {
            const img = prod.images?.[prod.mainImageIndex] || prod.images?.[0];
            return (
              <div key={prod.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {selectMode && (
                    <button onClick={() => toggleSelect(prod.id)} className="cursor-pointer">
                      {selectedIds.includes(prod.id) ? (
                        <CheckSquare className="h-4 w-4 text-teal-500" />
                      ) : (
                        <Square className="h-4 w-4 text-[var(--studio-muted)]" />
                      )}
                    </button>
                  )}
                  {img && (
                    <img
                      src={resolveMediaUrl(img)}
                      alt={prod.shortName}
                      referrerPolicy="no-referrer"
                      className="h-12 w-12 shrink-0 rounded-lg object-cover border border-[var(--studio-border)]"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Badge tone="teal">{prod.sourcePlatform.toUpperCase()}</Badge>
                      {isBestseller1k(prod) && (
                        <Badge tone="amber">
                          <Flame className="h-3 w-3" />
                          1,000+
                        </Badge>
                      )}
                      <span className="truncate text-sm font-bold">{prod.shortName || prod.name}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--studio-muted)]">
                      <span>ID {prod.externalProductId || prod.id}</span>
                      <span>• {prod.category}</span>
                      {prod.affiliateUrl && (
                        <a href={prod.affiliateUrl} target="_blank" rel="noreferrer" className="text-teal-500 hover:underline">
                          🔗 ลิงก์ Affiliate
                        </a>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <Badge tone="emerald">คอม {prod.commissionRate}%</Badge>
                  <span className="text-sm font-extrabold">฿{(prod.price || 0).toLocaleString()}</span>
                  <Button size="sm" variant="primary" onClick={() => navigate(`/create?productId=${prod.id}`)}>
                    <Clapperboard className="h-3.5 w-3.5" /> {isTh ? 'สร้างคลิป' : 'Create'}
                  </Button>
                </div>
              </div>
            );
          })}
        </Card>
      )}

      {/* Optional Advanced Modal: Live Browser Extractor + Multi-URL / File Import */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
          <Card className="max-h-[90vh] w-full max-w-2xl overflow-y-auto p-6">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold">
                  {isTh ? 'ดึงสินค้าจากหน้าเว็บที่ล็อกอินไว้ / วางลิงก์หลายรายการ' : 'Live Browser Extractor & Multi-URL Import'}
                </h2>
                <p className="text-xs text-[var(--studio-muted)]">
                  {isTh
                    ? 'ไม่ต้องทำไฟล์ CSV — วางลิงก์หลายบรรทัด หรือคัดลอกสคริปต์ด้านล่างไปดึงรายการสินค้าจากแท็บ Shopee/TikTok/Lazada ของคุณได้ทันที'
                    : 'No CSV required — paste URLs directly or run the 1-click extractor in your logged-in affiliate tab.'}
                </p>
              </div>
              <button onClick={() => setShowImportModal(false)} className="rounded-lg p-1.5 hover:bg-[var(--studio-surface-2)] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleBulkImport} className="space-y-4">
              <div className="rounded-xl border border-teal-500/30 bg-teal-500/8 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <Code2 className="h-4 w-4 text-teal-500" />
                    {isTh
                      ? 'สคริปต์ดึงสินค้าจากแท็บ TikTok / Shopee / Lazada ที่ล็อกอินไว้ (1 คลิก)'
                      : '1-Click Live Tab Extractor'}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      void navigator.clipboard.writeText(BROWSER_WAREHOUSE_EXTRACTOR_SNIPPET);
                      notify('คัดลอกสคริปต์แล้ว! กด F12 → Console บนหน้าคลัง Shopee/TikTok/Lazada แล้วนำผลมาวางด้านล่าง');
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {isTh ? 'คัดลอกสคริปต์ดึงหน้าเว็บ' : 'Copy Script'}
                  </Button>
                </div>
                <p className="mt-1.5 text-[11px] text-[var(--studio-muted)]">
                  เปิดหน้าคลังสินค้า TikTok Showcase / Shopee Affiliate / Lazada ที่ล็อกอินไว้ → กด F12 → Console → วางสคริปต์ → ก๊อปปี้เข้า Clipboard อัตโนมัติพร้อมรูป ราคา ค่าคอม และลิงก์ Affiliate → นำมาวางช่องด้านล่างแล้วกดดึงเข้าคลัง
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <FieldLabel>{isTh ? 'แพลตฟอร์มเริ่มต้น' : 'Platform'}</FieldLabel>
                  <Select
                    value={bulkPlatform}
                    onChange={(e) => setBulkPlatform(e.target.value as ProductSourcePlatform)}
                  >
                    <option value="tiktok">TikTok Showcase / Shop</option>
                    <option value="shopee">Shopee Affiliate TH</option>
                    <option value="lazada">Lazada Affiliate TH</option>
                    <option value="facebook">Facebook Commerce</option>
                  </Select>
                </div>
                <div>
                  <FieldLabel>{isTh ? 'หรือเลือกไฟล์ JSON/CSV ที่มีอยู่ (ไม่บังคับ)' : 'Optional JSON/CSV File'}</FieldLabel>
                  <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--studio-border)] py-2 text-xs font-semibold hover:border-teal-500">
                    <Upload className="h-4 w-4 text-teal-500" />
                    {isTh ? 'เลือกไฟล์ .json / .csv' : 'Choose file'}
                    <input
                      type="file"
                      accept=".csv,.json,.txt"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (file) setBulkText(await file.text());
                      }}
                    />
                  </label>
                </div>
              </div>

              <div>
                <FieldLabel>{isTh ? 'วางลิงก์สินค้า (บรรทัดละลิงก์) หรือวาง JSON ที่คัดลอกจากหน้าเว็บ' : 'Paste URLs or Extracted JSON'}</FieldLabel>
                <Textarea
                  rows={5}
                  placeholder={'https://shopee.co.th/product/...\nhttps://shop.tiktok.com/view/product/...\nหรือกด Ctrl+V วาง JSON จากสคริปต์ดึงหน้าเว็บ'}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  required
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setShowImportModal(false)}>
                  {isTh ? 'ยกเลิก' : 'Cancel'}
                </Button>
                <Button type="submit" variant="primary" disabled={bulkImporting}>
                  <Download className="h-4 w-4" />
                  {bulkImporting ? '...' : isTh ? 'ดึงเข้าคลังสินค้าเลย' : 'Import Now'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* Add / Edit Product Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
          <Card className="max-h-[90vh] w-full max-w-lg overflow-y-auto p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold">
                {editingProd ? (isTh ? 'แก้ไขข้อมูลสินค้า' : 'Edit Product') : isTh ? 'เพิ่มสินค้าใหม่' : 'Add Product'}
              </h2>
              <button onClick={() => setShowAddModal(false)} className="rounded-lg p-1.5 hover:bg-[var(--studio-surface-2)] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveForm} className="space-y-3">
              <div>
                <FieldLabel>{isTh ? 'ชื่อสินค้า' : 'Name'}</FieldLabel>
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
                  <Input value={formExternalId} onChange={(e) => setFormExternalId(e.target.value)} />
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
                <FieldLabel>{isTh ? 'รูปภาพสินค้า' : 'Photos'}</FieldLabel>
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--studio-border)] py-2.5 text-xs font-semibold hover:border-teal-500">
                  <ImagePlus className="h-4 w-4 text-teal-500" />
                  {formImages.length ? `${formImages.length} image(s) ready` : isTh ? 'อัปโหลดรูปสินค้า' : 'Upload Photos'}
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

      {/* Shopee Affiliate Pull Config Modal */}
      {showShopeePullModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <Card className="w-full max-w-lg p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold">
                {isTh ? 'ดึงสินค้าจาก Shopee Affiliate' : 'Pull from Shopee Affiliate'}
              </h2>
              <button
                onClick={() => setShowShopeePullModal(false)}
                className="rounded-lg p-1 hover:bg-[var(--studio-surface-2)] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Tabs */}
            <div className="mb-4 flex gap-1.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-1">
              <button
                type="button"
                onClick={() => setShopeePullType('category')}
                className={`flex-1 rounded-lg py-1.5 text-xs font-bold transition cursor-pointer ${
                  shopeePullType === 'category'
                    ? 'bg-[var(--studio-surface)] text-[var(--studio-ink)] shadow-xs'
                    : 'text-[var(--studio-muted)]'
                }`}
              >
                {isTh ? 'ตามหมวดแนะนำ' : 'By Category'}
              </button>
              <button
                type="button"
                onClick={() => setShopeePullType('keyword')}
                className={`flex-1 rounded-lg py-1.5 text-xs font-bold transition cursor-pointer ${
                  shopeePullType === 'keyword'
                    ? 'bg-[var(--studio-surface)] text-[var(--studio-ink)] shadow-xs'
                    : 'text-[var(--studio-muted)]'
                }`}
              >
                {isTh ? 'ค้นหาด้วยคำ' : 'Search Keyword'}
              </button>
            </div>

            <div className="space-y-4">
              {shopeePullType === 'category' ? (
                <div>
                  <FieldLabel>{isTh ? 'หมวด' : 'Category'}</FieldLabel>
                  <Select value={shopeeCategory} onChange={(e) => setShopeeCategory(e.target.value)}>
                    <option value="Commissions XTRA">Commissions XTRA (ค่าคอมพิเศษ)</option>
                    <option value="All">All (สินค้าทั้งหมด)</option>
                    <option value="Top Performing">Top Performing (ขายดีสูงสุด)</option>
                    <option value="Free Sample">Free Sample (ขอตัวอย่างฟรี)</option>
                    <option value="Gaming & Accessories">Gaming & Accessories</option>
                    <option value="Mobile & Tablets">Mobile & Tablets (มือถือ และแท็บเล็ต)</option>
                    <option value="Home & Living">Home & Living (เครื่องใช้ในบ้าน)</option>
                    <option value="Computers & Laptops">Computers & Laptops</option>
                    <option value="Sports & Outdoors">Sports & Outdoors (กีฬาและกิจกรรมกลางแจ้ง)</option>
                  </Select>
                </div>
              ) : (
                <div>
                  <FieldLabel>{isTh ? 'คำค้นหาสินค้า' : 'Keyword'}</FieldLabel>
                  <Input
                    placeholder={isTh ? 'เช่น พัดลมพกพา, กันแดด, เก้าอี้แคมป์ปิ้ง...' : 'e.g. mini fan, serum...'}
                    value={shopeeKeyword}
                    onChange={(e) => setShopeeKeyword(e.target.value)}
                  />
                </div>
              )}

              <div>
                <FieldLabel>{isTh ? 'เรียงลำดับบนเบราว์เซอร์ Shopee (ตรงกับที่เลือกไว้)' : 'Sort Order on Shopee Browser'}</FieldLabel>
                <Select
                  value={shopeeSortBy}
                  onChange={(e) => {
                    const next = e.target.value as 'sales' | 'commission';
                    setShopeeSortBy(next);
                    setPullSort(next);
                  }}
                >
                  <option value="commission">{isTh ? '💰 ค่าคอมสูงสุด (Highest Commission)' : 'Highest Commission'}</option>
                  <option value="sales">{isTh ? '🔥 ขายดีสุด (Top Sales)' : 'Top Sales'}</option>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldLabel>{isTh ? 'จำนวนสินค้า' : 'Quantity'}</FieldLabel>
                  <Select value={String(shopeeCount)} onChange={(e) => setShopeeCount(Number(e.target.value))}>
                    <option value="10">10 รายการ</option>
                    <option value="20">20 รายการ</option>
                    <option value="40">40 รายการ</option>
                    <option value="60">60 รายการ</option>
                    <option value="100">100 รายการ</option>
                  </Select>
                </div>
                <div>
                  <FieldLabel>{isTh ? 'ความเร็ว' : 'Speed'}</FieldLabel>
                  <Select
                    value={shopeeSpeed}
                    onChange={(e) => setShopeeSpeed(e.target.value as 'slow' | 'normal' | 'fast')}
                  >
                    <option value="slow">ช้า (ปลอดภัยสุด)</option>
                    <option value="normal">ปกติ</option>
                    <option value="fast">เร็ว</option>
                  </Select>
                  <div className="mt-1 text-[10px] text-[var(--studio-muted)]">
                    ช้ากว่าดูเป็นธรรมชาติกว่า
                  </div>
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={shopeeFetchLinks}
                  onChange={(e) => setShopeeFetchLinks(e.target.checked)}
                  className="h-4 w-4 accent-orange-600"
                />
                <span>
                  {isTh
                    ? 'ดักจับลิงก์ Affiliate อัตโนมัติเมื่อคุณกดรับลิงก์แบบทีเดียวเอง (ไม่เด้งเซฟ CSV)'
                    : 'Capture Affiliate short links silently when you click Batch Get Link (no CSV dialog)'}
                </span>
              </label>

              <div className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)] p-3 text-[11px] leading-relaxed text-[var(--studio-muted)]">
                ℹ️ รองรับหน้า Shopee Affiliate ทั้งภาษาไทยและ English แอปจะค้นหา/เลือกหมวด/เรียงลำดับให้ก่อนแล้ว <b>รอจนกว่าคุณจะเลือกสินค้าเสร็จ</b> จากนั้นกดปุ่มเขียว <b>"⚡ ดึงสินค้าหน้านี้เลย"</b> (หรือติ๊กเลือกแล้วกดรับลิงก์แบบทีเดียวเอง) เพื่อนำเข้าครับ
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <Button variant="secondary" onClick={() => setShowShopeePullModal(false)}>
                  {isTh ? 'ยกเลิก' : 'Cancel'}
                </Button>
                <Button
                  className="bg-orange-600 text-white hover:bg-orange-700"
                  disabled={pulling}
                  onClick={() => {
                    setShowShopeePullModal(false);
                    const kw = shopeeKeyword.trim();
                    setPullKeyword(kw);
                    setPullSort(shopeeSortBy);
                    void executePlatformPull({
                      pullType: shopeePullType,
                      categoryTab: shopeeCategory,
                      keyword: kw,
                      sortBy: shopeeSortBy,
                      limit: shopeeCount,
                      speed: shopeeSpeed,
                      fetchAffiliateLinks: shopeeFetchLinks,
                    });
                  }}
                >
                  <Download className="h-4 w-4" />
                  {isTh ? 'เริ่มดึงสินค้า' : 'Start Pulling'}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* Preview Modal */}
      {previewProd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
          <Card className="max-h-[90vh] w-full max-w-lg overflow-y-auto p-6">
            <div className="flex items-start justify-between gap-2">
              <div className="flex gap-1.5">
                <Badge tone="teal">{previewProd.sourcePlatform.toUpperCase()}</Badge>
                <Badge tone="emerald">คอม {previewProd.commissionRate}%</Badge>
                <Badge tone="amber">฿{(previewProd.price || 0).toLocaleString()}</Badge>
              </div>
              <button onClick={() => setPreviewProd(null)} className="rounded-lg p-1 hover:bg-[var(--studio-surface-2)] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            {(previewProd.images?.[previewProd.mainImageIndex] || previewProd.images?.[0]) && (
              <img
                src={resolveMediaUrl(previewProd.images[previewProd.mainImageIndex] || previewProd.images[0])}
                alt={previewProd.name}
                referrerPolicy="no-referrer"
                className="mt-3 h-52 w-full rounded-xl object-cover border border-[var(--studio-border)]"
              />
            )}
            <h2 className="mt-3 text-base font-bold">{previewProd.name}</h2>
            <p className="font-mono text-xs text-[var(--studio-muted)]">
              ID {previewProd.externalProductId || previewProd.id}
            </p>
            {previewProd.affiliateUrl && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
                <a href={previewProd.affiliateUrl} target="_blank" rel="noreferrer" className="truncate font-mono text-teal-500 hover:underline">
                  {previewProd.affiliateUrl}
                </a>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    void navigator.clipboard.writeText(previewProd.affiliateUrl);
                    notify('คัดลอกลิงก์ Affiliate แล้ว!');
                  }}
                >
                  <Copy className="h-3.5 w-3.5" /> คัดลอก
                </Button>
              </div>
            )}
            {previewProd.description && (
              <p className="mt-3 text-xs leading-relaxed text-[var(--studio-muted)]">
                {previewProd.description}
              </p>
            )}
            {(previewProd.sellingPoints || []).length > 0 && (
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
