/**
 * SQLite Storage - Persistence layer for Constellation
 * Stores events, tasks, and memories durably
 */

import Database from "better-sqlite3";
import type { Event } from "../core/events.js";
import type { Task, Artifact, Note } from "../core/blackboard.js";

export interface StorageConfig {
  path: string;
  wal?: boolean;
}

export interface Storage {
  // Events
  saveEvent(event: Event): void;
  getEvents(opts?: {
    since?: number;
    until?: number;
    type?: string[];
    limit?: number;
    offset?: number;
  }): Event[];
  getEventCount(): number;

  // Tasks
  saveTask(task: Task): void;
  getTask(id: string): Task | undefined;
  getAllTasks(): Task[];
  deleteTask(id: string): void;

  // Memories (generic key-value for now)
  saveMemory(key: string, value: unknown): void;
  getMemory<T>(key: string): T | undefined;
  deleteMemory(key: string): void;

  // Lifecycle
  close(): void;
  vacuum(): void;
}

/**
 * SQLite-backed storage implementation
 */
export class SQLiteStorage implements Storage {
  private db: Database.Database;

  constructor(config: StorageConfig) {
    this.db = new Database(config.path);

    // Enable WAL mode for better concurrency
    if (config.wal !== false) {
      this.db.pragma("journal_mode = WAL");
    }

    this.initSchema();
  }

  /**
   * Initialize database schema
   */
  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        source TEXT NOT NULL,
        payload TEXT NOT NULL,
        parent TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_events_timestamp ON events(timestamp);
      CREATE INDEX IF NOT EXISTS idx_events_type ON events(type);
      CREATE INDEX IF NOT EXISTS idx_events_source ON events(source);

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memories (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  // ==================== Events ====================

  saveEvent(event: Event): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO events (id, type, timestamp, source, payload, parent)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      event.id,
      event.type,
      event.timestamp,
      event.source,
      JSON.stringify(event.payload),
      event.parent ?? null,
    );
  }

  getEvents(
    opts: {
      since?: number;
      until?: number;
      type?: string[];
      limit?: number;
      offset?: number;
    } = {},
  ): Event[] {
    let sql = "SELECT * FROM events WHERE 1=1";
    const params: (string | number)[] = [];

    if (opts.since !== undefined) {
      sql += " AND timestamp >= ?";
      params.push(opts.since);
    }

    if (opts.until !== undefined) {
      sql += " AND timestamp <= ?";
      params.push(opts.until);
    }

    if (opts.type && opts.type.length > 0) {
      const placeholders = opts.type.map(() => "?").join(",");
      sql += ` AND type IN (${placeholders})`;
      params.push(...opts.type);
    }

    sql += " ORDER BY timestamp ASC";

    if (opts.limit !== undefined) {
      sql += " LIMIT ?";
      params.push(opts.limit);
    }

    if (opts.offset !== undefined) {
      sql += " OFFSET ?";
      params.push(opts.offset);
    }

    const stmt = this.db.prepare(sql);
    const rows = stmt.all(...params) as Array<{
      id: string;
      type: string;
      timestamp: number;
      source: string;
      payload: string;
      parent: string | null;
    }>;

    return rows.map((row) => ({
      id: row.id,
      type: row.type as Event["type"],
      timestamp: row.timestamp,
      source: row.source,
      payload: JSON.parse(row.payload) as unknown,
      ...(row.parent !== null && { parent: row.parent }),
    }));
  }

  getEventCount(): number {
    const stmt = this.db.prepare("SELECT COUNT(*) as count FROM events");
    const result = stmt.get() as { count: number };
    return result.count;
  }

  // ==================== Tasks ====================

  saveTask(task: Task): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO tasks (id, data, updated_at)
      VALUES (?, ?, ?)
    `);

    stmt.run(task.id, JSON.stringify(task), Date.now());
  }

  getTask(id: string): Task | undefined {
    const stmt = this.db.prepare("SELECT data FROM tasks WHERE id = ?");
    const row = stmt.get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as Task) : undefined;
  }

  getAllTasks(): Task[] {
    const stmt = this.db.prepare("SELECT data FROM tasks");
    const rows = stmt.all() as Array<{ data: string }>;
    return rows.map((row) => JSON.parse(row.data) as Task);
  }

  deleteTask(id: string): void {
    const stmt = this.db.prepare("DELETE FROM tasks WHERE id = ?");
    stmt.run(id);
  }

  // ==================== Memories ====================

  saveMemory(key: string, value: unknown): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO memories (key, value, updated_at)
      VALUES (?, ?, ?)
    `);

    stmt.run(key, JSON.stringify(value), Date.now());
  }

  getMemory<T>(key: string): T | undefined {
    const stmt = this.db.prepare("SELECT value FROM memories WHERE key = ?");
    const row = stmt.get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : undefined;
  }

  deleteMemory(key: string): void {
    const stmt = this.db.prepare("DELETE FROM memories WHERE key = ?");
    stmt.run(key);
  }

  // ==================== Lifecycle ====================

  close(): void {
    this.db.close();
  }

  vacuum(): void {
    this.db.exec("VACUUM");
  }
}

/**
 * Create a new SQLite storage instance
 */
export function createStorage(config: StorageConfig): Storage {
  return new SQLiteStorage(config);
}

/**
 * Create an in-memory storage (for testing)
 */
export function createMemoryStorage(): Storage {
  return new SQLiteStorage({ path: ":memory:" });
}
