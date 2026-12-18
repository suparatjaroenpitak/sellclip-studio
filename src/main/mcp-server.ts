import http from 'node:http';
import type { McpStatus } from '@shared/types';
import type { StudioStore } from './store';
import { generateToken } from './store';

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const STUDIO_MCP_TOOLS: McpToolDefinition[] = [
  { name: 'studio_overview', description: 'Return SellClip Studio KPIs, counts, and active settings summary.', inputSchema: { type: 'object', properties: {} } },
  { name: 'list_products', description: 'List products in the local catalog.', inputSchema: { type: 'object', properties: { category: { type: 'string' }, favoritesOnly: { type: 'boolean' } } } },
  { name: 'get_product', description: 'Get one product by id.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'create_product', description: 'Create a new affiliate product entry.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, price: { type: 'number' }, category: { type: 'string' }, affiliateUrl: { type: 'string' } }, required: ['name'] } },
  { name: 'list_market_products', description: 'Browse trending affiliate market products.', inputSchema: { type: 'object', properties: { category: { type: 'string' } } } },
  { name: 'add_market_product', description: 'Import a market product into the catalog.', inputSchema: { type: 'object', properties: { marketId: { type: 'string' } }, required: ['marketId'] } },
  { name: 'list_styles', description: 'List creative video style presets.', inputSchema: { type: 'object', properties: {} } },
  { name: 'list_presenters', description: 'List AI virtual presenter profiles.', inputSchema: { type: 'object', properties: {} } },
  { name: 'list_watermarks', description: 'List animated watermark presets.', inputSchema: { type: 'object', properties: {} } },
  { name: 'list_accounts', description: 'List connected platform accounts.', inputSchema: { type: 'object', properties: {} } },
  { name: 'list_llm_providers', description: 'List configured LLM providers (redacting keys).', inputSchema: { type: 'object', properties: {} } },
  { name: 'list_generations', description: 'List AI video generation jobs.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_generation', description: 'Get one generation job by id.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'create_generation', description: 'Create and run a local motion showcase video generation job.', inputSchema: { type: 'object', properties: { productId: { type: 'string' }, styleId: { type: 'string' }, presenterId: { type: 'string' }, durationSec: { type: 'number' } } } },
  { name: 'cancel_generation', description: 'Cancel a queued/running generation job.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'list_videos', description: 'List videos in the library.', inputSchema: { type: 'object', properties: { status: { type: 'string' } } } },
  { name: 'set_video_status', description: 'Update a video status (draft|ready|edited|posted).', inputSchema: { type: 'object', properties: { id: { type: 'string' }, status: { type: 'string' } }, required: ['id', 'status'] } },
  { name: 'list_posts', description: 'List scheduled/published social posts.', inputSchema: { type: 'object', properties: { platform: { type: 'string' } } } },
  { name: 'write_captions', description: 'Generate affiliate caption, hashtags, and first comment.', inputSchema: { type: 'object', properties: { platform: { type: 'string' }, productId: { type: 'string' }, videoTitle: { type: 'string' } }, required: ['platform'] } },
  { name: 'create_post', description: 'Create a social post draft in the publishing queue.', inputSchema: { type: 'object', properties: { platform: { type: 'string' }, videoId: { type: 'string' }, productId: { type: 'string' }, caption: { type: 'string' } }, required: ['platform', 'caption'] } },
  { name: 'publish_post', description: 'Mark a queued post as published or open its creator studio.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'list_history', description: 'List recent studio activity log entries.', inputSchema: { type: 'object', properties: { limit: { type: 'number' } } } },
];

export type McpToolExecutor = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export class StudioMcpServer {
  private server: http.Server | null = null;
  private requestCount = 0;
  private onChange: (status: McpStatus) => void;

  constructor(
    private store: StudioStore,
    private executeTool: McpToolExecutor,
    onChange?: (status: McpStatus) => void,
  ) {
    this.onChange = onChange || (() => {});
  }

  public getStatus(): McpStatus {
    const { mcpEnabled, mcpPort, mcpToken } = this.store.getState().settings;
    return {
      enabled: mcpEnabled,
      running: Boolean(this.server?.listening),
      port: mcpPort || 47821,
      endpoint: `http://127.0.0.1:${mcpPort || 47821}/mcp`,
      token: mcpToken,
      requestCount: this.requestCount,
      toolCount: STUDIO_MCP_TOOLS.length,
    };
  }

  public async syncWithSettings(): Promise<McpStatus> {
    const { mcpEnabled } = this.store.getState().settings;
    if (mcpEnabled) {
      await this.start();
    } else {
      await this.stop();
    }
    return this.getStatus();
  }

  public async setEnabled(enabled: boolean): Promise<McpStatus> {
    this.store.update((draft) => {
      draft.settings.mcpEnabled = enabled;
    });
    if (enabled) {
      await this.start();
      this.store.logHistory('system', 'MCP Server Enabled', `Listening on ${this.getStatus().endpoint}`);
    } else {
      await this.stop();
      this.store.logHistory('system', 'MCP Server Stopped', 'Local MCP endpoint disabled.');
    }
    const status = this.getStatus();
    this.onChange(status);
    return status;
  }

  public rotateToken(): McpStatus {
    this.store.update((draft) => {
      draft.settings.mcpToken = generateToken();
    });
    this.store.logHistory('system', 'MCP Token Rotated', 'Generated a fresh Bearer token.');
    const status = this.getStatus();
    this.onChange(status);
    return status;
  }

  public async start(): Promise<void> {
    if (this.server?.listening) return;
    const port = this.store.getState().settings.mcpPort || 47821;

    await new Promise<void>((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        void this.handleRequest(req, res);
      });
      srv.on('error', reject);
      srv.listen(port, '127.0.0.1', () => {
        this.server = srv;
        resolve();
      });
    });
    this.onChange(this.getStatus());
  }

  public async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    this.onChange(this.getStatus());
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.url === '/health' && req.method === 'GET') {
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true, server: 'sellclip-studio-mcp', tools: STUDIO_MCP_TOOLS.length }));
      return;
    }

    if (req.url !== '/mcp' || req.method !== 'POST') {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Not found. Use POST /mcp' }));
      return;
    }

    const expectedToken = this.store.getState().settings.mcpToken;
    const auth = req.headers.authorization || '';
    if (auth !== `Bearer ${expectedToken}`) {
      res.writeHead(401);
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'Unauthorized Bearer token' }, id: null }));
      return;
    }

    this.requestCount++;
    const chunks: Buffer[] = [];
    for await (const c of req) {
      chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    }

    let payload: { id?: string | number | null; method?: string; params?: Record<string, unknown> };
    try {
      payload = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as typeof payload;
    } catch {
      res.writeHead(400);
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }));
      return;
    }

    const id = payload.id ?? null;
    // Standard MCP JSON-RPC 2.0 notifications (e.g. notifications/initialized) expect HTTP 202 with no JSON-RPC error
    if (
      (typeof payload.method === 'string' && payload.method.startsWith('notifications/')) ||
      (payload.id === undefined && payload.method !== 'initialize' && payload.method !== 'tools/list' && payload.method !== 'tools/call')
    ) {
      this.onChange(this.getStatus());
      res.writeHead(202);
      res.end();
      return;
    }

    try {
      let result: unknown;
      if (payload.method === 'initialize') {
        result = {
          protocolVersion: '2025-03-26',
          serverInfo: { name: 'sellclip-studio', version: '1.0.0' },
          capabilities: { tools: {} },
        };
      } else if (payload.method === 'ping') {
        result = {};
      } else if (payload.method === 'tools/list') {
        result = { tools: STUDIO_MCP_TOOLS };
      } else if (payload.method === 'tools/call') {
        const name = String(payload.params?.name || '');
        const args = (payload.params?.arguments as Record<string, unknown>) || {};
        const data = await this.executeTool(name, args);
        result = {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
        };
      } else {
        res.writeHead(200);
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `Unknown MCP method: ${payload.method}` },
          }),
        );
        return;
      }

      this.onChange(this.getStatus());
      res.writeHead(200);
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    } catch (err) {
      res.writeHead(200);
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          error: {
            code: -32000,
            message: err instanceof Error ? err.message : String(err),
          },
        }),
      );
    }
  }
}
