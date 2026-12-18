import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Clapperboard,
  Copy,
  Eye,
  Film,
  History,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import type { GenerationJob } from '@shared/types';
import { rpc } from '@renderer/lib/api';
import { useStudio } from '@renderer/lib/store';
import { Badge, Button, Card, EmptyState, PageHeader, Select } from '@renderer/components/ui';

export const HistoryPage: React.FC = () => {
  const { db, lang, refresh, notify } = useStudio();
  const navigate = useNavigate();
  const isTh = lang === 'th';

  const [tab, setTab] = useState<'generations' | 'activity'>('generations');
  const [providerFilter, setProviderFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name'>('newest');
  const [inspectJob, setInspectJob] = useState<GenerationJob | null>(null);

  const jobs = useMemo(() => {
    if (!db) return [];
    const list = db.generations.filter(
      (g) => providerFilter === 'all' || g.engine === providerFilter,
    );
    return [...list].sort((a, b) => {
      if (sortBy === 'oldest') return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      if (sortBy === 'name') return a.hookText.localeCompare(b.hookText, 'th');
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [db, providerFilter, sortBy]);

  const handleRetryJob = async (job: GenerationJob) => {
    try {
      await rpc('generations.create', {
        productId: job.productId,
        presenterId: job.presenterId,
        styleId: job.styleId,
        watermarkId: job.watermarkId,
        accountId: job.accountId,
        imageEngine: job.imageEngine,
        imageAccountId: job.imageAccountId,
        videoAccountId: job.videoAccountId,
        engine: job.engine,
        aspectRatio: job.aspectRatio,
        durationSec: job.durationSec,
        sceneCount: job.sceneCount,
        sceneDurationSec: job.sceneDurationSec,
        timeoutMinutes: job.timeoutMinutes,
        noLaugh: job.noLaugh,
        autoEdit: job.autoEdit,
        count: 1,
        hookText: job.hookText,
        imagePrompt: job.imagePrompt,
        prompt: job.prompt,
        script: job.script,
      });
      await refresh();
      notify(isTh ? 'สั่งสร้างใหม่เรียบร้อย!' : 'Retried generation job!');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  if (!db) return null;

  return (
    <div className="space-y-5">
      <PageHeader
        title={isTh ? 'ประวัติการสร้าง' : 'Generation History'}
        subtitle={
          isTh
            ? 'งานสร้างวิดีโอทั้งหมด พร้อมสถานะ Prompt สร้างภาพ Prompt สร้างวิดีโอ และแคปชั่นที่ใช้'
            : 'All video generation jobs with status, image/video prompts, scripts, and retry controls.'
        }
        actions={
          <Button variant="primary" onClick={() => navigate('/create')}>
            <Clapperboard className="h-4 w-4" />
            {isTh ? '🎬 สร้างวิดีโอใหม่' : 'New Generation'}
          </Button>
        }
      />

      {/* Tabs + Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <button
            onClick={() => setTab('generations')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer ${
              tab === 'generations'
                ? 'bg-teal-600 text-white'
                : 'border border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)]'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            {isTh ? `งานสร้างวิดีโอ (${db.generations.length})` : `Generations (${db.generations.length})`}
          </button>
          <button
            onClick={() => setTab('activity')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer ${
              tab === 'activity'
                ? 'bg-teal-600 text-white'
                : 'border border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)]'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            {isTh ? `บันทึกระบบ (${db.history.length})` : `Activity Log (${db.history.length})`}
          </button>
        </div>

        {tab === 'generations' && (
          <div className="flex items-center gap-2">
            <Select
              className="w-40 py-1.5 text-xs"
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value)}
            >
              <option value="all">{isTh ? 'ทุก Provider' : 'All Providers'}</option>
              <option value="local_motion">Local Motion</option>
              <option value="google_flow">Google Flow</option>
              <option value="meta_ai">Meta AI</option>
            </Select>
            <Select
              className="w-36 py-1.5 text-xs"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            >
              <option value="newest">{isTh ? 'สร้างล่าสุด' : 'Newest'}</option>
              <option value="oldest">{isTh ? 'สร้างเก่าสุด' : 'Oldest'}</option>
              <option value="name">{isTh ? 'ชื่อสินค้า ก-ฮ' : 'Name'}</option>
            </Select>
          </div>
        )}
      </div>

      {tab === 'generations' ? (
        jobs.length === 0 ? (
          <EmptyState
            icon={<History className="h-6 w-6" />}
            title={isTh ? 'ยังไม่มีประวัติการสร้าง' : 'No Generation History Yet'}
            description={
              isTh
                ? 'เริ่มสร้างวิดีโอแรกเพื่อติดตาม Prompt, สคริปต์ และผลลัพธ์ทั้งหมดที่นี่'
                : 'Generate your first clip to inspect prompts and outputs here.'
            }
            action={
              <Button variant="primary" onClick={() => navigate('/create')}>
                <Clapperboard className="h-4 w-4" />
                {isTh ? '🎬 สร้างวิดีโอแรก' : 'Create First Video'}
              </Button>
            }
          />
        ) : (
          <div className="space-y-3">
            {jobs.map((job) => (
              <Card key={job.id} className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        tone={
                          job.status === 'completed'
                            ? 'emerald'
                            : job.status === 'failed'
                              ? 'rose'
                              : 'amber'
                        }
                      >
                        {job.status}
                      </Badge>
                      <Badge tone="teal">{job.engine}</Badge>
                      <Badge tone="slate">
                        {job.aspectRatio} • {job.durationSec}s
                      </Badge>
                      <span className="text-[11px] text-[var(--studio-muted)]">
                        {new Date(job.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <h3 className="mt-1.5 text-sm font-bold">{job.hookText}</h3>
                    <p className="mt-0.5 text-xs text-[var(--studio-muted)]">{job.stageMessage}</p>
                    {job.errorMessage && (
                      <p className="mt-1 text-xs text-rose-500">{job.errorMessage}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button size="sm" variant="secondary" onClick={() => setInspectJob(job)}>
                      <Eye className="h-3.5 w-3.5" />
                      {isTh ? 'ดู Prompt & แคปชั่น' : 'Prompts'}
                    </Button>
                    {job.outputVideoIds.length > 0 && (
                      <Button size="sm" variant="secondary" onClick={() => navigate('/library')}>
                        <Film className="h-3.5 w-3.5" />
                        {isTh ? 'คลังวิดีโอ' : 'Library'}
                      </Button>
                    )}
                    <Button size="sm" variant="secondary" onClick={() => void handleRetryJob(job)}>
                      <RotateCw className="h-3.5 w-3.5" />
                      {isTh ? 'ลองใหม่' : 'Retry'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await rpc('generations.delete', { id: job.id });
                        await refresh();
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )
      ) : (
        <Card className="divide-y divide-[var(--studio-border)] overflow-hidden">
          {db.history.map((entry) => (
            <div key={entry.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Badge tone={entry.status === 'error' ? 'rose' : 'teal'}>{entry.kind}</Badge>
                  <span className="text-sm font-semibold">{entry.title}</span>
                </div>
                <p className="mt-0.5 text-xs text-[var(--studio-muted)]">{entry.detail}</p>
              </div>
              <span className="text-xs text-[var(--studio-muted)]">
                {new Date(entry.createdAt).toLocaleString()}
              </span>
            </div>
          ))}
        </Card>
      )}

      {/* Prompt & Script Detail Modal */}
      {inspectJob && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
          <Card className="max-h-[85vh] w-full max-w-2xl space-y-4 overflow-y-auto p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold">
                {isTh ? 'Prompt และแคปชั่นที่ใช้' : 'Prompts & Script Used'} — {inspectJob.hookText}
              </h2>
              <button onClick={() => setInspectJob(null)} className="rounded-lg p-1 hover:bg-[var(--studio-surface-2)] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            {inspectJob.imagePrompt && (
              <div>
                <div className="mb-1 text-xs font-bold uppercase text-[var(--studio-muted)]">
                  Prompt สร้างภาพ
                </div>
                <pre className="whitespace-pre-wrap rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
                  {inspectJob.imagePrompt}
                </pre>
              </div>
            )}
            <div>
              <div className="mb-1 flex items-center justify-between text-xs font-bold uppercase text-[var(--studio-muted)]">
                <span>Prompt สร้างวิดีโอ</span>
                <button
                  onClick={() => {
                    void navigator.clipboard.writeText(inspectJob.prompt);
                    notify('Copied video prompt');
                  }}
                  className="text-teal-500 hover:underline cursor-pointer"
                >
                  <Copy className="inline h-3 w-3" /> Copy
                </button>
              </div>
              <pre className="whitespace-pre-wrap rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
                {inspectJob.prompt || '(No prompt recorded)'}
              </pre>
            </div>
            <div>
              <div className="mb-1 text-xs font-bold uppercase text-[var(--studio-muted)]">
                สคริปต์ / แคปชั่น
              </div>
              <pre className="whitespace-pre-wrap rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
                {inspectJob.script || '(No script recorded)'}
              </pre>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};
