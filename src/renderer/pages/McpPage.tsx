import React, { useMemo, useState } from 'react';
import { Copy, Cpu, KeyRound, Power, RefreshCw, ShieldAlert } from 'lucide-react';
import { rpc } from '@renderer/lib/api';
import { useStudio } from '@renderer/lib/store';
import type { McpStatus } from '@shared/types';
import { Badge, Button, Card, PageHeader } from '@renderer/components/ui';

type McpClientTab = 'claude-code' | 'claude-desktop' | 'antigravity' | 'chatgpt';

export const McpPage: React.FC = () => {
  const { mcp, mcpTools, lang, refresh, notify } = useStudio();
  const [clientTab, setClientTab] = useState<McpClientTab>('antigravity');
  const [busy, setBusy] = useState(false);
  const isTh = lang === 'th';

  const jsonSnippet = useMemo(() => {
    if (!mcp) return '';
    return JSON.stringify(
      {
        mcpServers: {
          'sellclip-studio': {
            url: mcp.endpoint,
            headers: { Authorization: `Bearer ${mcp.token}` },
          },
        },
      },
      null,
      2,
    );
  }, [mcp]);

  const claudeCodeCmd = useMemo(() => {
    if (!mcp) return '';
    return `claude mcp add --transport http sellclip-studio ${mcp.endpoint} --header "Authorization: Bearer ${mcp.token}" --scope user`;
  }, [mcp]);

  if (!mcp) return null;

  return (
    <div className="space-y-5">
      <PageHeader
        title={isTh ? 'เชื่อมต่อ AI (MCP)' : 'AI Connect (MCP Server)'}
        subtitle={
          isTh
            ? 'ให้ Antigravity, Claude Code, Claude Desktop หรือ ChatGPT สั่งงาน SellClip Studio จากแชทได้โดยตรง (22 เครื่องมือ)'
            : 'Let Antigravity, Claude, or ChatGPT automate products, video synthesis, captions, and posting through 22 local MCP tools.'
        }
        actions={
          <Button
            variant={mcp.running ? 'danger' : 'primary'}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const nextEnabled = !mcp.running;
                const updated = await rpc<McpStatus>('mcp.setEnabled', { enabled: nextEnabled });
                await refresh();
                if (nextEnabled && !updated.running) {
                  notify(
                    isTh
                      ? 'MCP Server ทำงานได้เฉพาะในแอป Desktop (Electron)'
                      : 'MCP Server requires the Electron Desktop app',
                    'info',
                  );
                } else {
                  notify(updated.running ? 'เปิด MCP Server แล้ว' : 'ปิด MCP Server แล้ว');
                }
              } catch (err) {
                notify(err instanceof Error ? err.message : String(err), 'error');
              } finally {
                setBusy(false);
              }
            }}
          >
            <Power className="h-4 w-4" />
            {mcp.running ? 'หยุดเซิร์ฟเวอร์' : 'เปิดเซิร์ฟเวอร์ MCP'}
          </Button>
        }
      />

      {/* Connection Status + Safety Note */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="space-y-3 p-5 lg:col-span-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold">
              <Cpu className="h-5 w-5 text-teal-500" />
              {isTh ? 'สถานะเซิร์ฟเวอร์' : 'Server Status'}
            </div>
            <Badge tone={mcp.running ? 'emerald' : 'slate'}>
              {mcp.running ? 'กำลังทำงาน' : 'ปิดอยู่ (โหมด Desktop)'}
            </Badge>
          </div>

          <div className="rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
            <div className="text-[10px] font-bold uppercase text-[var(--studio-muted)]">ที่อยู่ (URL)</div>
            <div className="mt-1 flex items-center justify-between font-mono">
              <span>{mcp.endpoint}</span>
              <button
                onClick={() => {
                  void navigator.clipboard.writeText(mcp.endpoint);
                  notify('Copied URL');
                }}
                className="text-teal-500 cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase text-[var(--studio-muted)]">Bearer Token</span>
              <button
                onClick={async () => {
                  await rpc('mcp.rotateToken');
                  await refresh();
                  notify('สร้าง Token ใหม่แล้ว');
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-500 cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" /> สร้างใหม่
              </button>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 font-mono">
              <span className="truncate">{mcp.token}</span>
              <button
                onClick={() => {
                  void navigator.clipboard.writeText(mcp.token);
                  notify('Copied Token');
                }}
                className="text-teal-500 cursor-pointer"
              >
                <KeyRound className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/8 p-3 text-xs text-[var(--studio-muted)]">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-500" />
            <span>
              ไม่มีคำสั่งลบข้อมูลอัตโนมัติ และต้องใช้ Bearer Token บนเครื่อง 127.0.0.1 เท่านั้น
            </span>
          </div>
        </Card>

        {/* 4 AI Client Setup Tabs studio workflow*/}
        <Card className="space-y-4 p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold">{isTh ? 'เลือกโปรแกรม AI ที่ต้องการเชื่อมต่อ' : 'Choose AI Client'}</h2>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'antigravity', label: 'Antigravity' },
                  { id: 'claude-code', label: 'Claude Code' },
                  { id: 'claude-desktop', label: 'Claude Desktop' },
                  { id: 'chatgpt', label: 'ChatGPT' },
                ] as const
              ).map((c) => (
                <button
                  key={c.id}
                  onClick={() => setClientTab(c.id)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                    clientTab === c.id
                      ? 'bg-teal-600 text-white'
                      : 'border border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted)]'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          {clientTab === 'claude-code' && (
            <div className="space-y-2 text-xs">
              <p className="text-[var(--studio-muted)]">1. เปิดเทอร์มินัล แล้ววางคำสั่งนี้:</p>
              <pre className="overflow-x-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-teal-300">
                {claudeCodeCmd}
              </pre>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  void navigator.clipboard.writeText(claudeCodeCmd);
                  notify('Copied Claude Code command');
                }}
              >
                <Copy className="h-3.5 w-3.5" /> คัดลอกคำสั่ง
              </Button>
              <p className="pt-1 text-[var(--studio-muted)]">
                2. ตรวจด้วย <code>claude mcp list</code> แล้วลองสั่ง: “ดูสินค้าใน SellClip แล้วสร้างวิดีโอตัวแรก”
              </p>
            </div>
          )}

          {(clientTab === 'antigravity' || clientTab === 'claude-desktop') && (
            <div className="space-y-2 text-xs">
              <p className="text-[var(--studio-muted)]">
                {clientTab === 'antigravity'
                  ? '1. เปิดไฟล์ mcp_config.json ของ Antigravity แล้ววางบล็อกนี้ใน mcpServers:'
                  : '1. เปิดไฟล์ %APPDATA%\\Claude\\claude_desktop_config.json แล้ววางบล็อกนี้:'}
              </p>
              <pre className="overflow-x-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-teal-300">
                {jsonSnippet}
              </pre>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  void navigator.clipboard.writeText(jsonSnippet);
                  notify('Copied MCP JSON');
                }}
              >
                <Copy className="h-3.5 w-3.5" /> คัดลอก JSON
              </Button>
            </div>
          )}

          {clientTab === 'chatgpt' && (
            <div className="space-y-2 text-xs text-[var(--studio-muted)]">
              <p>1. เปิด Tunnel ฟรีด้วย cloudflared:</p>
              <pre className="rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-teal-300">
                {`cloudflared tunnel --url http://127.0.0.1:${mcp.port}`}
              </pre>
              <p>2. นำ URL ที่ได้มาต่อท้ายด้วย <code>/mcp</code> พร้อม Header <code>Authorization: Bearer {mcp.token.slice(0, 12)}...</code> ไปเพิ่มเป็น Custom Connector ใน ChatGPT Developer Mode</p>
            </div>
          )}
        </Card>
      </div>

      {/* Tools Directory */}
      <Card className="p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-bold">{isTh ? 'AI สั่งอะไรได้บ้าง' : 'Available MCP Tools'}</h2>
          <Badge tone="teal">{mcpTools.length} tools</Badge>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {mcpTools.map((tool) => (
            <div key={tool.name} className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-bg)]/50 p-3">
              <code className="text-xs font-bold text-teal-500">{tool.name}</code>
              <p className="mt-1 text-xs text-[var(--studio-muted)]">{tool.description}</p>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
};
