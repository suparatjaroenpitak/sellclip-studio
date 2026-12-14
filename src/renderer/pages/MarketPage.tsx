import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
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

  // Quick URL Direct Pull bar (no CSV!)
  const [importUrl, setImportUrl] = useState('');
  const [importing, setImporting] = useState(false);
  const [pullingAll, setPullingAll] = useState(false);

  const market = db?.market ?? [];

  const categories = useMemo(() => {
    const set = new Set<string>(['ALL']);
    market.forEach((m) => {
      if (m?.category) set.add(m.category);
    });
    return Array.from(set);
  }, [market]);

  // 100% null-safe search & sort (prevents crash on migrated/partial items)
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = market.filter((m) => {
      if (!m) return false;
      if (platformFilter !== 'all' && m.source !== platformFilter) return false;
      if (category !== 'ALL' && m.category !== category) return false;
      if (favoritesOnly && !m.favorite) return false;
      if (q) {
        const haystack = [
          m.title || '',
          m.description || '',
          m.category || '',
          m.externalProductId || '',
          m.id || '',
          ...(m.highlights || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'commission') return (b.commissionRate || 0) - (a.commissionRate || 0);
      if (sortBy === 'sales') return (b.monthlySales || 0) - (a.monthlySales || 0);
      if (sortBy === 'price_asc') return (a.price || 0) - (b.price || 0);
      return (a.rank ?? 999) - (b.rank ?? 999);
    });
  }, [market, platformFilter, category, favoritesOnly, query, sortBy]);

  const handleAddMarket = async (id: string) => {
    await rpc('market.addToProducts', { id });
    await refresh();
    notify(isTh ? 'เพิ่มสินค้าพร้อมรูปและลิงก์ Affiliate เข้าคลังเรียบร้อย!' : 'Added to My Products!');
  };

  const handlePullVisiblePlatform = async () => {
    setPullingAll(true);
    try {
      const res = await rpc<{ addedCount: number; updatedCount: number }>('products.pullFromPlatform', {
        platform: platformFilter === 'manual' ? 'all' : platformFilter,
        keyword: query.trim(),
        mode: 'market_sync',
      });
      await refresh();
      notify(
        isTh
          ? `ดึงเข้าคลังอัตโนมัติแล้ว! เพิ่มใหม่ ${res.addedCount} อัปเดต ${res.updatedCount} รายการ`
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
            ? 'คลังสินค้ากลางรวมสินค้าขายดีจาก TikTok, Shopee, Lazada และ Facebook พร้อมรูปสินค้าและลิงก์ Affiliate กดเพิ่มเข้าคลังได้ทันที'
            : 'Central affiliate discovery hub with product photos & affiliate links across TikTok, Shopee, Lazada, and Facebook.'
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
                  ? 'ดึงสินค้าทั้งหมดเข้าคลังทันที'
                  : 'Pull All Into Catalog'
                : isTh
                  ? `ดึงสินค้า ${platformFilter.toUpperCase()} เข้าคลังทันที`
                  : `Pull All ${platformFilter.toUpperCase()}`}
          </Button>
        }
      />

      {/* Platform Filter Tabs + Instant URL Pull */}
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

        <form onSubmit={handleUrlImport} className="flex w-full max-w-md gap-2">
          <Input
            placeholder={isTh ? 'วางลิงก์ Shopee / TikTok / Lazada เพื่อดึงเข้าคลังทันที...' : 'Paste Shopee / TikTok / Lazada URL...'}
            value={importUrl}
            onChange={(e) => setImportUrl(e.target.value)}
          />
          <Button type="submit" variant="secondary" disabled={importing} className="shrink-0">
            <Link2 className="h-4 w-4 text-teal-500" />
            {importing ? '...' : isTh ? 'ดึงลิงก์' : 'Fetch'}
          </Button>
        </form>
      </div>

      {/* Filter & Sort Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[var(--studio-muted)]" />
            <Input
              className="pl-9"
              placeholder={isTh ? 'ค้นหาชื่อสินค้า หรือ Product ID...' : 'Search name or Product ID...'}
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
        {filtered.length > 0 ? `1–${filtered.length}` : '0'} {isTh ? `จาก ${market.length} รายการ` : `of ${market.length} items`}
      </div>

      {/* Empty Search Result */}
      {filtered.length === 0 ? (
        <Card className="p-10 text-center">
          <Package className="mx-auto h-9 w-9 text-[var(--studio-muted)] opacity-50" />
          <p className="mt-2 text-sm font-bold">
            {isTh ? `ไม่พบสินค้าที่ตรงกับ "${query}"` : `No products match "${query}"`}
          </p>
          <p className="mt-1 text-xs text-[var(--studio-muted)]">
            {isTh
              ? 'ลองเปลี่ยนคำค้นหา หรือวางลิงก์สินค้าจาก Shopee / TikTok / Lazada ที่ช่องด้านบนเพื่อดึงเข้าคลังทันที'
              : 'Try another keyword or paste a product URL above to import it directly.'}
          </p>
          <Button
            size="sm"
            variant="secondary"
            className="mt-4"
            onClick={() => {
              setQuery('');
              setCategory('ALL');
              setPlatformFilter('all');
              setFavoritesOnly(false);
            }}
          >
            {isTh ? 'ล้างตัวกรองทั้งหมด' : 'Reset Filters'}
          </Button>
        </Card>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {filtered.map((item) => {
            const inCatalog = Boolean(
              item.addedProductId ||
                db.products.some(
                  (p) =>
                    (item.externalProductId && p.externalProductId === item.externalProductId) ||
                    p.name === item.title,
                ),
            );
            return (
              <Card
                key={item.id}
                className="group flex flex-col justify-between overflow-hidden transition hover:-translate-y-0.5 hover:border-teal-500/40"
              >
                <div>
                  {/* Real Product Photograph */}
                  <div
                    className="relative aspect-[4/3] w-full overflow-hidden"
                    style={{
                      background: `linear-gradient(135deg, ${item.badgeColor || '#0d9488'}, #0f172a)`,
                    }}
                  >
                    {item.imageUrl ? (
                      <img
                        src={item.imageUrl}
                        alt={item.title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center text-white/75">
                        <Package className="h-10 w-10" />
                      </div>
                    )}

                    {/* Top badges */}
                    <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-extrabold text-slate-950 shadow">
                        <Trophy className="h-3 w-3" /> #{item.rank ?? '-'}
                      </span>
                      <span className="rounded-full bg-slate-950/75 px-2.5 py-0.5 text-[10px] font-bold uppercase text-white backdrop-blur">
                        {item.source}
                      </span>
                    </div>

                    <button
                      onClick={async () => {
                        await rpc('market.toggleFavorite', { id: item.id });
                        await refresh();
                      }}
                      className="absolute top-2.5 right-2.5 rounded-full bg-slate-950/65 p-1.5 text-white backdrop-blur hover:bg-slate-950 cursor-pointer"
                    >
                      <Heart
                        className={`h-4 w-4 ${item.favorite ? 'fill-rose-500 text-rose-500' : ''}`}
                      />
                    </button>

                    <div className="absolute bottom-2 left-2.5">
                      <span className="rounded-full bg-slate-950/75 px-2.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur">
                        {item.category}
                      </span>
                    </div>
                  </div>

                  {/* Body */}
                  <div className="p-3.5">
                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                      <Badge tone="emerald">คอม {item.commissionRate}%</Badge>
                      <Badge tone="amber">
                        <Flame className="h-3 w-3" />
                        {item.soldLabel || `${item.monthlySales || 0} sold`}
                      </Badge>
                    </div>
                    <h3 className="line-clamp-2 min-h-[2.5rem] text-sm font-bold leading-snug">
                      {item.title}
                    </h3>
                    <div className="mt-1 truncate font-mono text-[11px] text-[var(--studio-muted)]">
                      ID {item.externalProductId || item.id}
                    </div>

                    {/* Affiliate Link Row */}
                    {item.productUrl && (
                      <div className="mt-2 flex items-center justify-between gap-1.5 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-2.5 py-1.5 text-[11px]">
                        <a
                          href={item.productUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="flex min-w-0 items-center gap-1 truncate font-medium text-teal-600 hover:underline dark:text-teal-400"
                          title={item.productUrl}
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                          <span className="truncate">ลิงก์ Affiliate</span>
                        </a>
                        <button
                          onClick={() => {
                            void navigator.clipboard.writeText(item.productUrl);
                            notify(isTh ? 'คัดลอกลิงก์ Affiliate แล้ว!' : 'Copied Affiliate link!');
                          }}
                          className="shrink-0 rounded p-0.5 text-[var(--studio-muted)] hover:text-[var(--studio-ink)] cursor-pointer"
                          title="คัดลอกลิงก์ Affiliate"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Footer */}
                <div className="flex items-center justify-between gap-2 border-t border-[var(--studio-border)] px-3.5 py-2.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-base font-extrabold">฿{(item.price || 0).toLocaleString()}</span>
                    <button
                      onClick={() => setPreviewItem(item)}
                      className="rounded-lg p-1 text-[var(--studio-muted)] hover:bg-[var(--studio-surface-2)] hover:text-[var(--studio-ink)] cursor-pointer"
                      title="ดูรายละเอียด"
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
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {item.imageUrl && (
                    <img
                      src={item.imageUrl}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      className="h-12 w-12 shrink-0 rounded-lg object-cover border border-[var(--studio-border)]"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Badge tone="amber">#{item.rank ?? '-'}</Badge>
                      <Badge tone="teal">{item.source.toUpperCase()}</Badge>
                      <span className="truncate text-sm font-bold">{item.title}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--studio-muted)]">
                      <span>ID {item.externalProductId}</span>
                      <span>• {item.category}</span>
                      {item.productUrl && (
                        <a
                          href={item.productUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-teal-500 hover:underline"
                        >
                          🔗 ลิงก์ Affiliate
                        </a>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <Badge tone="emerald">คอม {item.commissionRate}%</Badge>
                  <span className="text-sm font-extrabold">฿{(item.price || 0).toLocaleString()}</span>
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
          <Card className="max-h-[90vh] w-full max-w-lg overflow-y-auto p-6">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                <Badge tone="amber">#{previewItem.rank ?? '-'}</Badge>
                <Badge tone="teal">{previewItem.source.toUpperCase()}</Badge>
                <Badge tone="emerald">คอม {previewItem.commissionRate}%</Badge>
              </div>
              <button onClick={() => setPreviewItem(null)} className="rounded-lg p-1 hover:bg-[var(--studio-surface-2)] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            {previewItem.imageUrl && (
              <img
                src={previewItem.imageUrl}
                alt={previewItem.title}
                referrerPolicy="no-referrer"
                className="mt-3 h-52 w-full rounded-xl object-cover border border-[var(--studio-border)]"
              />
            )}
            <h2 className="mt-3 text-base font-bold">{previewItem.title}</h2>
            <p className="font-mono text-xs text-[var(--studio-muted)]">
              ID {previewItem.externalProductId} • {previewItem.soldLabel}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-[var(--studio-muted)]">
              {previewItem.description}
            </p>
            {previewItem.productUrl && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
                <a
                  href={previewItem.productUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate font-mono text-teal-500 hover:underline"
                >
                  {previewItem.productUrl}
                </a>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    void navigator.clipboard.writeText(previewItem.productUrl);
                    notify('คัดลอกลิงก์ Affiliate แล้ว!');
                  }}
                >
                  <Copy className="h-3.5 w-3.5" /> คัดลอก
                </Button>
              </div>
            )}
            <ul className="mt-3 space-y-1 rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
              {(previewItem.highlights || []).map((h) => (
                <li key={h}>✓ {h}</li>
              ))}
            </ul>
            <div className="mt-5 flex items-center justify-between">
              <span className="text-xl font-extrabold text-teal-500">
                ฿{(previewItem.price || 0).toLocaleString()}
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
