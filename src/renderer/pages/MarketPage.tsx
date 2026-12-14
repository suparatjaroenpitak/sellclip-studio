import React, { useMemo, useState } from 'react';
import {
  Check,
  Download,
  Eye,
  Flame,
  Heart,
  LayoutGrid,
  Link2,
  List,
  Package,
  Plus,
  Search,
  Trophy,
  X,
} from 'lucide-react';
import type { MarketProduct, ProductSourcePlatform } from '@shared/types';
import { rpc } from '@renderer/lib/api';
import { useStudio } from '@renderer/lib/store';
import { Badge, Button, Card, Input, PageHeader, Select } from '@renderer/components/ui';

export const MarketPage: React.FC = () => {
  const { db, lang, refresh, notify } = useStudio();
  const isTh = lang === 'th';

  const [platformFilter, setPlatformFilter] = useState<'all' | ProductSourcePlatform>('all');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('ALL');
  const [sortBy, setSortBy] = useState<'rank' | 'commission' | 'sales' | 'price_asc'>('rank');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [previewItem, setPreviewItem] = useState<MarketProduct | null>(null);

  // Quick URL Import bar
  const [importUrl, setImportUrl] = useState('');
  const [importing, setImporting] = useState(false);
  const [pullingAll, setPullingAll] = useState(false);

  const market = db?.market ?? [];

  const categories = useMemo(() => {
    const set = new Set<string>(['ALL']);
    market.forEach((m) => set.add(m.category));
    return Array.from(set);
  }, [market]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = market.filter((m) => {
      if (platformFilter !== 'all' && m.source !== platformFilter) return false;
      if (category !== 'ALL' && m.category !== category) return false;
      if (favoritesOnly && !m.favorite) return false;
      if (q) {
        const hitTitle = m.title.toLowerCase().includes(q) || m.description.toLowerCase().includes(q);
        const hitId = m.externalProductId.toLowerCase().includes(q);
        if (!hitTitle && !hitId) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'commission') return b.commissionRate - a.commissionRate;
      if (sortBy === 'sales') return b.monthlySales - a.monthlySales;
      if (sortBy === 'price_asc') return a.price - b.price;
      return a.rank - b.rank;
    });
  }, [market, platformFilter, category, favoritesOnly, query, sortBy]);

  const handleAddMarket = async (id: string) => {
    await rpc('market.addToProducts', { id });
    await refresh();
    notify(isTh ? 'เพิ่มสินค้าเข้าคลังเรียบร้อย!' : 'Added to My Products!');
  };

  const handlePullVisiblePlatform = async () => {
    setPullingAll(true);
    try {
      const res = await rpc<{ addedCount: number; updatedCount: number }>('products.pullFromPlatform', {
        platform: platformFilter === 'manual' ? 'all' : platformFilter,
        mode: 'market_sync',
      });
      await refresh();
      notify(
        isTh
          ? `ดึงเข้าคลังแล้ว! เพิ่มใหม่ ${res.addedCount} อัปเดต ${res.updatedCount} รายการ`
          : `Pulled into catalog: +${res.addedCount} new, ${res.updatedCount} updated`,
      );
    } finally {
      setPullingAll(false);
    }
  };

  const handleUrlImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importUrl.trim()) return;
    setImporting(true);
    try {
      const res = await rpc<{ addedCount: number }>('products.importBulk', {
        platform: platformFilter === 'all' ? 'shopee' : platformFilter,
        rawText: importUrl.trim(),
        fetchMeta: true,
      });
      setImportUrl('');
      await refresh();
      notify(
        isTh
          ? `ดึงข้อมูลจากลิงก์เข้าคลังสำเร็จ (${res.addedCount} รายการ)`
          : `Imported ${res.addedCount} product from URL`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setImporting(false);
    }
  };

  if (!db) return null;

  return (
    <div className="space-y-5">
      <PageHeader
        title={isTh ? 'ตลาดสินค้าขายดี SellClip Market' : 'SellClip Affiliate Market Hub'}
        subtitle={
          isTh
            ? 'คลังสินค้ากลางรวมสินค้าขายดีจาก TikTok, Shopee, Lazada และ Facebook เลือกสินค้าที่อยากขายแล้วเพิ่มเข้าคลังได้ทันที'
            : 'Central affiliate discovery hub spanning TikTok, Shopee, Lazada, and Facebook — add winning products to your catalog in one click.'
        }
        actions={
          <Button
            variant="primary"
            disabled={pullingAll}
            onClick={() => void handlePullVisiblePlatform()}
          >
            <Download className="h-4 w-4" />
            {pullingAll
              ? '...'
              : platformFilter === 'all'
                ? isTh
                  ? 'ดึงสินค้าทุกแพลตฟอร์มเข้าคลัง'
                  : 'Pull All Into Catalog'
                : isTh
                  ? `ดึงสินค้า ${platformFilter.toUpperCase()} ทั้งหมดเข้าคลัง`
                  : `Pull All ${platformFilter.toUpperCase()}`}
          </Button>
        }
      />

      {/* Platform Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'all', label: isTh ? 'ทุกแพลตฟอร์ม' : 'All Platforms' },
              { id: 'tiktok', label: 'TikTok Shop' },
              { id: 'shopee', label: 'Shopee TH' },
              { id: 'lazada', label: 'Lazada TH' },
              { id: 'facebook', label: 'Facebook' },
            ] as const
          ).map((pl) => (
            <button
              key={pl.id}
              onClick={() => setPlatformFilter(pl.id)}
              className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                platformFilter === pl.id
                  ? 'border-teal-500 bg-teal-600 text-white shadow-xs'
                  : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)] hover:border-teal-500/40'
              }`}
            >
              {pl.label}
            </button>
          ))}
        </div>

        {/* Quick Link Import */}
        <form onSubmit={handleUrlImport} className="flex w-full max-w-md gap-2">
          <Input
            placeholder={isTh ? 'วางลิงก์ Shopee / TikTok / Lazada เพื่อดึงทันที...' : 'Paste Shopee / TikTok / Lazada URL...'}
            value={importUrl}
            onChange={(e) => setImportUrl(e.target.value)}
          />
          <Button type="submit" variant="secondary" disabled={importing} className="shrink-0">
            <Link2 className="h-4 w-4 text-teal-600" />
            {importing ? '...' : isTh ? 'ดึงลิงก์' : 'Fetch'}
          </Button>
        </form>
      </div>

      {/* Filter & Sort Row */}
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

          <Select className="w-48" value={category} onChange={(e) => setCategory(e.target.value)}>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat === 'ALL' ? (isTh ? 'ทุกหมวดหมู่' : 'All Categories') : cat}
              </option>
            ))}
          </Select>

          <Select
            className="w-44"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          >
            <option value="rank">{isTh ? 'เรียง: อันดับขายดี' : 'Sort: Top Ranked'}</option>
            <option value="commission">{isTh ? 'เรียง: คอมมิชชันสูงสุด' : 'Sort: Best Commission'}</option>
            <option value="sales">{isTh ? 'เรียง: ยอดขายสูงสุด' : 'Sort: Highest Sales'}</option>
            <option value="price_asc">{isTh ? 'เรียง: ราคาถูกสุด' : 'Sort: Lowest Price'}</option>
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

      <div className="text-xs font-semibold text-[var(--studio-muted)]">
        1–{filtered.length} {isTh ? `จาก ${market.length} รายการ` : `of ${market.length} items`}
      </div>

      {/* 4-Column Market Grid */}
      {viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {filtered.map((item) => {
            const inCatalog = Boolean(
              item.addedProductId ||
                db.products.some(
                  (p) => p.externalProductId === item.externalProductId || p.name === item.title,
                ),
            );
            return (
              <Card
                key={item.id}
                className="flex flex-col justify-between overflow-hidden transition hover:-translate-y-0.5 hover:border-teal-500/40"
              >
                <div>
                  <div
                    className="relative flex aspect-[4/3] flex-col justify-between p-3.5 text-white"
                    style={{
                      background: `linear-gradient(135deg, ${item.badgeColor}, #0f172a)`,
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="rounded-full bg-slate-950/65 px-2.5 py-0.5 text-[10px] font-bold uppercase backdrop-blur">
                        {item.source}
                      </span>
                      <button
                        onClick={async () => {
                          await rpc('market.toggleFavorite', { id: item.id });
                          await refresh();
                        }}
                        className="rounded-full bg-slate-950/60 p-1.5 text-white hover:bg-slate-950 cursor-pointer"
                      >
                        <Heart
                          className={`h-4 w-4 ${item.favorite ? 'fill-rose-500 text-rose-500' : ''}`}
                        />
                      </button>
                    </div>
                    <div className="flex flex-col items-center justify-center py-2 text-center">
                      <Package className="h-9 w-9 opacity-80" />
                      <span className="mt-1.5 text-[11px] font-semibold opacity-90">
                        ★ {item.rating} • {item.soldLabel}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-extrabold text-slate-950">
                        <Trophy className="h-3 w-3" /> #{item.rank}
                      </span>
                      <span className="truncate rounded-full bg-black/35 px-2 py-0.5 text-[10px] font-medium backdrop-blur">
                        {item.category}
                      </span>
                    </div>
                  </div>

                  <div className="p-3.5">
                    <div className="mb-2 flex items-center gap-1.5">
                      <Badge tone="emerald">คอม {item.commissionRate}%</Badge>
                      <Badge tone="amber">
                        <Flame className="h-3 w-3" />
                        {item.soldLabel}
                      </Badge>
                    </div>
                    <h3 className="line-clamp-2 min-h-[2.5rem] text-sm font-bold leading-snug">
                      {item.title}
                    </h3>
                    <div className="mt-1 font-mono text-[11px] text-[var(--studio-muted)]">
                      {item.source.toUpperCase()} • {item.externalProductId}
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-xs text-[var(--studio-muted)]">
                      {item.description}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-[var(--studio-border)] px-3.5 py-2.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-base font-extrabold">฿{item.price.toLocaleString()}</span>
                    <button
                      onClick={() => setPreviewItem(item)}
                      className="rounded-lg p-1 text-[var(--studio-muted)] hover:bg-[var(--studio-surface-2)] hover:text-[var(--studio-ink)] cursor-pointer"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {inCatalog ? (
                    <Button size="sm" variant="secondary" disabled>
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                      {isTh ? 'อยู่ในคลังแล้ว' : 'In Catalog'}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => void handleAddMarket(item.id)}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {isTh ? 'เพิ่มเข้าคลัง' : 'Add'}
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card className="divide-y divide-[var(--studio-border)] overflow-hidden">
          {filtered.map((item) => {
            const inCatalog = Boolean(
              item.addedProductId ||
                db.products.some((p) => p.externalProductId === item.externalProductId),
            );
            return (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <Badge tone="amber">#{item.rank}</Badge>
                  <Badge tone="teal">{item.source.toUpperCase()}</Badge>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold">{item.title}</div>
                    <div className="text-xs text-[var(--studio-muted)]">
                      ID {item.externalProductId} • {item.category} • {item.soldLabel}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <Badge tone="emerald">คอม {item.commissionRate}%</Badge>
                  <span className="text-sm font-extrabold">฿{item.price.toLocaleString()}</span>
                  {inCatalog ? (
                    <Badge tone="emerald">✓ {isTh ? 'อยู่ในคลังแล้ว' : 'Added'}</Badge>
                  ) : (
                    <Button size="sm" variant="primary" onClick={() => void handleAddMarket(item.id)}>
                      <Plus className="h-3.5 w-3.5" /> {isTh ? 'เพิ่มเข้าคลัง' : 'Add'}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </Card>
      )}

      {/* Detail Modal */}
      {previewItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <Card className="w-full max-w-lg p-6">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone="amber">#{previewItem.rank}</Badge>
                  <Badge tone="teal">{previewItem.source.toUpperCase()}</Badge>
                  <Badge tone="emerald">คอม {previewItem.commissionRate}%</Badge>
                </div>
                <h2 className="mt-2 text-base font-bold">{previewItem.title}</h2>
                <p className="font-mono text-xs text-[var(--studio-muted)]">
                  ID {previewItem.externalProductId} • {previewItem.soldLabel}
                </p>
              </div>
              <button onClick={() => setPreviewItem(null)} className="rounded-lg p-1 hover:bg-[var(--studio-surface-2)] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-[var(--studio-muted)]">
              {previewItem.description}
            </p>
            <ul className="mt-3 space-y-1 rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
              {previewItem.highlights.map((h) => (
                <li key={h}>✓ {h}</li>
              ))}
            </ul>
            <div className="mt-5 flex items-center justify-between">
              <span className="text-xl font-extrabold text-teal-600 dark:text-teal-400">
                ฿{previewItem.price.toLocaleString()}
              </span>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setPreviewItem(null)}>
                  {isTh ? 'ปิด' : 'Close'}
                </Button>
                <Button
                  variant="primary"
                  onClick={async () => {
                    await handleAddMarket(previewItem.id);
                    setPreviewItem(null);
                  }}
                >
                  <Plus className="h-4 w-4" />
                  {isTh ? 'เพิ่มเข้าคลังสินค้า' : 'Add to Catalog'}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};
