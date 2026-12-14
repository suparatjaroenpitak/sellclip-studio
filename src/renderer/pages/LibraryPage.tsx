import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Clapperboard,
  Download,
  Film,
  Megaphone,
  Music2,
  RotateCcw,
  Scissors,
  ShoppingBag,
  Stamp,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ProductSourcePlatform, VideoStatus } from '@shared/types';
import { isElectronEnv, resolveMediaUrl, rpc } from '@renderer/lib/api';
import { renderWatermarkToPngDataUrl } from '@renderer/lib/canvas-render';
import { useStudio } from '@renderer/lib/store';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Select,
} from '@renderer/components/ui';

const STATUS_LABELS: Record<VideoStatus, { th: string; en: string; tone: 'amber' | 'emerald' | 'teal' | 'sky' | 'rose' }> = {
  draft: { th: '🆕 ใหม่', en: 'New', tone: 'amber' },
  ready: { th: '✅ พร้อมโพสต์', en: 'Ready', tone: 'emerald' },
  edited: { th: '✂️ ตัดต่อแล้ว', en: 'Edited', tone: 'teal' },
  posted: { th: '📤 โพสต์แล้ว', en: 'Posted', tone: 'sky' },
  rejected: { th: '🚫 ไม่ใช้', en: 'Rejected', tone: 'rose' },
};

export const LibraryPage: React.FC = () => {
  const { db, lang, refresh, notify } = useStudio();
  const navigate = useNavigate();
  const isTh = lang === 'th';

  const [filterStatus, setFilterStatus] = useState<'all' | VideoStatus>('all');
  const [platformFilter, setPlatformFilter] = useState<'all' | ProductSourcePlatform>('all');
  const [editFilter, setEditFilter] = useState<'all' | 'edited' | 'plain'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name' | 'short' | 'long'>('newest');
  const [selectedWm, setSelectedWm] = useState<string>('');
  const [burningId, setBurningId] = useState<string | null>(null);

  const list = useMemo(() => {
    if (!db) return [];
    const filtered = db.videos.filter((v) => {
      if (filterStatus !== 'all' && v.status !== filterStatus) return false;
      const isEdited = Boolean(v.editSpec || v.watermarkAppliedId || v.status === 'edited');
      if (editFilter === 'edited' && !isEdited) return false;
      if (editFilter === 'plain' && isEdited) return false;
      if (platformFilter !== 'all') {
        const prod = db.products.find((p) => p.id === v.productId);
        if (!prod || prod.sourcePlatform !== platformFilter) return false;
      }
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (sortBy === 'oldest') return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      if (sortBy === 'name') return a.title.localeCompare(b.title, 'th');
      if (sortBy === 'short') return a.durationSec - b.durationSec;
      if (sortBy === 'long') return b.durationSec - a.durationSec;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [db, filterStatus, platformFilter, editFilter, sortBy]);

  const handleImportVideos = async () => {
    try {
      const added = await rpc<unknown[]>('videos.importFromPicker');
      await refresh();
      if (added.length) {
        notify(isTh ? `นำเข้า ${added.length} คลิปเรียบร้อย` : `Imported ${added.length} clip(s)`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleBurnWatermark = async (videoId: string) => {
    if (!db) return;
    const wmId = selectedWm || db.watermarks[0]?.id;
    const preset = db.watermarks.find((w) => w.id === wmId);
    if (!preset) {
      notify(isTh ? 'กรุณาสร้างลายน้ำก่อน' : 'Create a watermark preset first', 'error');
      return;
    }
    setBurningId(videoId);
    try {
      const pngDataUrl = await renderWatermarkToPngDataUrl(preset);
      await rpc('videos.applyWatermark', {
        videoId,
        watermarkId: preset.id,
        watermarkPngDataUrl: pngDataUrl,
      });
      await refresh();
      notify(isTh ? `ฝังลายน้ำ "${preset.name}" ลงวิดีโอแล้ว!` : `Burned watermark "${preset.name}"!`);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBurningId(null);
    }
  };

  if (!db) return null;

  return (
    <div className="space-y-5">
      <PageHeader
        title={isTh ? 'คลังวิดีโอ' : 'Video Library'}
        subtitle={
          isTh
            ? 'วิดีโอที่สร้างเสร็จแล้วหรือนำเข้าจากเครื่อง พร้อมดู ดาวน์โหลด ฝังลายน้ำ ตัดต่อด้วย AI และนำไปโพสต์'
            : 'All generated and imported clips — preview, download, watermark, AI-edit, and publish across platforms.'
        }
        actions={
          <>
            <Button variant="secondary" onClick={() => void handleImportVideos()}>
              <Upload className="h-4 w-4" />
              {isTh ? '📁 นำเข้าเอง (MP4/WebM)' : 'Import Video'}
            </Button>
            <Button variant="primary" onClick={() => navigate('/create')}>
              <Clapperboard className="h-4 w-4" />
              {isTh ? '🎬 สร้างวิดีโอ' : 'Create Video'}
            </Button>
          </>
        }
      />

      {/* Status Tabs + Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {(['all', 'draft', 'ready', 'edited', 'posted', 'rejected'] as const).map((st) => (
            <button
              key={st}
              onClick={() => setFilterStatus(st)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                filterStatus === st
                  ? 'bg-teal-600 text-white'
                  : 'border border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)]'
              }`}
            >
              {st === 'all' ? (isTh ? 'ทั้งหมด' : 'All') : isTh ? STATUS_LABELS[st].th : STATUS_LABELS[st].en}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            className="w-36 py-1.5 text-xs"
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value as typeof platformFilter)}
          >
            <option value="all">{isTh ? 'สินค้าทุกคลัง' : 'All Warehouses'}</option>
            <option value="tiktok">TikTok</option>
            <option value="shopee">Shopee</option>
            <option value="lazada">Lazada</option>
            <option value="facebook">Facebook</option>
            <option value="manual">{isTh ? 'เพิ่มเอง' : 'Manual'}</option>
          </Select>

          <Select
            className="w-40 py-1.5 text-xs"
            value={editFilter}
            onChange={(e) => setEditFilter(e.target.value as typeof editFilter)}
          >
            <option value="all">{isTh ? 'ตัดต่อและยังไม่ตัดต่อ' : 'All Edit States'}</option>
            <option value="edited">{isTh ? '✂️ ตัดต่อแล้ว' : 'Edited Only'}</option>
            <option value="plain">{isTh ? 'ยังไม่ตัดต่อ' : 'Raw Only'}</option>
          </Select>

          <Select
            className="w-36 py-1.5 text-xs"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          >
            <option value="newest">{isTh ? 'สร้างล่าสุด' : 'Newest'}</option>
            <option value="oldest">{isTh ? 'สร้างเก่าสุด' : 'Oldest'}</option>
            <option value="name">{isTh ? 'ชื่อ ก-ฮ' : 'Name'}</option>
            <option value="short">{isTh ? 'สั้นไปยาว' : 'Shortest'}</option>
            <option value="long">{isTh ? 'ยาวไปสั้น' : 'Longest'}</option>
          </Select>

          <Select
            className="w-44 py-1.5 text-xs"
            value={selectedWm || db.watermarks[0]?.id || ''}
            onChange={(e) => setSelectedWm(e.target.value)}
            title="Quick Watermark"
          >
            {db.watermarks.map((w) => (
              <option key={w.id} value={w.id}>
                💧 {w.name}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {list.length === 0 ? (
        <EmptyState
          icon={<Film className="h-6 w-6" />}
          title={isTh ? 'คลังวิดีโอยังว่างอยู่' : 'Video Library is Empty'}
          description={
            isTh
              ? 'กดสร้างวิดีโอแรกของคุณ หรือนำเข้าไฟล์วิดีโอจากเครื่องเพื่อตัดต่อ ใส่ลายน้ำ และโพสต์'
              : 'Create your first clip or import a local video file.'
          }
          action={
            <Button variant="primary" onClick={() => navigate('/create')}>
              <Clapperboard className="h-4 w-4" />
              {isTh ? '🎬 สร้างวิดีโอแรก' : 'Create First Video'}
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
          {list.map((v) => {
            const stMeta = STATUS_LABELS[v.status] || STATUS_LABELS.ready;
            const linkedProd = db.products.find((p) => p.id === v.productId);
            const linkedAcct = db.accounts.find((a) => a.id === v.accountId);
            const providerLabel =
              v.provider === 'meta_ai'
                ? '∞ Meta.ai'
                : v.provider === 'google_flow'
                  ? 'G Google Flow'
                  : 'FFmpeg';
            return (
              <Card key={v.id} className="flex flex-col justify-between overflow-hidden">
                <div>
                  <div className="relative aspect-[9/14] max-h-80 w-full bg-black">
                    <video
                      src={resolveMediaUrl(v.filePath)}
                      poster={v.posterPath ? resolveMediaUrl(v.posterPath) : undefined}
                      controls
                      className="h-full w-full object-contain"
                    />
                    <span className="pointer-events-none absolute top-2.5 right-2.5 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-bold text-white backdrop-blur">
                      {Math.round(v.durationSec || 8)} {isTh ? 'วิ' : 's'}
                    </span>
                  </div>
                  <div className="space-y-2 p-4">
                    <h3 className="line-clamp-2 min-h-[2.4rem] text-sm font-bold leading-snug">
                      {v.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {linkedProd && (
                        <Badge tone="teal">
                          สินค้า {linkedProd.sourcePlatform.toUpperCase()}
                        </Badge>
                      )}
                      {linkedAcct && <Badge tone="slate">👤 {linkedAcct.label}</Badge>}
                      <Badge tone={v.provider === 'meta_ai' ? 'sky' : v.provider === 'google_flow' ? 'amber' : 'slate'}>
                        {providerLabel}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <Select
                        className="w-36 py-1 text-xs font-semibold"
                        value={v.status}
                        onChange={async (e) => {
                          await rpc('videos.setStatus', { id: v.id, status: e.target.value });
                          await refresh();
                        }}
                      >
                        {(Object.keys(STATUS_LABELS) as VideoStatus[]).map((k) => (
                          <option key={k} value={k}>
                            {isTh ? STATUS_LABELS[k].th : STATUS_LABELS[k].en}
                          </option>
                        ))}
                      </Select>
                      <Badge tone={stMeta.tone}>{isTh ? stMeta.th : stMeta.en}</Badge>
                    </div>
                  </div>
                </div>

                {/* Quick Platform Post + Edit + Watermark Footer */}
                <div className="space-y-2 border-t border-[var(--studio-border)] p-3.5">
                  <div className="grid grid-cols-3 gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => navigate(`/post/tiktok?videoId=${v.id}`)}
                    >
                      <Music2 className="h-3 w-3" /> TikTok
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => navigate(`/post/facebook?videoId=${v.id}`)}
                    >
                      <Megaphone className="h-3 w-3 text-blue-500" /> FB
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => navigate(`/post/shopee?videoId=${v.id}`)}
                    >
                      <ShoppingBag className="h-3 w-3 text-orange-500" /> Shopee
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => navigate(`/editing?videoId=${v.id}`)}
                      >
                        <Scissors className="h-3.5 w-3.5" />
                        {isTh ? 'AI ตัดต่อ' : 'AI Edit'}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={burningId === v.id}
                        onClick={() => void handleBurnWatermark(v.id)}
                      >
                        <Stamp className="h-3.5 w-3.5 text-teal-500" />
                        {burningId === v.id ? '...' : isTh ? 'ลายน้ำ' : 'WM'}
                      </Button>
                    </div>

                    <div className="flex gap-1">
                      {v.originalFilePath && v.filePath !== v.originalFilePath && (
                        <Button
                          size="sm"
                          variant="ghost"
                          title={isTh ? 'กลับต้นฉบับ' : 'Revert'}
                          onClick={async () => {
                            await rpc('videos.revertEdit', { videoId: v.id });
                            await refresh();
                            notify(isTh ? 'กลับไปใช้คลิปต้นฉบับแล้ว' : 'Reverted to original');
                          }}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        title={isElectronEnv() ? 'เปิดโฟลเดอร์' : 'ดาวน์โหลดคลิป'}
                        onClick={() => void rpc('system.revealPath', { path: v.filePath })}
                      >
                        <Download className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        title={isTh ? 'ลบวิดีโอ' : 'Delete'}
                        onClick={async () => {
                          await rpc('videos.delete', { id: v.id });
                          await refresh();
                          notify(isTh ? 'ลบวิดีโอแล้ว' : 'Deleted', 'info');
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                      </Button>
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};
