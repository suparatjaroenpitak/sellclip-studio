import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { createInitialDatabase, migrateStudioDatabase } from '@shared/defaults';
import type { HistoryEntry, StudioDatabase } from '@shared/types';

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function generateToken(): string {
  return `sc_${crypto.randomBytes(24).toString('hex')}`;
}

export class StudioStore {
  public dataDir: string;
  private dbPath: string;
  private db: StudioDatabase;
  private listeners = new Set<() => void>();

  constructor(customDataDir?: string) {
    this.dataDir = customDataDir || this.resolveDefaultDataDir();
    this.ensureDirs();
    this.dbPath = path.join(this.dataDir, 'studio-db.json');
    this.db = this.load();
  }

  private resolveDefaultDataDir(): string {
    const base =
      process.env.SELLCLIP_DATA_DIR ||
      path.join(os.homedir(), '.sellclip-studio');
    return base;
  }

  private ensureDirs(): void {
    const dirs = [
      this.dataDir,
      path.join(this.dataDir, 'media', 'images'),
      path.join(this.dataDir, 'media', 'videos'),
      path.join(this.dataDir, 'media', 'posters'),
      path.join(this.dataDir, 'media', 'watermarks'),
      path.join(this.dataDir, 'media', 'sfx'),
      path.join(this.dataDir, 'media', 'temp'),
    ];
    for (const d of dirs) {
      fs.mkdirSync(d, { recursive: true });
    }
  }

  public getMediaDir(sub: 'images' | 'videos' | 'posters' | 'watermarks' | 'sfx' | 'temp'): string {
    const dir = path.join(this.dataDir, 'media', sub);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private load(): StudioDatabase {
    try {
      if (fs.existsSync(this.dbPath)) {
        const raw = fs.readFileSync(this.dbPath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<StudioDatabase>;
        return migrateStudioDatabase(parsed, generateToken());
      }
    } catch (err) {
      console.error('[SellClip Store] Failed to read db, starting fresh:', err);
    }
    const fresh = createInitialDatabase(generateToken());
    this.saveRaw(fresh);
    return fresh;
  }

  private saveRaw(data: StudioDatabase): void {
    const tmp = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmp, this.dbPath);
  }

  public getState(): StudioDatabase {
    return this.db;
  }

  public update(mutator: (draft: StudioDatabase) => void): StudioDatabase {
    mutator(this.db);
    this.saveRaw(this.db);
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // ignore listener failure
      }
    }
    return this.db;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public logHistory(
    kind: HistoryEntry['kind'],
    title: string,
    detail: string,
    status: HistoryEntry['status'] = 'ok',
  ): HistoryEntry {
    const entry: HistoryEntry = {
      id: newId('hist'),
      kind,
      title,
      detail,
      status,
      createdAt: new Date().toISOString(),
    };
    this.update((draft) => {
      draft.history.unshift(entry);
      if (draft.history.length > 300) {
        draft.history = draft.history.slice(0, 300);
      }
    });
    return entry;
  }

  public saveDataUrlToMedia(
    dataUrl: string,
    sub: 'images' | 'watermarks' | 'posters' | 'temp',
    prefix = 'asset',
  ): string {
    const match = /^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/.exec(dataUrl);
    if (!match) {
      throw new Error('Invalid image data URL');
    }
    const extRaw = match[1].toLowerCase();
    const ext = extRaw === 'jpeg' ? 'jpg' : extRaw.replace(/[^a-z0-9]/g, '') || 'png';
    const buf = Buffer.from(match[2], 'base64');
    const filename = `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
    const fullPath = path.join(this.getMediaDir(sub), filename);
    fs.writeFileSync(fullPath, buf);
    return fullPath;
  }

  public saveBufferToMedia(
    buf: Buffer,
    sub: 'images' | 'watermarks' | 'posters' | 'temp',
    ext = 'jpg',
    prefix = 'asset',
  ): string {
    const cleanExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg';
    const filename = `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${cleanExt}`;
    const fullPath = path.join(this.getMediaDir(sub), filename);
    fs.writeFileSync(fullPath, buf);
    return fullPath;
  }

  public copyFileToMedia(
    sourcePath: string,
    sub: 'images' | 'videos' | 'watermarks',
    prefix = 'media',
  ): string {
    const ext = path.extname(sourcePath) || (sub === 'videos' ? '.mp4' : '.png');
    const filename = `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`;
    const dest = path.join(this.getMediaDir(sub), filename);
    fs.copyFileSync(sourcePath, dest);
    return dest;
  }

  public exportBackup(scope: 'full' | 'settings' = 'full'): string {
    if (scope === 'settings') {
      return JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          app: 'SellClip Studio',
          scope: 'settings',
          version: this.db.version,
          settings: this.db.settings,
        },
        null,
        2,
      );
    }
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        app: 'SellClip Studio',
        scope: 'full',
        version: this.db.version,
        database: this.db,
      },
      null,
      2,
    );
  }

  public restoreBackup(jsonText: string): StudioDatabase {
    const parsed = JSON.parse(jsonText) as
      | { scope?: string; settings?: StudioDatabase['settings']; database?: Partial<StudioDatabase> }
      | Partial<StudioDatabase>;

    if (
      parsed &&
      typeof parsed === 'object' &&
      'scope' in parsed &&
      parsed.scope === 'settings' &&
      parsed.settings &&
      typeof parsed.settings === 'object'
    ) {
      this.db = migrateStudioDatabase(
        {
          ...this.db,
          settings: {
            ...this.db.settings,
            ...parsed.settings,
            llm: {
              ...this.db.settings.llm,
              ...(parsed.settings.llm || {}),
              providers: {
                ...this.db.settings.llm.providers,
                ...(parsed.settings.llm?.providers || {}),
              },
            },
          },
        },
        this.db.settings.mcpToken || generateToken(),
      );
      this.saveRaw(this.db);
      this.logHistory('system', 'Restored Studio Settings Backup', 'Updated Studio settings from backup.');
      return this.db;
    }

    const incoming =
      parsed && typeof parsed === 'object' && 'database' in parsed && parsed.database
        ? parsed.database
        : (parsed as Partial<StudioDatabase>);
    if (!incoming || !Array.isArray(incoming.products) || !incoming.settings) {
      throw new Error('Invalid SellClip Studio backup file.');
    }
    this.db = migrateStudioDatabase(incoming, incoming.settings.mcpToken || generateToken());
    this.saveRaw(this.db);
    this.logHistory(
      'system',
      'Restored Studio Backup',
      `Loaded ${this.db.products.length} products and ${this.db.videos.length} videos.`,
    );
    return this.db;
  }
}
