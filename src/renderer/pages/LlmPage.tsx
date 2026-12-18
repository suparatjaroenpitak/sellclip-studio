import React, { useEffect, useState } from 'react';
import { Bot, CheckCircle2, Copy, KeyRound, PlugZap, Save, Sparkles, Terminal, XCircle } from 'lucide-react';
import type { LlmConfig, LlmProviderId } from '@shared/types';
import { rpc } from '@renderer/lib/api';
import { useStudio } from '@renderer/lib/store';
import { Badge, Button, Card, FieldLabel, Input, PageHeader, Select } from '@renderer/components/ui';

const PROVIDER_CARDS: Array<{
  id: LlmProviderId;
  name: string;
  descTh: string;
  models: string[];
}> = [
  { id: 'openrouter', name: 'OpenRouter', descTh: 'รวมหลายโมเดลในคีย์เดียว สลับใช้ได้อิสระ', models: ['google/gemini-2.5-flash', 'openai/gpt-4o-mini', 'anthropic/claude-3.5-haiku'] },
  { id: 'anthropic', name: 'Anthropic', descTh: 'Claude Haiku / Sonnet เขียนฮุคและสคริปต์คม', models: ['claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest', 'claude-sonnet-4-0'] },
  { id: 'openai', name: 'OpenAI', descTh: 'GPT-4o / 4.1 เขียนสคริปต์และแคปชันรวดเร็ว', models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'] },
  { id: 'gemini', name: 'Google Gemini', descTh: 'Gemini 2.5 Flash ภาษาไทยธรรมชาติ คุ้มค่า', models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'] },
  { id: 'custom', name: 'Local AI / Custom', descTh: 'Ollama, LM Studio, vLLM (เช่น http://127.0.0.1:11434/v1)', models: ['llama3.2', 'qwen2.5', 'gemma3'] },
];

const CLI_GUIDES = [
  {
    id: 'claude',
    name: 'Claude Code CLI',
    installWin: 'irm https://claude.ai/install.ps1 | iex',
    installMac: 'curl -fsSL https://claude.ai/install.sh | bash',
    loginCmd: 'claude login',
  },
  {
    id: 'codex',
    name: 'OpenAI Codex CLI',
    installWin: 'npm install -g @openai/codex',
    installMac: 'npm install -g @openai/codex',
    loginCmd: 'codex login',
  },
  {
    id: 'antigravity',
    name: 'Antigravity / Gemini CLI',
    installWin: 'npm install -g @google/gemini-cli',
    installMac: 'npm install -g @google/gemini-cli',
    loginCmd: 'gemini',
  },
];

export const LlmPage: React.FC = () => {
  const { db, lang, refresh, notify } = useStudio();
  const [connMode, setConnMode] = useState<'api' | 'cli'>('api');
  const [draft, setDraft] = useState<LlmConfig | null>(null);
  const [cliChoice, setCliChoice] = useState('claude');
  const [cliEffort, setCliEffort] = useState('medium');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; latencyMs: number } | null>(null);

  useEffect(() => {
    if (db?.settings.llm && !draft) {
      setDraft(structuredClone(db.settings.llm));
    }
  }, [db, draft]);

  if (!draft) return null;
  const isTh = lang === 'th';
  const enabledForCreate = draft.enabledForCreate !== false;
  const active = draft.activeProvider;
  const activeMeta = PROVIDER_CARDS.find((p) => p.id === active) || PROVIDER_CARDS[0];
  const entry = draft.providers[active];

  const updateActiveEntry = (patch: Partial<typeof entry>) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        providers: {
          ...prev.providers,
          [prev.activeProvider]: { ...prev.providers[prev.activeProvider], ...patch },
        },
      };
    });
  };

  const handleSaveAndTest = async () => {
    await rpc('llm.save', { llm: draft });
    await refresh();
    setTesting(true);
    setTestResult(null);
    try {
      const res = await rpc<{ ok: boolean; message: string; latencyMs: number }>('llm.test', { llm: draft });
      setTestResult(res);
      notify(res.ok ? 'บันทึกและเชื่อมต่อ LLM สำเร็จ!' : res.message, res.ok ? 'ok' : 'error');
    } finally {
      setTesting(false);
    }
  };

  const activeCli = CLI_GUIDES.find((c) => c.id === cliChoice) || CLI_GUIDES[0];

  return (
    <div className="space-y-5">
      <PageHeader
        title="LLM"
        subtitle={
          isTh
            ? 'โมเดลภาษาที่ใช้วิเคราะห์สินค้า จัดหมวด ปรับชื่อ เขียน Prompt และเขียนแคปชั่น (รองรับทั้ง API Key และ CLI)'
            : 'Language models powering product analysis, hook writing, video prompts, and social captions.'
        }
        actions={
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] px-3.5 py-2 text-xs font-semibold">
            <input
              type="checkbox"
              checked={enabledForCreate}
              onChange={async (e) => {
                const nextEnabled = e.target.checked;
                const nextDraft: LlmConfig = { ...draft, enabledForCreate: nextEnabled };
                setDraft(nextDraft);
                try {
                  await rpc('llm.save', { llm: nextDraft });
                  await refresh();
                  notify(nextEnabled ? 'เปิดใช้ LLM ตอนสร้างวิดีโอแล้ว' : 'ปิดใช้ LLM ตอนสร้างวิดีโอแล้ว (ใช้เทมเพลตตรง)');
                } catch (err) {
                  notify(err instanceof Error ? err.message : String(err), 'error');
                }
              }}
              className="accent-teal-600"
            />
            {enabledForCreate ? 'เปิดใช้ตอนสร้างวิดีโอ' : 'ปิดอยู่ตอนสร้างวิดีโอ'}
          </label>
        }
      />

      {/* Mode Switch: LLM API vs LLM CLI */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <Button
            variant={connMode === 'api' ? 'primary' : 'secondary'}
            onClick={() => setConnMode('api')}
          >
            <KeyRound className="h-4 w-4" /> 🔑 LLM API
          </Button>
          <Button
            variant={connMode === 'cli' ? 'primary' : 'secondary'}
            onClick={() => setConnMode('cli')}
          >
            <Terminal className="h-4 w-4" /> ⌨️ LLM CLI
          </Button>
        </div>

        <Badge tone="teal">
          ตอนนี้ใช้: {activeMeta.name} ({entry.model})
        </Badge>
      </div>

      {connMode === 'api' ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {PROVIDER_CARDS.map((p) => {
              const selected = p.id === active;
              const hasKey = Boolean(draft.providers[p.id]?.apiKey?.trim());
              return (
                <button
                  key={p.id}
                  onClick={() => {
                    setDraft({ ...draft, activeProvider: p.id });
                    setTestResult(null);
                  }}
                  className={`rounded-2xl border p-4 text-left transition cursor-pointer ${
                    selected
                      ? 'border-teal-500 bg-teal-500/10 ring-2 ring-teal-500/20'
                      : 'border-[var(--studio-border)] bg-[var(--studio-surface)] hover:border-teal-500/40'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <Bot className={`h-5 w-5 ${selected ? 'text-teal-500' : 'text-[var(--studio-muted)]'}`} />
                    {(hasKey || p.id === 'custom') && <Badge tone="emerald">บันทึกแล้ว</Badge>}
                  </div>
                  <div className="mt-2.5 text-sm font-bold">{p.name}</div>
                  <p className="mt-1 text-xs text-[var(--studio-muted)]">{p.descTh}</p>
                </button>
              );
            })}
          </div>

          <Card className="space-y-4 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold">{activeMeta.name}</h2>
                <p className="text-xs text-[var(--studio-muted)]">{activeMeta.descTh}</p>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  onClick={async () => {
                    await rpc('llm.save', { llm: draft });
                    await refresh();
                    notify('บันทึกการตั้งค่า LLM แล้ว');
                  }}
                >
                  <Save className="h-4 w-4" /> บันทึก
                </Button>
                <Button variant="primary" disabled={testing} onClick={() => void handleSaveAndTest()}>
                  <PlugZap className="h-4 w-4" />
                  {testing ? 'กำลังทดสอบ...' : 'บันทึกและทดสอบ'}
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <FieldLabel>API Key {active === 'custom' && '(ไม่บังคับสำหรับ Ollama)'}</FieldLabel>
                <Input
                  type="password"
                  placeholder="sk-..."
                  value={entry.apiKey}
                  onChange={(e) => updateActiveEntry({ apiKey: e.target.value })}
                />
              </div>
              <div>
                <FieldLabel>Endpoint URL</FieldLabel>
                <Input value={entry.baseUrl} onChange={(e) => updateActiveEntry({ baseUrl: e.target.value })} />
              </div>
              <div className="md:col-span-2">
                <FieldLabel>{isTh ? 'โมเดล' : 'Model'}</FieldLabel>
                <div className="flex flex-wrap gap-2">
                  <Input
                    className="flex-1 min-w-[220px]"
                    value={entry.model}
                    onChange={(e) => updateActiveEntry({ model: e.target.value })}
                  />
                  {activeMeta.models.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => updateActiveEntry({ model: m })}
                      className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-2)] px-3 py-1.5 text-xs font-medium hover:border-teal-500 cursor-pointer"
                    >
                      <Sparkles className="mr-1 inline h-3 w-3 text-teal-500" />
                      {m}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {testResult && (
              <div
                className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
                  testResult.ok
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-500'
                }`}
              >
                {testResult.ok ? <CheckCircle2 className="h-5 w-5" /> : <XCircle className="h-5 w-5" />}
                <span>
                  {testResult.message} ({testResult.latencyMs}ms)
                </span>
              </div>
            )}
          </Card>
        </>
      ) : (
        /* LLM CLI Setup Guide studio workflow*/
        <Card className="space-y-4 p-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <FieldLabel>โปรแกรม CLI</FieldLabel>
              <Select value={cliChoice} onChange={(e) => setCliChoice(e.target.value)}>
                {CLI_GUIDES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>ระดับ Effort</FieldLabel>
              <Select value={cliEffort} onChange={(e) => setCliEffort(e.target.value)}>
                <option value="low">Low (เร็ว)</option>
                <option value="medium">Medium (สมดุล)</option>
                <option value="high">High (ละเอียดสูงสุด)</option>
              </Select>
            </div>
          </div>

          <div className="space-y-3 rounded-xl bg-[var(--studio-surface-2)] p-4 text-xs">
            <div className="font-bold text-sm">วิธีติดตั้งและใช้งาน {activeCli.name} (สำหรับโหมด Desktop)</div>
            <div>
              <div className="mb-1 text-[var(--studio-muted)]">1. ติดตั้งบน Windows (PowerShell):</div>
              <div className="flex items-center justify-between rounded-lg bg-slate-950 px-3 py-2 font-mono text-teal-300">
                <span>{activeCli.installWin}</span>
                <button
                  onClick={() => {
                    void navigator.clipboard.writeText(activeCli.installWin);
                    notify('Copied command');
                  }}
                  className="cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div>
              <div className="mb-1 text-[var(--studio-muted)]">2. ล็อกอินในเทอร์มินัล:</div>
              <div className="flex items-center justify-between rounded-lg bg-slate-950 px-3 py-2 font-mono text-teal-300">
                <span>{activeCli.loginCmd}</span>
                <button
                  onClick={() => {
                    void navigator.clipboard.writeText(activeCli.loginCmd);
                    notify('Copied command');
                  }}
                  className="cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
};
