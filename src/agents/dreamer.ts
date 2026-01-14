/**
 * Dreamer Agent - Memory Consolidation
 * Periodically reviews and consolidates memories, prunes outdated ones
 */

import type { EventStream } from "../core/events.js";
import type { EpisodicMemory, Memory } from "../core/memory.js";
import type { StrawberryGate } from "../core/strawberry.js";
import type { ModelGateway } from "../core/model-gateway.js";

export interface DreamCycleConfig {
  triggerAfterIterations: number;
  maxMemoriesToProcess: number;
  pruneThreshold: {
    age: number;
    confidence: number;
    accessCount: number;
  };
  summarizeThreshold: number;
  consolidationModel: string;
}

export interface DreamResult {
  memoriesProcessed: number;
  memoriesPruned: number;
  memoriesConsolidated: number;
  insightsGenerated: number;
}

export interface Dreamer {
  dream(): Promise<DreamResult>;
  start(): void;
  stop(): void;
}

const DEFAULT_CONFIG: DreamCycleConfig = {
  triggerAfterIterations: 10,
  maxMemoriesToProcess: 50,
  pruneThreshold: {
    age: 7 * 24 * 60 * 60 * 1000, // 7 days
    confidence: 0.3,
    accessCount: 0,
  },
  summarizeThreshold: 5,
  consolidationModel: "claude-haiku",
};

/**
 * Dreamer implementation
 */
export class DreamerImpl implements Dreamer {
  private iterationCount = 0;
  private running = false;
  private unsubscribe: (() => void) | undefined;

  constructor(
    private config: DreamCycleConfig,
    private memory: EpisodicMemory,
    private events: EventStream,
    private strawberry: StrawberryGate,
    private modelGateway: ModelGateway,
  ) {}

  /**
   * Start the dreamer (subscribes to task completions)
   */
  start(): void {
    this.running = true;
    this.unsubscribe = this.events.subscribe(["task.completed"], async () => {
      this.iterationCount++;
      if (this.iterationCount >= this.config.triggerAfterIterations) {
        await this.dream();
        this.iterationCount = 0;
      }
    });
  }

  /**
   * Stop the dreamer
   */
  stop(): void {
    this.running = false;
    if (this.unsubscribe) {
      this.unsubscribe();
    }
  }

  /**
   * Run a dream cycle - consolidate and prune memories
   */
  async dream(): Promise<DreamResult> {
    this.events.emit({
      type: "dream.started",
      source: "dreamer",
      payload: { timestamp: Date.now() },
    });

    const result: DreamResult = {
      memoriesProcessed: 0,
      memoriesPruned: 0,
      memoriesConsolidated: 0,
      insightsGenerated: 0,
    };

    // 1. Prune old/low-quality memories
    const pruned = this.memory.prune({
      olderThan: this.config.pruneThreshold.age,
      belowConfidence: this.config.pruneThreshold.confidence,
      belowAccessCount: this.config.pruneThreshold.accessCount,
    });
    result.memoriesPruned = pruned.length;

    // 2. Find similar memories to consolidate
    const allMemories = this.memory.export();
    result.memoriesProcessed = allMemories.length;

    const memoryGroups = this.groupSimilarMemories(allMemories);

    // 3. Consolidate groups
    for (const group of memoryGroups) {
      if (group.length >= this.config.summarizeThreshold) {
        try {
          await this.consolidateGroup(group);
          result.memoriesConsolidated += group.length;
        } catch {
          // Continue with other groups
        }
      }
    }

    // 4. Generate insights from patterns
    const insights = await this.generateInsights(allMemories);
    result.insightsGenerated = insights;

    this.events.emit({
      type: "dream.completed",
      source: "dreamer",
      payload: { result },
    });

    return result;
  }

  /**
   * Group memories by similarity
   */
  private groupSimilarMemories(memories: Memory[]): Memory[][] {
    const groups: Memory[][] = [];
    const used = new Set<string>();

    for (const memory of memories) {
      if (used.has(memory.id)) continue;

      const group: Memory[] = [memory];
      used.add(memory.id);

      // Find similar memories
      for (const other of memories) {
        if (used.has(other.id)) continue;

        if (this.areSimilar(memory, other)) {
          group.push(other);
          used.add(other.id);
        }
      }

      if (group.length > 1) {
        groups.push(group);
      }
    }

    return groups;
  }

  /**
   * Check if two memories are similar
   */
  private areSimilar(a: Memory, b: Memory): boolean {
    // Same type
    if (a.type !== b.type) return false;

    // Overlapping tags
    const aTagSet = new Set(a.tags);
    const commonTags = b.tags.filter((t) => aTagSet.has(t));
    if (commonTags.length === 0) return false;

    // Content similarity (simple keyword overlap)
    const aWords = new Set(a.content.toLowerCase().split(/\s+/));
    const bWords = b.content.toLowerCase().split(/\s+/);
    const overlap = bWords.filter((w) => aWords.has(w)).length;
    const similarity = overlap / Math.max(aWords.size, bWords.length);

    return similarity > 0.3;
  }

  /**
   * Consolidate a group of similar memories
   */
  private async consolidateGroup(group: Memory[]): Promise<void> {
    // Use model to generate summary
    const prompt = `
Consolidate these ${group.length} related memories into a single, high-quality insight:

${group.map((m, i) => `${i + 1}. [${m.type}] ${m.content} (confidence: ${m.confidence})`).join("\n")}

Produce:
1. A concise summary capturing the key insight
2. The appropriate memory type (decision/failure/insight/relationship)
3. Combined evidence
4. Confidence score (0-1)

Format as JSON:
{
  "content": "...",
  "type": "insight",
  "confidence": 0.8
}
    `;

    const response = await this.modelGateway.complete({
      prompt,
      model: this.config.consolidationModel,
    });

    // Parse response
    const jsonMatch = response.content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return;

    try {
      const consolidated = JSON.parse(jsonMatch[0]) as {
        content: string;
        type: string;
        confidence: number;
      };

      // Verify through strawberry
      const verification = await this.strawberry.verify(
        consolidated.content,
        group.flatMap((m) => m.evidence),
      );

      if (verification.verified) {
        // Store consolidated memory
        await this.memory.summarize(group);
      }
    } catch {
      // Skip this group
    }
  }

  /**
   * Generate insights from memory patterns
   */
  private async generateInsights(memories: Memory[]): Promise<number> {
    if (memories.length < 10) return 0;

    // Find patterns in failures
    const failures = memories.filter((m) => m.type === "failure");
    if (failures.length >= 3) {
      const commonFailures = this.findCommonPatterns(failures);
      for (const pattern of commonFailures) {
        await this.memory.store({
          type: "insight",
          content: `Common failure pattern: ${pattern}`,
          evidence: [],
          confidence: 0.7,
          tags: ["pattern", "failure-analysis"],
          relatedTasks: [],
        });
      }
      return commonFailures.length;
    }

    return 0;
  }

  /**
   * Find common patterns in a set of memories
   */
  private findCommonPatterns(memories: Memory[]): string[] {
    const patterns: string[] = [];

    // Extract common words/phrases
    const wordCounts = new Map<string, number>();
    for (const memory of memories) {
      const words = memory.content.toLowerCase().split(/\s+/);
      for (const word of words) {
        if (word.length > 4) {
          wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1);
        }
      }
    }

    // Find words appearing in majority of memories
    const threshold = memories.length * 0.6;
    for (const [word, count] of wordCounts) {
      if (count >= threshold) {
        patterns.push(word);
      }
    }

    return patterns.slice(0, 3); // Top 3 patterns
  }
}

/**
 * Create a new Dreamer instance
 */
export function createDreamer(
  config: Partial<DreamCycleConfig>,
  memory: EpisodicMemory,
  events: EventStream,
  strawberry: StrawberryGate,
  modelGateway: ModelGateway,
): Dreamer {
  return new DreamerImpl(
    { ...DEFAULT_CONFIG, ...config },
    memory,
    events,
    strawberry,
    modelGateway,
  );
}
