/**
 * Episodic Memory - Long-term, queryable knowledge
 * Survives across sessions. Compressed over time.
 * All storage goes through Strawberry gate for verification.
 */

import { v4 as uuid } from "uuid";
import type { EventStream } from "./events.js";
import type { StrawberryGate } from "./strawberry.js";

export type MemoryType =
  | "decision"
  | "failure"
  | "insight"
  | "relationship"
  | "question";

export interface Memory {
  id: string;
  type: MemoryType;
  content: string;
  evidence: string[];
  confidence: number;
  created: number;
  lastAccessed: number;
  accessCount: number;
  tags: string[];
  relatedTasks: string[];
}

export type MemoryInput = Omit<
  Memory,
  "id" | "created" | "lastAccessed" | "accessCount"
>;

export interface MemoryQueryOptions {
  type?: MemoryType[];
  tags?: string[];
  semantic?: string;
  minConfidence?: number;
  limit?: number;
}

export interface PruneOptions {
  olderThan?: number;
  belowConfidence?: number;
  belowAccessCount?: number;
}

export interface EpisodicMemory {
  // Storage (through Strawberry gate)
  store(memory: MemoryInput): Promise<Memory | undefined>;

  // Retrieval
  query(opts?: MemoryQueryOptions): Memory[];
  get(id: string): Memory | undefined;

  // Maintenance
  prune(opts: PruneOptions): Memory[];
  summarize(memories: Memory[]): Promise<Memory>;

  // Stats
  count(): number;

  // Persistence
  export(): Memory[];
  import(memories: Memory[]): void;
}

/**
 * In-memory Episodic Memory implementation
 */
export class EpisodicMemoryImpl implements EpisodicMemory {
  private memories: Map<string, Memory> = new Map();

  constructor(
    private events: EventStream,
    private strawberry: StrawberryGate,
  ) {}

  /**
   * Store a new memory after verification
   */
  async store(input: MemoryInput): Promise<Memory | undefined> {
    // Verify through Strawberry gate
    const verification = await this.strawberry.verifyMemory({
      type: input.type,
      content: input.content,
      evidence: input.evidence,
      tags: input.tags,
      relatedTasks: input.relatedTasks,
    });

    if (!verification.verified) {
      this.events.emit({
        type: "claim.rejected",
        source: "memory",
        payload: {
          content: input.content,
          reason: verification.explanation,
        },
      });
      return undefined;
    }

    const memory: Memory = {
      id: `mem-${uuid().slice(0, 8)}`,
      type: input.type,
      content: input.content,
      evidence: [...input.evidence],
      confidence: verification.confidence,
      created: Date.now(),
      lastAccessed: Date.now(),
      accessCount: 0,
      tags: [...input.tags],
      relatedTasks: [...input.relatedTasks],
    };

    this.memories.set(memory.id, memory);

    this.events.emit({
      type: "memory.stored",
      source: "memory",
      payload: { memory },
    });

    return memory;
  }

  /**
   * Query memories with filtering options
   */
  query(opts: MemoryQueryOptions = {}): Memory[] {
    let results = Array.from(this.memories.values());

    // Filter by type
    if (opts.type && opts.type.length > 0) {
      const typeSet = new Set(opts.type);
      results = results.filter((m) => typeSet.has(m.type));
    }

    // Filter by tags
    if (opts.tags && opts.tags.length > 0) {
      results = results.filter((m) =>
        opts.tags!.some((tag) => m.tags.includes(tag)),
      );
    }

    // Filter by minimum confidence
    if (opts.minConfidence !== undefined) {
      results = results.filter((m) => m.confidence >= opts.minConfidence!);
    }

    // Simple semantic search (keyword matching)
    if (opts.semantic) {
      const keywords = opts.semantic.toLowerCase().split(/\s+/);
      results = results.filter((m) => {
        const content = m.content.toLowerCase();
        return keywords.some((kw) => content.includes(kw));
      });
    }

    // Sort by relevance (confidence * recency)
    results.sort((a, b) => {
      const scoreA = a.confidence * Math.log(a.accessCount + 1);
      const scoreB = b.confidence * Math.log(b.accessCount + 1);
      return scoreB - scoreA;
    });

    // Update access stats for returned memories
    for (const memory of results) {
      const updated: Memory = {
        ...memory,
        lastAccessed: Date.now(),
        accessCount: memory.accessCount + 1,
      };
      this.memories.set(memory.id, updated);
    }

    // Apply limit
    if (opts.limit !== undefined && opts.limit > 0) {
      results = results.slice(0, opts.limit);
    }

    return results;
  }

  /**
   * Get a specific memory by ID
   */
  get(id: string): Memory | undefined {
    const memory = this.memories.get(id);
    if (memory) {
      // Update access stats
      const updated: Memory = {
        ...memory,
        lastAccessed: Date.now(),
        accessCount: memory.accessCount + 1,
      };
      this.memories.set(id, updated);
      return updated;
    }
    return undefined;
  }

  /**
   * Prune old/low-quality memories
   */
  prune(opts: PruneOptions): Memory[] {
    const pruned: Memory[] = [];
    const now = Date.now();

    for (const memory of this.memories.values()) {
      let shouldPrune = false;

      if (opts.olderThan !== undefined) {
        const age = now - memory.created;
        if (age > opts.olderThan) shouldPrune = true;
      }

      if (opts.belowConfidence !== undefined) {
        if (memory.confidence < opts.belowConfidence) shouldPrune = true;
      }

      if (opts.belowAccessCount !== undefined) {
        if (memory.accessCount < opts.belowAccessCount) shouldPrune = true;
      }

      if (shouldPrune) {
        this.memories.delete(memory.id);
        pruned.push(memory);
      }
    }

    if (pruned.length > 0) {
      this.events.emit({
        type: "memory.pruned",
        source: "memory",
        payload: { count: pruned.length, memories: pruned },
      });
    }

    return pruned;
  }

  /**
   * Summarize multiple memories into one consolidated memory
   */
  async summarize(memories: Memory[]): Promise<Memory> {
    if (memories.length === 0) {
      throw new Error("Cannot summarize empty array");
    }

    if (memories.length === 1) {
      return memories[0]!;
    }

    // Combine content
    const combinedContent = memories
      .map((m) => `[${m.type}] ${m.content}`)
      .join("; ");

    // Combine evidence
    const allEvidence = [...new Set(memories.flatMap((m) => m.evidence))];

    // Combine tags
    const allTags = [...new Set(memories.flatMap((m) => m.tags))];

    // Combine related tasks
    const allTasks = [...new Set(memories.flatMap((m) => m.relatedTasks))];

    // Average confidence
    const avgConfidence =
      memories.reduce((sum, m) => sum + m.confidence, 0) / memories.length;

    // Determine dominant type
    const typeCounts = new Map<MemoryType, number>();
    for (const m of memories) {
      typeCounts.set(m.type, (typeCounts.get(m.type) ?? 0) + 1);
    }
    let dominantType: MemoryType = "insight";
    let maxCount = 0;
    for (const [type, count] of typeCounts) {
      if (count > maxCount) {
        maxCount = count;
        dominantType = type;
      }
    }

    // Create summarized memory
    const summary: Memory = {
      id: `mem-${uuid().slice(0, 8)}`,
      type: dominantType,
      content: `Summary of ${memories.length} memories: ${combinedContent.slice(0, 500)}`,
      evidence: allEvidence,
      confidence: avgConfidence,
      created: Date.now(),
      lastAccessed: Date.now(),
      accessCount: 0,
      tags: allTags,
      relatedTasks: allTasks,
    };

    // Remove original memories
    for (const m of memories) {
      this.memories.delete(m.id);
    }

    // Store summary
    this.memories.set(summary.id, summary);

    return summary;
  }

  /**
   * Get total memory count
   */
  count(): number {
    return this.memories.size;
  }

  /**
   * Export all memories for persistence
   */
  export(): Memory[] {
    return Array.from(this.memories.values());
  }

  /**
   * Import memories (for recovery)
   */
  import(memories: Memory[]): void {
    this.memories.clear();
    for (const memory of memories) {
      this.memories.set(memory.id, memory);
    }
  }
}

/**
 * Create a new Episodic Memory instance
 */
export function createEpisodicMemory(
  events: EventStream,
  strawberry: StrawberryGate,
): EpisodicMemory {
  return new EpisodicMemoryImpl(events, strawberry);
}
