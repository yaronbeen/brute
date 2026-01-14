# Constellation: Agent Orchestration with Observability and Memory

> Combining Ralph Wiggum (iteration), Beads (task memory), GSD (context engineering),
> and Strawberry (hallucination detection) into a unified system.

## Overview

Constellation is an agent orchestration framework that treats AI agents like a
distributed system: with supervision, health checks, structured communication,
verified memory, and graceful failure handling.

```
┌─────────────────────────────────────────────────────────────────────────┐
│                            CONSTELLATION                                 │
│                                                                          │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │                      EVENT STREAM (Event Sourcing)               │    │
│  │  All state changes flow through here — single source of truth    │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│         │                    │                    │                      │
│         ▼                    ▼                    ▼                      │
│  ┌─────────────┐     ┌─────────────┐     ┌─────────────┐               │
│  │  EPISODIC   │     │ BLACKBOARD  │     │  DASHBOARD  │               │
│  │   MEMORY    │     │  (Tasks +   │     │  (Human     │               │
│  │ (Long-term) │     │  Artifacts) │     │   View)     │               │
│  └─────────────┘     └─────────────┘     └─────────────┘               │
│         ▲                    ▲                                          │
│         │                    │                                          │
│  ┌──────┴────────────────────┴──────┐                                  │
│  │         STRAWBERRY GATE          │                                  │
│  │   (Hallucination verification)   │                                  │
│  └──────────────────────────────────┘                                  │
│         ▲                    ▲                                          │
│         │                    │                                          │
│  ┌─────────────┐     ┌─────────────┐                                   │
│  │  OVERSEER   │     │   DREAMER   │                                   │
│  │ (Supervises │     │(Consolidates│                                   │
│  │  workers)   │     │  memory)    │                                   │
│  └─────────────┘     └─────────────┘                                   │
│         │                                                               │
│         │ spawns/monitors                                               │
│         ▼                                                               │
│  ┌─────────────┐     ┌─────────────┐     ┌─────────────┐              │
│  │   WORKER    │     │   WORKER    │     │   WORKER    │              │
│  │  (Ralph     │     │  (Ralph     │     │  (Ralph     │              │
│  │   Loop)     │     │   Loop)     │     │   Loop)     │              │
│  └─────────────┘     └─────────────┘     └─────────────┘              │
│                                                                          │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Core Components

### 1. Event Stream

The nervous system. Every state change is an event. Nothing mutates directly.

```typescript
// core/events.ts

type EventType =
  | "task.created"
  | "task.claimed"
  | "task.completed"
  | "task.failed"
  | "task.blocked"
  | "worker.spawned"
  | "worker.heartbeat"
  | "worker.died"
  | "memory.stored"
  | "memory.pruned"
  | "memory.queried"
  | "claim.verified"
  | "claim.rejected"
  | "overseer.intervention"
  | "dream.started"
  | "dream.completed";

interface Event {
  id: string; // UUID
  type: EventType;
  timestamp: number; // Unix ms
  source: string; // Component that emitted
  payload: unknown; // Type-specific data
  parent?: string; // Causal parent event
}

interface EventStream {
  emit(event: Omit<Event, "id" | "timestamp">): Event;
  subscribe(filter: EventType[], handler: (e: Event) => void): void;
  query(opts: { since?: number; type?: EventType[]; limit?: number }): Event[];
  replay(from: number): AsyncIterable<Event>;
}
```

**Storage**: Append-only log, backed by SQLite or file-per-day JSON lines.

---

### 2. Blackboard (Task Graph)

Beads-inspired task management with dependencies. Tasks live here until done.

```typescript
// core/blackboard.ts

type TaskStatus =
  | "pending"
  | "ready"
  | "claimed"
  | "blocked"
  | "completed"
  | "failed";

interface Task {
  id: string; // e.g., "bd-a3f8"
  title: string;
  description: string;
  status: TaskStatus;
  priority: number; // Higher = more urgent
  dependencies: string[]; // Task IDs that must complete first
  blockedBy?: string; // Why it's blocked (if status = blocked)
  claimedBy?: string; // Worker ID
  claimedAt?: number;
  completedAt?: number;
  artifacts: Artifact[]; // Files created/modified
  notes: Note[]; // Observations, attempts, learnings
}

interface Artifact {
  type: "file" | "commit" | "test_result" | "decision";
  path?: string;
  sha?: string;
  content?: string;
  verified: boolean; // Strawberry-checked
  confidence: number;
}

interface Note {
  timestamp: number;
  author: string; // Worker ID or 'overseer' or 'dreamer'
  content: string;
  verified: boolean;
  confidence: number;
}

interface Blackboard {
  // Task management
  createTask(task: Omit<Task, "id" | "status" | "artifacts" | "notes">): Task;
  getTask(id: string): Task | null;
  updateTask(id: string, updates: Partial<Task>): Task;

  // Queries
  getReady(): Task[]; // No unmet dependencies, not claimed
  getBlocked(): Task[];
  getByWorker(workerId: string): Task[];

  // Claims
  claim(taskId: string, workerId: string): boolean;
  release(taskId: string): void;

  // Artifacts & Notes
  addArtifact(taskId: string, artifact: Artifact): void;
  addNote(taskId: string, note: Omit<Note, "timestamp">): void;
}
```

---

### 3. Episodic Memory

Long-term, queryable knowledge. Survives across sessions. Compressed over time.

```typescript
// core/memory.ts

type MemoryType =
  | "decision" // "We chose X because Y"
  | "failure" // "Approach X failed because Y"
  | "insight" // "Pattern observed: X"
  | "relationship" // "File X depends on Y"
  | "question"; // "Unresolved: should we X?"

interface Memory {
  id: string;
  type: MemoryType;
  content: string;
  evidence: string[]; // File paths, commit SHAs, etc.
  confidence: number; // Strawberry-verified (0-1)
  created: number;
  lastAccessed: number;
  accessCount: number;
  tags: string[];
  relatedTasks: string[]; // Task IDs this came from
}

interface EpisodicMemory {
  // Storage (through Strawberry gate)
  store(
    memory: Omit<Memory, "id" | "created" | "lastAccessed" | "accessCount">,
  ): Memory | null;

  // Retrieval
  query(opts: {
    type?: MemoryType[];
    tags?: string[];
    semantic?: string; // Natural language query
    minConfidence?: number;
    limit?: number;
  }): Memory[];

  // Maintenance
  prune(opts: {
    olderThan?: number;
    belowConfidence?: number;
    belowAccessCount?: number;
  }): Memory[];

  summarize(memories: Memory[]): Memory; // Compress multiple into one
}
```

---

### 4. Strawberry Gate

Hallucination detection layer. Nothing enters memory unverified.

```typescript
// core/strawberry.ts

interface VerificationResult {
  verified: boolean;
  confidence: number; // 0-1, derived from budget gap
  budgetGap: number; // In bits — lower is better
  explanation: string;
  suggestions?: string[]; // How to improve the claim
}

interface StrawberryGate {
  // Verify a claim against evidence
  verify(claim: string, evidence: string[]): Promise<VerificationResult>;

  // Batch verification
  verifyBatch(
    claims: Array<{ claim: string; evidence: string[] }>,
  ): Promise<VerificationResult[]>;

  // Specialized verifiers
  verifyTaskCompletion(task: Task): Promise<VerificationResult>;
  verifyMemory(
    memory: Omit<Memory, "id" | "confidence">,
  ): Promise<VerificationResult>;

  // Configuration
  setThreshold(threshold: number): void; // Budget gap threshold
  getThreshold(): number;
}

// Implementation sketch
async function verify(
  claim: string,
  evidence: string[],
): Promise<VerificationResult> {
  // 1. Get p1: confidence with full evidence context
  const p1 = await getConfidenceWithContext(claim, evidence);

  // 2. Get p0: confidence without evidence
  const p0 = await getConfidenceWithoutContext(claim);

  // 3. Calculate budget gap (information-theoretic)
  const budgetGap = Math.log2(p1 / p0);

  // 4. Determine if claim is supported
  const threshold = getThreshold();
  const verified = budgetGap <= threshold;
  const confidence = Math.max(0, 1 - budgetGap / (threshold * 2));

  return {
    verified,
    confidence,
    budgetGap,
    explanation: verified
      ? `Claim is well-supported (gap: ${budgetGap.toFixed(2)} bits)`
      : `Claim exceeds evidence budget (gap: ${budgetGap.toFixed(2)} bits)`,
  };
}
```

---

### 5. Worker (Ralph Loop)

Individual agent that claims and executes tasks. Fresh context per iteration.

```typescript
// agents/worker.ts

interface WorkerConfig {
  id: string;
  maxIterations: number;
  iterationTimeout: number; // ms
  contextBudget: number; // tokens
  specialization?: string; // 'frontend' | 'backend' | 'tests' | etc.
}

interface WorkerState {
  status: "idle" | "working" | "stuck" | "dead";
  currentTask: string | null;
  iteration: number;
  lastHeartbeat: number;
  consecutiveFailures: number;
  contextUsage: number;
}

interface Heartbeat {
  workerId: string;
  timestamp: number;
  state: WorkerState;
  currentTask: string | null;
  recentActions: string[];
  statedConfidence: number;
  verifiedConfidence?: number; // After Strawberry check
  nextIntent: string;
  blockers: string[];
}

class Worker {
  constructor(
    private config: WorkerConfig,
    private blackboard: Blackboard,
    private memory: EpisodicMemory,
    private events: EventStream,
    private strawberry: StrawberryGate,
  ) {}

  async run(): Promise<void> {
    this.events.emit({
      type: "worker.spawned",
      source: this.config.id,
      payload: this.config,
    });

    while (this.state.iteration < this.config.maxIterations) {
      // 1. Find work
      const task = await this.claimNextTask();
      if (!task) {
        await this.idle();
        continue;
      }

      // 2. Build context (fresh each iteration - GSD principle)
      const context = await this.buildContext(task);

      // 3. Execute iteration
      const result = await this.executeIteration(task, context);

      // 4. Emit heartbeat
      await this.emitHeartbeat(task, result);

      // 5. Process result
      if (result.completed) {
        await this.completeTask(task, result);
      } else if (result.blocked) {
        await this.blockTask(task, result.blockedReason);
      } else {
        // Continue iterating (Ralph loop)
        this.state.iteration++;
      }
    }
  }

  private async buildContext(task: Task): Promise<string> {
    // Query episodic memory for relevant context
    const memories = await this.memory.query({
      semantic: task.description,
      minConfidence: 0.7,
      limit: 10,
    });

    // Build fresh context window
    return `
## Task
${task.title}: ${task.description}

## Relevant History
${memories.map((m) => `- [${m.type}] ${m.content} (confidence: ${m.confidence})`).join("\n")}

## Previous Attempts on This Task
${task.notes.map((n) => `- ${n.content}`).join("\n")}

## Dependencies (completed)
${task.dependencies.map((d) => this.blackboard.getTask(d)?.title).join("\n")}
    `.trim();
  }

  private async completeTask(
    task: Task,
    result: IterationResult,
  ): Promise<void> {
    // Verify completion claim through Strawberry
    const verification = await this.strawberry.verifyTaskCompletion(task);

    if (!verification.verified) {
      // Don't trust self-reported completion
      this.blackboard.addNote(task.id, {
        author: this.config.id,
        content: `Completion claim rejected: ${verification.explanation}`,
        verified: true,
        confidence: 1,
      });
      return; // Continue iterating
    }

    // Actually complete
    this.blackboard.updateTask(task.id, {
      status: "completed",
      completedAt: Date.now(),
    });

    // Store learnings in episodic memory
    for (const learning of result.learnings) {
      await this.memory.store({
        type: "insight",
        content: learning,
        evidence: result.artifacts.map((a) => a.path).filter(Boolean),
        tags: [task.id],
        relatedTasks: [task.id],
      });
    }

    this.events.emit({
      type: "task.completed",
      source: this.config.id,
      payload: { taskId: task.id, verification },
    });
  }

  private async emitHeartbeat(
    task: Task | null,
    result?: IterationResult,
  ): Promise<void> {
    const heartbeat: Heartbeat = {
      workerId: this.config.id,
      timestamp: Date.now(),
      state: this.state,
      currentTask: task?.id ?? null,
      recentActions: result?.actions ?? [],
      statedConfidence: result?.confidence ?? 0,
      nextIntent: result?.nextIntent ?? "idle",
      blockers: result?.blockers ?? [],
    };

    // Verify stated confidence if we have a claim
    if (result?.completionClaim) {
      const verification = await this.strawberry.verify(
        result.completionClaim,
        result.evidence,
      );
      heartbeat.verifiedConfidence = verification.confidence;
    }

    this.events.emit({
      type: "worker.heartbeat",
      source: this.config.id,
      payload: heartbeat,
    });
  }
}
```

---

### 6. Overseer (Supervisor)

Watches workers, detects problems, intervenes when needed.

```typescript
// agents/overseer.ts

interface OverseerConfig {
  maxConsecutiveFailures: number; // Before intervention
  heartbeatTimeout: number; // ms before worker considered dead
  spinDetectionWindow: number; // Iterations to check for spinning
  confidenceDropThreshold: number; // Alert when confidence drops this much
}

class Overseer {
  private workerStates: Map<string, WorkerState[]> = new Map();

  constructor(
    private config: OverseerConfig,
    private blackboard: Blackboard,
    private memory: EpisodicMemory,
    private events: EventStream,
    private strawberry: StrawberryGate,
  ) {
    // Subscribe to worker heartbeats
    this.events.subscribe(["worker.heartbeat"], this.onHeartbeat.bind(this));
    this.events.subscribe(["worker.spawned"], this.onWorkerSpawned.bind(this));
  }

  private async onHeartbeat(event: Event): Promise<void> {
    const heartbeat = event.payload as Heartbeat;

    // Track state history
    const history = this.workerStates.get(heartbeat.workerId) ?? [];
    history.push(heartbeat.state);
    if (history.length > this.config.spinDetectionWindow) {
      history.shift();
    }
    this.workerStates.set(heartbeat.workerId, history);

    // Check for problems
    await this.checkForSpinning(heartbeat, history);
    await this.checkConfidenceGap(heartbeat);
    await this.checkForStuck(heartbeat);
  }

  private async checkForSpinning(
    heartbeat: Heartbeat,
    history: WorkerState[],
  ): Promise<void> {
    // Detect if worker is doing the same thing repeatedly
    if (history.length < this.config.spinDetectionWindow) return;

    const recentActions = history.flatMap((h) => h.recentActions ?? []);
    const uniqueActions = new Set(recentActions);

    if (uniqueActions.size < recentActions.length * 0.3) {
      // Worker is repeating actions — likely spinning
      await this.intervene(heartbeat.workerId, "spinning", {
        message: "Detected repetitive actions, may be stuck in a loop",
        suggestion:
          "Try a different approach or break task into smaller pieces",
      });
    }
  }

  private async checkConfidenceGap(heartbeat: Heartbeat): Promise<void> {
    if (heartbeat.verifiedConfidence === undefined) return;

    const gap = heartbeat.statedConfidence - heartbeat.verifiedConfidence;

    if (gap > this.config.confidenceDropThreshold) {
      // Worker is overconfident
      await this.intervene(heartbeat.workerId, "overconfident", {
        message: `Stated confidence ${heartbeat.statedConfidence} but verified at ${heartbeat.verifiedConfidence}`,
        suggestion: "Gather more evidence before claiming completion",
      });
    }
  }

  private async checkForStuck(heartbeat: Heartbeat): Promise<void> {
    if (
      heartbeat.state.consecutiveFailures >= this.config.maxConsecutiveFailures
    ) {
      await this.intervene(heartbeat.workerId, "stuck", {
        message: `${heartbeat.state.consecutiveFailures} consecutive failures`,
        suggestion: "Consider breaking task down or seeking different approach",
      });
    }
  }

  private async intervene(
    workerId: string,
    reason: string,
    details: { message: string; suggestion: string },
  ): Promise<void> {
    this.events.emit({
      type: "overseer.intervention",
      source: "overseer",
      payload: { workerId, reason, ...details },
    });

    // Record intervention in episodic memory
    await this.memory.store({
      type: "failure",
      content: `Worker ${workerId} intervention: ${reason}. ${details.message}`,
      evidence: [],
      tags: ["intervention", reason],
      relatedTasks: [],
    });

    // Could also: kill worker, reassign task, spawn helper, etc.
  }

  // Proactive task management
  async rebalanceTasks(): Promise<void> {
    const stuck = this.blackboard.getBlocked();

    for (const task of stuck) {
      // Query memory for similar past blockages
      const similar = await this.memory.query({
        type: ["failure"],
        semantic: task.blockedBy,
        limit: 5,
      });

      if (similar.length > 0) {
        // We've seen this before — add note with past solutions
        this.blackboard.addNote(task.id, {
          author: "overseer",
          content: `Similar blockages in past: ${similar.map((s) => s.content).join("; ")}`,
          verified: true,
          confidence: 0.8,
        });
      }
    }
  }
}
```

---

### 7. Dreamer (Memory Consolidation)

Periodic process that compresses, prunes, and connects memories.

```typescript
// agents/dreamer.ts

interface DreamCycleConfig {
  triggerAfterIterations: number; // Run dream after N worker iterations
  pruneThreshold: {
    age: number; // ms
    confidence: number; // min confidence to keep
    accessCount: number; // min accesses to keep
  };
  summarizeThreshold: number; // Consolidate when this many similar memories
}

class Dreamer {
  private iterationCount = 0;

  constructor(
    private config: DreamCycleConfig,
    private memory: EpisodicMemory,
    private events: EventStream,
    private strawberry: StrawberryGate,
  ) {
    this.events.subscribe(["task.completed"], () => {
      this.iterationCount++;
      if (this.iterationCount >= this.config.triggerAfterIterations) {
        this.dream();
        this.iterationCount = 0;
      }
    });
  }

  async dream(): Promise<void> {
    this.events.emit({ type: "dream.started", source: "dreamer", payload: {} });

    const report = {
      pruned: 0,
      consolidated: 0,
      revalidated: 0,
      questionsRaised: [] as string[],
    };

    // 1. Prune low-value memories
    report.pruned = await this.prune();

    // 2. Consolidate similar memories
    report.consolidated = await this.consolidate();

    // 3. Revalidate old high-confidence memories
    report.revalidated = await this.revalidate();

    // 4. Identify patterns and raise questions
    report.questionsRaised = await this.findPatterns();

    this.events.emit({
      type: "dream.completed",
      source: "dreamer",
      payload: report,
    });
  }

  private async prune(): Promise<number> {
    const pruned = await this.memory.prune({
      olderThan: Date.now() - this.config.pruneThreshold.age,
      belowConfidence: this.config.pruneThreshold.confidence,
      belowAccessCount: this.config.pruneThreshold.accessCount,
    });

    // Emit events for each pruned memory
    for (const m of pruned) {
      this.events.emit({
        type: "memory.pruned",
        source: "dreamer",
        payload: { memoryId: m.id, reason: "dream_cycle_cleanup" },
      });
    }

    return pruned.length;
  }

  private async consolidate(): Promise<number> {
    // Find clusters of similar memories
    const allMemories = await this.memory.query({ limit: 1000 });
    const clusters = this.clusterBySimilarity(allMemories);

    let consolidated = 0;

    for (const cluster of clusters) {
      if (cluster.length >= this.config.summarizeThreshold) {
        // Summarize cluster into single memory
        const summary = await this.memory.summarize(cluster);

        // Verify summary through Strawberry
        const verification = await this.strawberry.verifyMemory(summary);

        if (verification.verified) {
          // Remove originals, keep summary
          for (const m of cluster) {
            await this.memory.prune({ ids: [m.id] });
          }
          consolidated += cluster.length - 1;
        }
      }
    }

    return consolidated;
  }

  private async revalidate(): Promise<number> {
    // Check if old "facts" are still supported
    const oldHighConfidence = await this.memory.query({
      minConfidence: 0.9,
      olderThan: Date.now() - 7 * 24 * 60 * 60 * 1000, // 7 days
    });

    let revalidated = 0;

    for (const m of oldHighConfidence) {
      const verification = await this.strawberry.verify(m.content, m.evidence);

      if (verification.confidence < m.confidence - 0.2) {
        // Confidence has degraded — update or prune
        if (verification.confidence < this.config.pruneThreshold.confidence) {
          await this.memory.prune({ ids: [m.id] });
        } else {
          // Update with new confidence
          await this.memory.update(m.id, {
            confidence: verification.confidence,
          });
        }
        revalidated++;
      }
    }

    return revalidated;
  }

  private async findPatterns(): Promise<string[]> {
    const questions: string[] = [];

    // Look for recurring failures
    const failures = await this.memory.query({ type: ["failure"], limit: 100 });
    const failurePatterns = this.findRecurringPatterns(failures);

    for (const pattern of failurePatterns) {
      const question = `Recurring failure pattern: "${pattern}". Should we address this systematically?`;

      await this.memory.store({
        type: "question",
        content: question,
        evidence: failures
          .filter((f) => f.content.includes(pattern))
          .map((f) => f.id),
        tags: ["pattern", "needs_attention"],
        relatedTasks: [],
      });

      questions.push(question);
    }

    return questions;
  }

  private clusterBySimilarity(memories: Memory[]): Memory[][] {
    // Simple clustering by tags + semantic similarity
    // In production, use embeddings
    const clusters: Map<string, Memory[]> = new Map();

    for (const m of memories) {
      const key = m.tags.sort().join(",");
      const cluster = clusters.get(key) ?? [];
      cluster.push(m);
      clusters.set(key, cluster);
    }

    return Array.from(clusters.values());
  }

  private findRecurringPatterns(memories: Memory[]): string[] {
    // Simple pattern detection — in production use NLP
    const words = memories.flatMap((m) => m.content.toLowerCase().split(/\s+/));
    const counts = new Map<string, number>();

    for (const word of words) {
      if (word.length > 5) {
        counts.set(word, (counts.get(word) ?? 0) + 1);
      }
    }

    return Array.from(counts.entries())
      .filter(([, count]) => count >= 3)
      .map(([word]) => word);
  }
}
```

---

### 8. Dashboard (Human Interface)

Real-time view of system state for humans.

```typescript
// ui/dashboard.ts

interface DashboardState {
  workers: WorkerView[];
  tasks: TaskView[];
  recentEvents: Event[];
  memoryStats: MemoryStats;
  alerts: Alert[];
}

interface WorkerView {
  id: string;
  status: string;
  currentTask: string | null;
  confidence: {
    stated: number;
    verified: number;
  };
  iteration: number;
  health: "healthy" | "degraded" | "critical";
}

interface TaskView {
  id: string;
  title: string;
  status: string;
  assignee: string | null;
  blockers: string[];
  progress: number; // 0-100
}

interface MemoryStats {
  totalMemories: number;
  byType: Record<MemoryType, number>;
  averageConfidence: number;
  lastDreamCycle: number;
  prunedInLastCycle: number;
}

interface Alert {
  severity: "info" | "warning" | "critical";
  source: string;
  message: string;
  timestamp: number;
  acknowledged: boolean;
}

class Dashboard {
  constructor(private events: EventStream) {
    // Subscribe to all events and maintain state
    this.events.subscribe(
      [
        "worker.heartbeat",
        "worker.spawned",
        "worker.died",
        "task.created",
        "task.completed",
        "task.blocked",
        "overseer.intervention",
        "dream.completed",
      ],
      this.onEvent.bind(this),
    );
  }

  private onEvent(event: Event): void {
    // Update internal state
    this.updateState(event);

    // Check for alerts
    if (event.type === "overseer.intervention") {
      this.addAlert({
        severity: "warning",
        source: event.payload.workerId,
        message: event.payload.message,
        timestamp: event.timestamp,
        acknowledged: false,
      });
    }

    // Broadcast to connected clients
    this.broadcast(this.getState());
  }

  getState(): DashboardState {
    return {
      workers: this.getWorkerViews(),
      tasks: this.getTaskViews(),
      recentEvents: this.events.query({ limit: 50 }),
      memoryStats: this.getMemoryStats(),
      alerts: this.alerts.filter((a) => !a.acknowledged),
    };
  }

  // Terminal-based rendering for CLI
  render(): string {
    const state = this.getState();

    return `
╔══════════════════════════════════════════════════════════════════╗
║                       CONSTELLATION                               ║
╠══════════════════════════════════════════════════════════════════╣
║ WORKERS                                                          ║
║ ${state.workers
      .map((w) =>
        `  ${w.health === "healthy" ? "●" : w.health === "degraded" ? "◐" : "○"} ${w.id.padEnd(12)} ${w.status.padEnd(10)} conf: ${w.confidence.verified?.toFixed(2) ?? "?"}`.padEnd(
          64,
        ),
      )
      .join("\n║ ")}
╠══════════════════════════════════════════════════════════════════╣
║ TASKS                                                            ║
║ ${state.tasks
      .slice(0, 5)
      .map((t) =>
        `  [${t.status.charAt(0).toUpperCase()}] ${t.title.slice(0, 40).padEnd(40)} ${t.assignee ?? "unassigned"}`.padEnd(
          64,
        ),
      )
      .join("\n║ ")}
╠══════════════════════════════════════════════════════════════════╣
║ MEMORY: ${state.memoryStats.totalMemories} items, avg conf: ${state.memoryStats.averageConfidence.toFixed(2)}
║ ALERTS: ${state.alerts.length} active
╚══════════════════════════════════════════════════════════════════╝
    `.trim();
  }
}
```

---

## Wiring It Together

```typescript
// constellation.ts

interface ConstellationConfig {
  maxWorkers: number;
  workerConfig: WorkerConfig;
  overseerConfig: OverseerConfig;
  dreamerConfig: DreamCycleConfig;
  strawberryThreshold: number;
}

class Constellation {
  private events: EventStream;
  private blackboard: Blackboard;
  private memory: EpisodicMemory;
  private strawberry: StrawberryGate;
  private overseer: Overseer;
  private dreamer: Dreamer;
  private workers: Worker[] = [];
  private dashboard: Dashboard;

  constructor(private config: ConstellationConfig) {
    // Initialize core infrastructure
    this.events = new EventStreamImpl();
    this.blackboard = new BlackboardImpl(this.events);
    this.strawberry = new StrawberryGateImpl(config.strawberryThreshold);
    this.memory = new EpisodicMemoryImpl(this.events, this.strawberry);

    // Initialize agents
    this.overseer = new Overseer(
      config.overseerConfig,
      this.blackboard,
      this.memory,
      this.events,
      this.strawberry,
    );

    this.dreamer = new Dreamer(
      config.dreamerConfig,
      this.memory,
      this.events,
      this.strawberry,
    );

    // Initialize dashboard
    this.dashboard = new Dashboard(this.events);
  }

  async start(initialTasks: TaskInput[]): Promise<void> {
    // Load initial tasks
    for (const task of initialTasks) {
      this.blackboard.createTask(task);
    }

    // Spawn workers
    for (let i = 0; i < this.config.maxWorkers; i++) {
      const worker = new Worker(
        { ...this.config.workerConfig, id: `worker-${i}` },
        this.blackboard,
        this.memory,
        this.events,
        this.strawberry,
      );
      this.workers.push(worker);
      worker.run(); // Don't await — runs in background
    }

    // Start dashboard
    this.dashboard.startServer();

    // Wait for completion
    await this.waitForCompletion();
  }

  private async waitForCompletion(): Promise<void> {
    return new Promise((resolve) => {
      this.events.subscribe(["task.completed", "task.failed"], () => {
        const remaining =
          this.blackboard.getReady().length +
          this.blackboard.getByStatus("claimed").length;

        if (remaining === 0) {
          resolve();
        }
      });
    });
  }

  // CLI entry point
  static async run(taskFile: string): Promise<void> {
    const tasks = JSON.parse(await fs.readFile(taskFile, "utf-8"));

    const constellation = new Constellation({
      maxWorkers: 3,
      workerConfig: {
        maxIterations: 100,
        iterationTimeout: 300000,
        contextBudget: 180000,
      },
      overseerConfig: {
        maxConsecutiveFailures: 3,
        heartbeatTimeout: 60000,
        spinDetectionWindow: 5,
        confidenceDropThreshold: 0.3,
      },
      dreamerConfig: {
        triggerAfterIterations: 10,
        pruneThreshold: {
          age: 7 * 24 * 60 * 60 * 1000,
          confidence: 0.5,
          accessCount: 2,
        },
        summarizeThreshold: 5,
      },
      strawberryThreshold: 0.5,
    });

    await constellation.start(tasks);
  }
}
```

---

## File Structure

```
constellation/
├── core/
│   ├── events.ts          # Event stream implementation
│   ├── blackboard.ts      # Task graph (Beads-inspired)
│   ├── memory.ts          # Episodic memory
│   └── strawberry.ts      # Hallucination gate
├── agents/
│   ├── worker.ts          # Ralph-loop workers
│   ├── overseer.ts        # Supervisor agent
│   └── dreamer.ts         # Memory consolidation
├── ui/
│   └── dashboard.ts       # Human interface
├── storage/
│   ├── sqlite.ts          # SQLite backend
│   └── jsonl.ts           # File-based backend
├── cli/
│   └── commands.ts        # CLI commands
├── constellation.ts       # Main orchestrator
└── index.ts               # Entry point
```

---

## Usage

```bash
# Initialize a project
constellation init --name "my-project"

# Add tasks (Beads-style)
constellation task add "Implement auth" --deps "bd-setup"
constellation task add "Add tests" --deps "bd-auth"

# Run with observability
constellation run --dashboard --workers 3

# Check status
constellation status

# Query memory
constellation memory query "auth" --type insight

# Trigger dream cycle manually
constellation dream
```

---

## Missing Components (Critical Gaps)

### 9. Planner (Task Decomposition)

**The gap**: Current design assumes tasks exist. But who breaks "build auth system" into subtasks?

```typescript
// agents/planner.ts

interface PlannerConfig {
  maxTaskDepth: number; // How deep to decompose
  minTaskGranularity: string; // "function" | "file" | "feature"
  planningModel: string; // Could use cheaper model for planning
}

interface Plan {
  goal: string;
  tasks: TaskInput[];
  dependencies: Map<string, string[]>;
  estimatedComplexity: number;
  assumptions: string[]; // Things planner assumed — need verification
  questions: string[]; // Things planner couldn't decide
}

class Planner {
  constructor(
    private config: PlannerConfig,
    private memory: EpisodicMemory,
    private modelGateway: ModelGateway,
    private events: EventStream,
  ) {}

  async plan(goal: string, context: ProjectContext): Promise<Plan> {
    // 1. Query memory for similar past goals
    const similarGoals = await this.memory.query({
      semantic: goal,
      type: ["decision", "insight"],
      limit: 10,
    });

    // 2. Analyze codebase structure
    const codebaseContext = await this.analyzeCodebase(context);

    // 3. Generate initial plan
    const rawPlan = await this.modelGateway.complete({
      prompt: this.buildPlanningPrompt(goal, similarGoals, codebaseContext),
      model: this.config.planningModel,
    });

    // 4. Validate plan coherence
    const validated = await this.validatePlan(rawPlan);

    // 5. Check for circular dependencies
    this.detectCycles(validated.dependencies);

    // 6. Store planning decisions in memory
    await this.memory.store({
      type: "decision",
      content: `Planned "${goal}" as ${validated.tasks.length} tasks`,
      evidence: [goal],
      tags: ["planning"],
      relatedTasks: validated.tasks.map((t) => t.id),
    });

    return validated;
  }

  async replan(
    originalPlan: Plan,
    failedTask: Task,
    reason: string,
  ): Promise<Plan> {
    // Adaptive replanning when things go wrong
    const newPlan = await this.plan(
      `Recover from: ${reason}. Original goal: ${originalPlan.goal}`,
      { failedTask, originalPlan },
    );

    this.events.emit({
      type: "plan.revised",
      source: "planner",
      payload: { original: originalPlan, revised: newPlan, reason },
    });

    return newPlan;
  }

  private detectCycles(deps: Map<string, string[]>): void {
    // Topological sort to detect cycles
    const visited = new Set<string>();
    const recursionStack = new Set<string>();

    const dfs = (node: string): boolean => {
      visited.add(node);
      recursionStack.add(node);

      for (const dep of deps.get(node) ?? []) {
        if (!visited.has(dep) && dfs(dep)) return true;
        if (recursionStack.has(dep)) {
          throw new Error(`Circular dependency detected: ${node} -> ${dep}`);
        }
      }

      recursionStack.delete(node);
      return false;
    };

    for (const node of deps.keys()) {
      if (!visited.has(node)) dfs(node);
    }
  }
}
```

---

### 10. Model Gateway (LLM Interface)

**The gap**: Workers need to call Claude, but there's no abstraction for it.

```typescript
// core/model-gateway.ts

interface ModelConfig {
  provider: "anthropic" | "openai" | "local";
  model: string;
  maxTokens: number;
  temperature: number;
  rateLimitRPM: number;
  costPerInputToken: number;
  costPerOutputToken: number;
}

interface CompletionRequest {
  prompt: string;
  model?: string;
  maxTokens?: number;
  temperature?: number;
  tools?: Tool[];
  stopSequences?: string[];
}

interface CompletionResult {
  content: string;
  toolCalls?: ToolCall[];
  usage: {
    inputTokens: number;
    outputTokens: number;
    cost: number;
  };
  latency: number;
  model: string;
}

interface ModelGateway {
  complete(request: CompletionRequest): Promise<CompletionResult>;
  stream(request: CompletionRequest): AsyncIterable<string>;

  // Cost & usage tracking
  getUsage(): UsageStats;
  setBudget(maxCost: number): void;
  getRemainingBudget(): number;

  // Rate limiting
  getQueueDepth(): number;
  waitForCapacity(): Promise<void>;
}

class ModelGatewayImpl implements ModelGateway {
  private queue: CompletionRequest[] = [];
  private usage: UsageStats = { totalCost: 0, totalTokens: 0, calls: 0 };
  private budget: number = Infinity;

  constructor(
    private configs: Map<string, ModelConfig>,
    private events: EventStream,
  ) {}

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    // Check budget
    if (this.usage.totalCost >= this.budget) {
      throw new Error("Budget exhausted");
    }

    // Rate limiting
    await this.waitForCapacity();

    const config = this.configs.get(request.model ?? "default")!;
    const start = Date.now();

    // Actual API call
    const response = await this.callProvider(config, request);

    const result: CompletionResult = {
      content: response.content,
      toolCalls: response.toolCalls,
      usage: {
        inputTokens: response.inputTokens,
        outputTokens: response.outputTokens,
        cost:
          response.inputTokens * config.costPerInputToken +
          response.outputTokens * config.costPerOutputToken,
      },
      latency: Date.now() - start,
      model: config.model,
    };

    // Track usage
    this.usage.totalCost += result.usage.cost;
    this.usage.totalTokens +=
      result.usage.inputTokens + result.usage.outputTokens;
    this.usage.calls++;

    this.events.emit({
      type: "model.completed",
      source: "model-gateway",
      payload: {
        model: config.model,
        tokens: result.usage.inputTokens + result.usage.outputTokens,
        cost: result.usage.cost,
        latency: result.latency,
      },
    });

    return result;
  }
}
```

---

### 11. Tool Registry (Execution Capabilities)

**The gap**: Workers need to actually DO things — edit files, run commands, search code.

```typescript
// core/tools.ts

interface Tool {
  name: string;
  description: string;
  parameters: JSONSchema;
  dangerous: boolean; // Requires human approval?
  reversible: boolean; // Can be rolled back?
  execute: (params: unknown) => Promise<ToolResult>;
}

interface ToolResult {
  success: boolean;
  output: unknown;
  sideEffects?: SideEffect[]; // What changed?
  rollback?: () => Promise<void>;
}

interface SideEffect {
  type:
    | "file_created"
    | "file_modified"
    | "file_deleted"
    | "command_run"
    | "api_call";
  target: string;
  before?: string; // For rollback
  after?: string;
}

interface ToolRegistry {
  register(tool: Tool): void;
  get(name: string): Tool | null;
  list(): Tool[];
  execute(
    name: string,
    params: unknown,
    context: ExecutionContext,
  ): Promise<ToolResult>;
}

// Built-in tools
const BUILTIN_TOOLS: Tool[] = [
  {
    name: "read_file",
    description: "Read contents of a file",
    parameters: { type: "object", properties: { path: { type: "string" } } },
    dangerous: false,
    reversible: true,
    execute: async ({ path }) => {
      const content = await fs.readFile(path, "utf-8");
      return { success: true, output: content };
    },
  },
  {
    name: "write_file",
    description: "Write contents to a file",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string" },
      },
    },
    dangerous: true,
    reversible: true,
    execute: async ({ path, content }) => {
      const before = await fs.readFile(path, "utf-8").catch(() => null);
      await fs.writeFile(path, content);
      return {
        success: true,
        output: `Wrote ${content.length} bytes`,
        sideEffects: [
          {
            type: before ? "file_modified" : "file_created",
            target: path,
            before,
            after: content,
          },
        ],
        rollback: async () => {
          if (before) await fs.writeFile(path, before);
          else await fs.unlink(path);
        },
      };
    },
  },
  {
    name: "run_command",
    description: "Execute a shell command",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string" },
        cwd: { type: "string" },
        timeout: { type: "number" },
      },
    },
    dangerous: true,
    reversible: false,
    execute: async ({ command, cwd, timeout = 30000 }) => {
      const result = await exec(command, { cwd, timeout });
      return {
        success: result.exitCode === 0,
        output: {
          stdout: result.stdout,
          stderr: result.stderr,
          exitCode: result.exitCode,
        },
        sideEffects: [{ type: "command_run", target: command }],
      };
    },
  },
  {
    name: "search_code",
    description: "Search for patterns in codebase",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        glob: { type: "string" },
      },
    },
    dangerous: false,
    reversible: true,
    execute: async ({ pattern, glob }) => {
      const results = await grep(pattern, { glob });
      return { success: true, output: results };
    },
  },
];
```

---

### 12. Context Builder (Smart Context Assembly)

**The gap**: GSD's insight is fresh context per iteration, but HOW do we build it?

```typescript
// core/context-builder.ts

interface ContextBuilderConfig {
  maxTokens: number;
  reservedForOutput: number;
  prioritization: "recency" | "relevance" | "hybrid";
}

interface ContextSection {
  name: string;
  content: string;
  priority: number; // Higher = more important to include
  compressible: boolean; // Can be summarized if space tight
  tokens: number;
}

class ContextBuilder {
  constructor(
    private config: ContextBuilderConfig,
    private memory: EpisodicMemory,
    private tokenizer: Tokenizer,
  ) {}

  async buildContext(task: Task, worker: Worker): Promise<string> {
    const budget = this.config.maxTokens - this.config.reservedForOutput;
    const sections: ContextSection[] = [];

    // 1. Task definition (always included, highest priority)
    sections.push({
      name: "task",
      content: this.formatTask(task),
      priority: 100,
      compressible: false,
      tokens: this.tokenizer.count(this.formatTask(task)),
    });

    // 2. Relevant files (from task artifacts + dependencies)
    const files = await this.gatherRelevantFiles(task);
    for (const file of files) {
      sections.push({
        name: `file:${file.path}`,
        content: file.content,
        priority: file.relevance * 80,
        compressible: true,
        tokens: this.tokenizer.count(file.content),
      });
    }

    // 3. Episodic memories
    const memories = await this.memory.query({
      semantic: task.description,
      minConfidence: 0.6,
      limit: 20,
    });
    sections.push({
      name: "memories",
      content: this.formatMemories(memories),
      priority: 60,
      compressible: true,
      tokens: this.tokenizer.count(this.formatMemories(memories)),
    });

    // 4. Previous attempts on this task
    if (task.notes.length > 0) {
      sections.push({
        name: "attempts",
        content: this.formatAttempts(task.notes),
        priority: 90, // High priority — don't repeat mistakes
        compressible: false,
        tokens: this.tokenizer.count(this.formatAttempts(task.notes)),
      });
    }

    // 5. Fit to budget
    const fitted = this.fitToBudget(sections, budget);

    // 6. Assemble final context
    return this.assemble(fitted);
  }

  private fitToBudget(
    sections: ContextSection[],
    budget: number,
  ): ContextSection[] {
    // Sort by priority
    const sorted = [...sections].sort((a, b) => b.priority - a.priority);

    let used = 0;
    const included: ContextSection[] = [];

    for (const section of sorted) {
      if (used + section.tokens <= budget) {
        included.push(section);
        used += section.tokens;
      } else if (section.compressible) {
        // Try to compress
        const compressed = this.compress(section, budget - used);
        if (compressed.tokens > 0) {
          included.push(compressed);
          used += compressed.tokens;
        }
      }
      // Non-compressible sections that don't fit are dropped
    }

    return included;
  }

  private compress(section: ContextSection, maxTokens: number): ContextSection {
    // Use LLM to summarize if too long
    // For now, truncate
    const truncated = this.tokenizer.truncate(section.content, maxTokens);
    return {
      ...section,
      content: truncated + "\n[... truncated ...]",
      tokens: maxTokens,
    };
  }
}
```

---

### 13. Human Gateway (Human-in-the-Loop)

**The gap**: When should the system involve a human?

```typescript
// core/human-gateway.ts

type HumanRequestType =
  | "approval" // "Can I delete this file?"
  | "question" // "Which auth provider should I use?"
  | "escalation" // "I'm stuck, need human help"
  | "review" // "Please review this before I commit"
  | "decision"; // "Multiple valid approaches, you pick"

interface HumanRequest {
  id: string;
  type: HumanRequestType;
  from: string; // Worker or agent ID
  title: string;
  description: string;
  options?: string[]; // For decisions
  artifacts?: Artifact[]; // Files to review
  timeout?: number; // Auto-reject after timeout
  defaultAction?: string; // What to do on timeout
}

interface HumanResponse {
  requestId: string;
  action: "approve" | "reject" | "answer" | "defer";
  answer?: string;
  selectedOption?: number;
  feedback?: string;
}

interface HumanGateway {
  request(req: Omit<HumanRequest, "id">): Promise<HumanResponse>;
  getPending(): HumanRequest[];
  respond(requestId: string, response: HumanResponse): void;

  // Configuration
  setAutoApprove(patterns: string[]): void; // Auto-approve matching requests
  setEscalationThreshold(failures: number): void;
}

class HumanGatewayImpl implements HumanGateway {
  private pending: Map<string, HumanRequest> = new Map();
  private resolvers: Map<string, (r: HumanResponse) => void> = new Map();
  private autoApprovePatterns: RegExp[] = [];

  constructor(
    private events: EventStream,
    private dashboard: Dashboard,
  ) {}

  async request(req: Omit<HumanRequest, "id">): Promise<HumanResponse> {
    const id = crypto.randomUUID();
    const request: HumanRequest = { ...req, id };

    // Check auto-approve patterns
    if (req.type === "approval" && this.shouldAutoApprove(request)) {
      this.events.emit({
        type: "human.auto_approved",
        source: "human-gateway",
        payload: { requestId: id, pattern: "matched" },
      });
      return { requestId: id, action: "approve" };
    }

    // Store and notify
    this.pending.set(id, request);
    this.events.emit({
      type: "human.request",
      source: "human-gateway",
      payload: request,
    });

    // Notify dashboard
    this.dashboard.addHumanRequest(request);

    // Wait for response or timeout
    return new Promise((resolve) => {
      this.resolvers.set(id, resolve);

      if (request.timeout) {
        setTimeout(() => {
          if (this.pending.has(id)) {
            this.pending.delete(id);
            this.resolvers.delete(id);
            resolve({
              requestId: id,
              action:
                request.defaultAction === "approve" ? "approve" : "reject",
              feedback: "Timed out",
            });
          }
        }, request.timeout);
      }
    });
  }

  respond(requestId: string, response: HumanResponse): void {
    const resolver = this.resolvers.get(requestId);
    if (resolver) {
      this.pending.delete(requestId);
      this.resolvers.delete(requestId);

      this.events.emit({
        type: "human.response",
        source: "human-gateway",
        payload: response,
      });

      resolver(response);
    }
  }
}
```

---

### 14. Checkpoint Manager (Recovery & Rollback)

**The gap**: What if the system crashes? How do we resume?

```typescript
// core/checkpoint.ts

interface Checkpoint {
  id: string;
  timestamp: number;
  eventStreamPosition: number; // Can replay from here
  blackboardSnapshot: Task[];
  memorySnapshot: Memory[];
  workerStates: Map<string, WorkerState>;
  gitCommit?: string; // Git SHA at checkpoint time
}

interface CheckpointManager {
  // Create checkpoints
  create(label?: string): Promise<Checkpoint>;
  createOnEvent(eventTypes: EventType[]): void; // Auto-checkpoint

  // Recovery
  list(): Checkpoint[];
  restore(checkpointId: string): Promise<void>;
  rollbackTo(checkpointId: string): Promise<void>;

  // Cleanup
  prune(keepLast: number): void;
}

class CheckpointManagerImpl implements CheckpointManager {
  private checkpoints: Checkpoint[] = [];
  private autoCheckpointEvents: Set<EventType> = new Set();

  constructor(
    private events: EventStream,
    private blackboard: Blackboard,
    private memory: EpisodicMemory,
    private storage: Storage,
  ) {
    // Subscribe to all events for potential auto-checkpoint
    this.events.subscribe(["*"], (event) => {
      if (this.autoCheckpointEvents.has(event.type)) {
        this.create(`auto:${event.type}`);
      }
    });
  }

  async create(label?: string): Promise<Checkpoint> {
    const checkpoint: Checkpoint = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      eventStreamPosition: this.events.getPosition(),
      blackboardSnapshot: await this.blackboard.export(),
      memorySnapshot: await this.memory.export(),
      workerStates: this.getWorkerStates(),
      gitCommit: await this.getCurrentGitCommit(),
    };

    await this.storage.saveCheckpoint(checkpoint);
    this.checkpoints.push(checkpoint);

    this.events.emit({
      type: "checkpoint.created",
      source: "checkpoint-manager",
      payload: { id: checkpoint.id, label },
    });

    return checkpoint;
  }

  async restore(checkpointId: string): Promise<void> {
    const checkpoint = this.checkpoints.find((c) => c.id === checkpointId);
    if (!checkpoint) throw new Error(`Checkpoint not found: ${checkpointId}`);

    // Stop all workers
    await this.stopAllWorkers();

    // Restore state
    await this.blackboard.import(checkpoint.blackboardSnapshot);
    await this.memory.import(checkpoint.memorySnapshot);

    // Optionally restore git state
    if (checkpoint.gitCommit) {
      await this.restoreGitState(checkpoint.gitCommit);
    }

    // Replay events from checkpoint position
    await this.events.replayFrom(checkpoint.eventStreamPosition);

    this.events.emit({
      type: "checkpoint.restored",
      source: "checkpoint-manager",
      payload: { id: checkpointId },
    });
  }

  async rollbackTo(checkpointId: string): Promise<void> {
    const checkpoint = this.checkpoints.find((c) => c.id === checkpointId);
    if (!checkpoint) throw new Error(`Checkpoint not found: ${checkpointId}`);

    // Collect all file changes since checkpoint
    const changes = await this.getChangesSince(checkpoint);

    // Revert each change
    for (const change of changes) {
      if (change.rollback) {
        await change.rollback();
      }
    }

    // Git reset if needed
    if (checkpoint.gitCommit) {
      await exec(`git reset --hard ${checkpoint.gitCommit}`);
    }

    await this.restore(checkpointId);
  }
}
```

---

### 15. Semantic Index (Vector Search for Memory)

**The gap**: Memory has `semantic` queries but no implementation.

```typescript
// core/semantic-index.ts

interface Embedding {
  id: string;
  vector: number[];
  metadata: {
    type: "memory" | "file" | "task";
    sourceId: string;
    content: string;
  };
}

interface SemanticIndex {
  // Indexing
  index(content: string, metadata: Embedding["metadata"]): Promise<string>;
  indexBatch(
    items: Array<{ content: string; metadata: Embedding["metadata"] }>,
  ): Promise<string[]>;
  remove(id: string): void;

  // Search
  search(
    query: string,
    opts?: { limit?: number; filter?: (e: Embedding) => boolean },
  ): Promise<SearchResult[]>;
  similar(id: string, limit?: number): Promise<SearchResult[]>;

  // Maintenance
  rebuild(): Promise<void>;
  getStats(): IndexStats;
}

interface SearchResult {
  id: string;
  score: number; // Cosine similarity
  metadata: Embedding["metadata"];
}

class SemanticIndexImpl implements SemanticIndex {
  private embeddings: Map<string, Embedding> = new Map();

  constructor(
    private embeddingModel: EmbeddingModel,
    private storage: Storage,
  ) {}

  async index(
    content: string,
    metadata: Embedding["metadata"],
  ): Promise<string> {
    const id = crypto.randomUUID();
    const vector = await this.embeddingModel.embed(content);

    const embedding: Embedding = { id, vector, metadata };
    this.embeddings.set(id, embedding);
    await this.storage.saveEmbedding(embedding);

    return id;
  }

  async search(
    query: string,
    opts: { limit?: number; filter?: (e: Embedding) => boolean } = {},
  ): Promise<SearchResult[]> {
    const queryVector = await this.embeddingModel.embed(query);
    const limit = opts.limit ?? 10;

    const results: SearchResult[] = [];

    for (const embedding of this.embeddings.values()) {
      if (opts.filter && !opts.filter(embedding)) continue;

      const score = this.cosineSimilarity(queryVector, embedding.vector);
      results.push({ id: embedding.id, score, metadata: embedding.metadata });
    }

    return results.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  private cosineSimilarity(a: number[], b: number[]): number {
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    for (let i = 0; i < a.length; i++) {
      dotProduct += a[i] * b[i];
      normA += a[i] * a[i];
      normB += b[i] * b[i];
    }

    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
  }
}
```

---

### 16. VCS Adapter (Git Integration)

**The gap**: Commits, branches, PRs are mentioned but not designed.

```typescript
// adapters/vcs.ts

interface VCSAdapter {
  // Status
  getStatus(): Promise<VCSStatus>;
  getDiff(ref?: string): Promise<FileDiff[]>;
  getHistory(limit?: number): Promise<Commit[]>;

  // Branching
  getCurrentBranch(): Promise<string>;
  createBranch(name: string): Promise<void>;
  switchBranch(name: string): Promise<void>;
  mergeBranch(source: string, target: string): Promise<MergeResult>;

  // Commits
  stage(files: string[]): Promise<void>;
  commit(message: string, options?: CommitOptions): Promise<Commit>;
  amend(message?: string): Promise<Commit>;

  // Remote
  push(options?: PushOptions): Promise<void>;
  pull(): Promise<void>;
  createPR(options: PROptions): Promise<PR>;

  // Safety
  stash(): Promise<string>;
  unstash(stashId: string): Promise<void>;
  reset(ref: string, mode: "soft" | "mixed" | "hard"): Promise<void>;
}

interface VCSStatus {
  branch: string;
  ahead: number;
  behind: number;
  staged: string[];
  unstaged: string[];
  untracked: string[];
  conflicts: string[];
}

interface CommitOptions {
  author?: string;
  coAuthors?: string[];
  signoff?: boolean;
  allowEmpty?: boolean;
}

class GitAdapter implements VCSAdapter {
  constructor(
    private workDir: string,
    private events: EventStream,
  ) {}

  async commit(message: string, options: CommitOptions = {}): Promise<Commit> {
    // Build commit message with co-authors
    let fullMessage = message;
    if (options.coAuthors) {
      fullMessage +=
        "\n\n" +
        options.coAuthors.map((a) => `Co-Authored-By: ${a}`).join("\n");
    }

    const result = await exec(`git commit -m ${JSON.stringify(fullMessage)}`, {
      cwd: this.workDir,
    });

    const commit = await this.getLatestCommit();

    this.events.emit({
      type: "vcs.commit",
      source: "git-adapter",
      payload: commit,
    });

    return commit;
  }

  async createPR(options: PROptions): Promise<PR> {
    // Use GitHub CLI
    const result = await exec(
      `gh pr create --title ${JSON.stringify(options.title)} --body ${JSON.stringify(options.body)}`,
      { cwd: this.workDir },
    );

    const prUrl = result.stdout.trim();

    this.events.emit({
      type: "vcs.pr_created",
      source: "git-adapter",
      payload: { url: prUrl, ...options },
    });

    return { url: prUrl, ...options };
  }
}
```

---

### 17. Metrics Collector (Observability Over Time)

**The gap**: Dashboard shows current state, but what about trends?

```typescript
// core/metrics.ts

interface MetricsCollector {
  // Recording
  increment(
    metric: string,
    value?: number,
    tags?: Record<string, string>,
  ): void;
  gauge(metric: string, value: number, tags?: Record<string, string>): void;
  timing(metric: string, ms: number, tags?: Record<string, string>): void;
  histogram(metric: string, value: number, tags?: Record<string, string>): void;

  // Querying
  query(metric: string, opts: QueryOptions): TimeSeries;
  aggregate(
    metric: string,
    aggregation: "sum" | "avg" | "max" | "min" | "p99",
  ): number;

  // Export
  export(format: "prometheus" | "json"): string;
}

interface TimeSeries {
  metric: string;
  points: Array<{ timestamp: number; value: number }>;
}

// Key metrics to track
const CONSTELLATION_METRICS = {
  // Task metrics
  "tasks.created": "counter",
  "tasks.completed": "counter",
  "tasks.failed": "counter",
  "tasks.duration_ms": "histogram",

  // Worker metrics
  "workers.active": "gauge",
  "workers.iterations": "counter",
  "workers.stuck_count": "counter",
  "workers.context_tokens": "histogram",

  // Memory metrics
  "memory.total_items": "gauge",
  "memory.average_confidence": "gauge",
  "memory.queries": "counter",
  "memory.query_latency_ms": "histogram",

  // Model metrics
  "model.calls": "counter",
  "model.tokens_in": "counter",
  "model.tokens_out": "counter",
  "model.cost_usd": "counter",
  "model.latency_ms": "histogram",

  // Strawberry metrics
  "strawberry.verifications": "counter",
  "strawberry.rejections": "counter",
  "strawberry.avg_confidence": "gauge",

  // Human metrics
  "human.requests": "counter",
  "human.approvals": "counter",
  "human.rejections": "counter",
  "human.response_time_ms": "histogram",
};
```

---

### 18. Prompt Library (Versioned Prompts)

**The gap**: Where do the actual prompts live?

```typescript
// core/prompts.ts

interface PromptTemplate {
  id: string;
  version: string;
  name: string;
  description: string;
  template: string; // Handlebars-style template
  variables: PromptVariable[];
  examples?: PromptExample[];
  metrics?: {
    // A/B testing data
    uses: number;
    successRate: number;
    avgTokens: number;
  };
}

interface PromptVariable {
  name: string;
  type: "string" | "array" | "object";
  required: boolean;
  description: string;
}

interface PromptLibrary {
  get(id: string, version?: string): PromptTemplate;
  render(id: string, variables: Record<string, unknown>): string;
  list(): PromptTemplate[];

  // Versioning
  create(template: Omit<PromptTemplate, "id" | "version">): PromptTemplate;
  update(id: string, updates: Partial<PromptTemplate>): PromptTemplate;
  rollback(id: string, version: string): PromptTemplate;

  // Testing
  test(id: string, testCases: PromptTestCase[]): PromptTestResult[];
}

// Core prompts
const CORE_PROMPTS: PromptTemplate[] = [
  {
    id: "worker.iteration",
    version: "1.0.0",
    name: "Worker Iteration",
    description: "Main prompt for worker task execution",
    template: `
You are a skilled software engineer working on a task.

## Current Task
{{task.title}}
{{task.description}}

## Context
{{#each context.files}}
### {{this.path}}
\`\`\`{{this.language}}
{{this.content}}
\`\`\`
{{/each}}

## Relevant History
{{#each context.memories}}
- [{{this.type}}] {{this.content}} (confidence: {{this.confidence}})
{{/each}}

## Previous Attempts
{{#each task.notes}}
- {{this.content}}
{{/each}}

## Instructions
1. Analyze the task and context
2. Plan your approach
3. Execute using available tools
4. Verify your work
5. Report completion with evidence

Available tools: {{tools}}
`,
    variables: [
      {
        name: "task",
        type: "object",
        required: true,
        description: "Task to execute",
      },
      {
        name: "context",
        type: "object",
        required: true,
        description: "Assembled context",
      },
      {
        name: "tools",
        type: "array",
        required: true,
        description: "Available tools",
      },
    ],
  },
  {
    id: "planner.decompose",
    version: "1.0.0",
    name: "Task Decomposition",
    description: "Break down a goal into tasks",
    template: `
You are a technical project planner. Break down this goal into discrete tasks.

## Goal
{{goal}}

## Codebase Context
{{codebaseContext}}

## Past Similar Projects
{{#each similarProjects}}
- {{this.goal}}: {{this.tasks.length}} tasks, {{this.outcome}}
{{/each}}

## Requirements
- Each task should be completable in 1-3 iterations
- Tasks must have clear acceptance criteria
- Identify dependencies between tasks
- Flag any assumptions or questions

Output as JSON:
{
  "tasks": [...],
  "dependencies": {...},
  "assumptions": [...],
  "questions": [...]
}
`,
    variables: [
      {
        name: "goal",
        type: "string",
        required: true,
        description: "High-level goal",
      },
      {
        name: "codebaseContext",
        type: "string",
        required: true,
        description: "Codebase summary",
      },
      {
        name: "similarProjects",
        type: "array",
        required: false,
        description: "Past projects",
      },
    ],
  },
];
```

---

## Updated Architecture Diagram

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                              CONSTELLATION                                    │
│                                                                               │
│  ┌─────────────────────────────────────────────────────────────────────────┐ │
│  │                        EVENT STREAM (Event Sourcing)                     │ │
│  └─────────────────────────────────────────────────────────────────────────┘ │
│       │              │              │              │              │          │
│       ▼              ▼              ▼              ▼              ▼          │
│  ┌─────────┐   ┌─────────┐   ┌─────────┐   ┌─────────┐   ┌─────────┐       │
│  │EPISODIC │   │BLACKBOARD│  │DASHBOARD │   │ METRICS │   │CHECKPOINT│      │
│  │ MEMORY  │   │ (Tasks)  │  │ (Human)  │   │COLLECTOR│   │ MANAGER │       │
│  └────┬────┘   └────┬────┘   └────┬────┘   └─────────┘   └─────────┘       │
│       │             │             │                                          │
│       └──────┬──────┴─────────────┘                                          │
│              │                                                                │
│       ┌──────┴──────┐                                                        │
│       │ SEMANTIC    │                                                        │
│       │ INDEX       │ (Vector search for memory)                             │
│       └──────┬──────┘                                                        │
│              │                                                                │
│       ┌──────┴──────┐                                                        │
│       │ STRAWBERRY  │                                                        │
│       │ GATE        │ (Hallucination detection)                              │
│       └──────┬──────┘                                                        │
│              │                                                                │
│  ┌───────────┼───────────┬───────────────────────────────┐                  │
│  │           │           │                               │                  │
│  ▼           ▼           ▼                               ▼                  │
│ ┌─────────┐ ┌─────────┐ ┌─────────┐               ┌───────────┐            │
│ │ PLANNER │ │OVERSEER │ │ DREAMER │               │  HUMAN    │            │
│ │(Decompose│ │(Supervise│ │(Consolid│               │ GATEWAY   │            │
│ │ goals)  │ │ workers)│ │ memory) │               │(Approvals)│            │
│ └────┬────┘ └────┬────┘ └─────────┘               └─────┬─────┘            │
│      │           │                                      │                   │
│      │    ┌──────┴──────────────────────────────────────┤                   │
│      │    │                                             │                   │
│      ▼    ▼                                             ▼                   │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────┐           │
│  │   WORKER    │  │   WORKER    │  │   WORKER    │  │ HUMAN   │           │
│  │ ┌─────────┐ │  │ ┌─────────┐ │  │ ┌─────────┐ │  │(Reviews)│           │
│  │ │ CONTEXT │ │  │ │ CONTEXT │ │  │ │ CONTEXT │ │  └─────────┘           │
│  │ │ BUILDER │ │  │ │ BUILDER │ │  │ │ BUILDER │ │                        │
│  │ └─────────┘ │  │ └─────────┘ │  │ └─────────┘ │                        │
│  │ ┌─────────┐ │  │ ┌─────────┐ │  │ ┌─────────┐ │                        │
│  │ │  TOOL   │ │  │ │  TOOL   │ │  │ │  TOOL   │ │                        │
│  │ │REGISTRY │ │  │ │REGISTRY │ │  │ │REGISTRY │ │                        │
│  │ └─────────┘ │  │ └─────────┘ │  │ └─────────┘ │                        │
│  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘                        │
│         │                │                │                                │
│         └────────────────┼────────────────┘                                │
│                          │                                                  │
│                   ┌──────┴──────┐                                          │
│                   │   MODEL     │                                          │
│                   │  GATEWAY    │ (LLM interface, rate limits, costs)      │
│                   └──────┬──────┘                                          │
│                          │                                                  │
│                   ┌──────┴──────┐                                          │
│                   │    VCS      │                                          │
│                   │  ADAPTER    │ (Git integration)                        │
│                   └──────┬──────┘                                          │
│                          │                                                  │
│                   ┌──────┴──────┐                                          │
│                   │  PROMPT     │                                          │
│                   │  LIBRARY    │ (Versioned prompts)                      │
│                   └─────────────┘                                          │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Updated File Structure

```
constellation/
├── core/
│   ├── events.ts           # Event stream implementation
│   ├── blackboard.ts       # Task graph (Beads-inspired)
│   ├── memory.ts           # Episodic memory
│   ├── strawberry.ts       # Hallucination gate
│   ├── model-gateway.ts    # LLM interface          [NEW]
│   ├── tools.ts            # Tool registry          [NEW]
│   ├── context-builder.ts  # Context assembly       [NEW]
│   ├── human-gateway.ts    # Human-in-the-loop      [NEW]
│   ├── checkpoint.ts       # Recovery & rollback    [NEW]
│   ├── semantic-index.ts   # Vector search          [NEW]
│   ├── metrics.ts          # Observability          [NEW]
│   └── prompts.ts          # Prompt library         [NEW]
├── agents/
│   ├── worker.ts           # Ralph-loop workers
│   ├── overseer.ts         # Supervisor agent
│   ├── dreamer.ts          # Memory consolidation
│   └── planner.ts          # Task decomposition     [NEW]
├── adapters/
│   ├── vcs.ts              # Git integration        [NEW]
│   ├── embeddings.ts       # Embedding models       [NEW]
│   └── external.ts         # External knowledge     [NEW]
├── ui/
│   └── dashboard.ts        # Human interface
├── storage/
│   ├── sqlite.ts           # SQLite backend
│   └── jsonl.ts            # File-based backend
├── cli/
│   └── commands.ts         # CLI commands
├── constellation.ts        # Main orchestrator
└── index.ts                # Entry point
```

---

## UI/UX Layer (Web Dashboard)

**The requirement**: Real-time visual observability, not just CLI output.

### 19. Web Dashboard

```typescript
// ui/web-dashboard.ts

interface WebDashboardConfig {
  port: number;
  host: string;
  updateInterval: number; // ms between state broadcasts
}

// Simple server using native Node.js — no heavy frameworks
class WebDashboard {
  private server: http.Server;
  private wss: WebSocketServer;
  private clients: Set<WebSocket> = new Set();

  constructor(
    private config: WebDashboardConfig,
    private events: EventStream,
    private blackboard: Blackboard,
    private memory: EpisodicMemory,
    private metrics: MetricsCollector,
  ) {
    // Subscribe to all events and broadcast
    this.events.subscribe(["*"], (event) => {
      this.broadcast({ type: "event", payload: event });
    });
  }

  async start(): Promise<void> {
    this.server = http.createServer(this.handleHttp.bind(this));
    this.wss = new WebSocketServer({ server: this.server });

    this.wss.on("connection", (ws) => {
      this.clients.add(ws);
      // Send initial state
      ws.send(JSON.stringify({ type: "state", payload: this.getFullState() }));
      ws.on("close", () => this.clients.delete(ws));
    });

    this.server.listen(this.config.port, this.config.host);
    console.log(`Dashboard: http://${this.config.host}:${this.config.port}`);
  }

  private handleHttp(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): void {
    if (req.url === "/" || req.url === "/index.html") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(DASHBOARD_HTML);
    } else if (req.url === "/api/state") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(this.getFullState()));
    } else if (req.url?.startsWith("/api/human/respond")) {
      // Handle human responses
      this.handleHumanResponse(req, res);
    } else {
      res.writeHead(404);
      res.end("Not found");
    }
  }

  private broadcast(message: unknown): void {
    const data = JSON.stringify(message);
    for (const client of this.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    }
  }

  private getFullState(): DashboardState {
    return {
      workers: this.getWorkerViews(),
      tasks: this.blackboard.getAll().map(this.formatTask),
      taskGraph: this.buildTaskGraph(),
      memories: this.memory.query({ limit: 50 }),
      memoryStats: this.getMemoryStats(),
      metrics: this.metrics.export("json"),
      pendingHumanRequests: this.humanGateway.getPending(),
      recentEvents: this.events.query({ limit: 100 }),
    };
  }

  private buildTaskGraph(): TaskGraph {
    // For visualization — nodes and edges
    const tasks = this.blackboard.getAll();
    return {
      nodes: tasks.map((t) => ({
        id: t.id,
        label: t.title,
        status: t.status,
        assignee: t.claimedBy,
      })),
      edges: tasks.flatMap((t) =>
        t.dependencies.map((dep) => ({ from: dep, to: t.id })),
      ),
    };
  }
}

// Embedded HTML — single file, no build step
const DASHBOARD_HTML = `
<!DOCTYPE html>
<html>
<head>
  <title>Constellation Dashboard</title>
  <script src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
  <script src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
  <script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    .task-pending { @apply bg-gray-100 border-gray-300; }
    .task-ready { @apply bg-blue-100 border-blue-300; }
    .task-claimed { @apply bg-yellow-100 border-yellow-300 animate-pulse; }
    .task-completed { @apply bg-green-100 border-green-300; }
    .task-failed { @apply bg-red-100 border-red-300; }
    .task-blocked { @apply bg-orange-100 border-orange-300; }
  </style>
</head>
<body class="bg-gray-900 text-white">
  <div id="root"></div>
  <script type="text/babel">
    const { useState, useEffect, useCallback } = React;

    function App() {
      const [state, setState] = useState(null);
      const [ws, setWs] = useState(null);

      useEffect(() => {
        const socket = new WebSocket(\`ws://\${location.host}\`);
        socket.onmessage = (e) => {
          const msg = JSON.parse(e.data);
          if (msg.type === 'state') setState(msg.payload);
          if (msg.type === 'event') {
            setState(prev => ({
              ...prev,
              recentEvents: [msg.payload, ...(prev?.recentEvents || []).slice(0, 99)]
            }));
          }
        };
        setWs(socket);
        return () => socket.close();
      }, []);

      if (!state) return <div className="p-8">Connecting...</div>;

      return (
        <div className="min-h-screen p-4">
          <header className="mb-6">
            <h1 className="text-3xl font-bold">🌌 Constellation</h1>
            <p className="text-gray-400">Agent Orchestration Dashboard</p>
          </header>

          <div className="grid grid-cols-12 gap-4">
            {/* Task Graph */}
            <div className="col-span-8 bg-gray-800 rounded-lg p-4">
              <h2 className="text-xl font-semibold mb-4">Task Graph</h2>
              <TaskGraph tasks={state.tasks} graph={state.taskGraph} />
            </div>

            {/* Workers */}
            <div className="col-span-4 bg-gray-800 rounded-lg p-4">
              <h2 className="text-xl font-semibold mb-4">Workers</h2>
              <WorkerList workers={state.workers} />
            </div>

            {/* Human Requests */}
            {state.pendingHumanRequests?.length > 0 && (
              <div className="col-span-12 bg-yellow-900 rounded-lg p-4">
                <h2 className="text-xl font-semibold mb-4">⚠️ Awaiting Human Input</h2>
                <HumanRequests requests={state.pendingHumanRequests} />
              </div>
            )}

            {/* Memory */}
            <div className="col-span-6 bg-gray-800 rounded-lg p-4 max-h-96 overflow-auto">
              <h2 className="text-xl font-semibold mb-4">Episodic Memory</h2>
              <MemoryList memories={state.memories} stats={state.memoryStats} />
            </div>

            {/* Event Stream */}
            <div className="col-span-6 bg-gray-800 rounded-lg p-4 max-h-96 overflow-auto">
              <h2 className="text-xl font-semibold mb-4">Event Stream</h2>
              <EventList events={state.recentEvents} />
            </div>
          </div>
        </div>
      );
    }

    function TaskGraph({ tasks, graph }) {
      // Simple grid layout — could use D3 or vis.js for real graph
      return (
        <div className="grid grid-cols-4 gap-2">
          {tasks.map(task => (
            <div key={task.id} className={\`task-\${task.status} border-2 rounded p-2\`}>
              <div className="font-mono text-xs text-gray-500">{task.id}</div>
              <div className="font-medium">{task.title}</div>
              <div className="text-sm text-gray-600">
                {task.claimedBy ? \`→ \${task.claimedBy}\` : task.status}
              </div>
            </div>
          ))}
        </div>
      );
    }

    function WorkerList({ workers }) {
      return (
        <div className="space-y-2">
          {workers.map(w => (
            <div key={w.id} className="bg-gray-700 rounded p-2">
              <div className="flex justify-between">
                <span className="font-mono">{w.id}</span>
                <span className={\`px-2 rounded text-sm \${
                  w.health === 'healthy' ? 'bg-green-600' :
                  w.health === 'degraded' ? 'bg-yellow-600' : 'bg-red-600'
                }\`}>{w.health}</span>
              </div>
              <div className="text-sm text-gray-400">
                {w.currentTask ? \`Working on \${w.currentTask}\` : 'Idle'}
              </div>
              <div className="text-xs text-gray-500">
                Confidence: {w.confidence?.stated?.toFixed(2)} stated / {w.confidence?.verified?.toFixed(2) || '?'} verified
              </div>
            </div>
          ))}
        </div>
      );
    }

    function HumanRequests({ requests }) {
      const respond = async (id, action, answer) => {
        await fetch(\`/api/human/respond?id=\${id}&action=\${action}&answer=\${encodeURIComponent(answer || '')}\`,
          { method: 'POST' });
      };

      return (
        <div className="space-y-4">
          {requests.map(req => (
            <div key={req.id} className="bg-yellow-800 rounded p-4">
              <div className="font-semibold">{req.title}</div>
              <div className="text-sm mb-2">{req.description}</div>
              {req.options ? (
                <div className="flex gap-2">
                  {req.options.map((opt, i) => (
                    <button key={i} onClick={() => respond(req.id, 'answer', opt)}
                      className="px-3 py-1 bg-blue-600 rounded hover:bg-blue-500">
                      {opt}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex gap-2">
                  <button onClick={() => respond(req.id, 'approve')}
                    className="px-3 py-1 bg-green-600 rounded hover:bg-green-500">
                    Approve
                  </button>
                  <button onClick={() => respond(req.id, 'reject')}
                    className="px-3 py-1 bg-red-600 rounded hover:bg-red-500">
                    Reject
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      );
    }

    function MemoryList({ memories, stats }) {
      return (
        <div>
          <div className="text-sm text-gray-400 mb-2">
            {stats.totalMemories} memories, avg confidence: {stats.averageConfidence?.toFixed(2)}
          </div>
          <div className="space-y-1">
            {memories.map(m => (
              <div key={m.id} className="text-sm border-l-2 border-gray-600 pl-2">
                <span className="text-gray-500">[{m.type}]</span> {m.content}
                <span className="text-gray-600 ml-2">({(m.confidence * 100).toFixed(0)}%)</span>
              </div>
            ))}
          </div>
        </div>
      );
    }

    function EventList({ events }) {
      return (
        <div className="space-y-1 font-mono text-xs">
          {events?.map(e => (
            <div key={e.id} className="flex gap-2">
              <span className="text-gray-500">{new Date(e.timestamp).toLocaleTimeString()}</span>
              <span className="text-blue-400">{e.type}</span>
              <span className="text-gray-400 truncate">{e.source}</span>
            </div>
          ))}
        </div>
      );
    }

    ReactDOM.createRoot(document.getElementById('root')).render(<App />);
  </script>
</body>
</html>
`;
```

---

## E2E Validation with Playwright MCP

**The requirement**: Workers must be able to validate their work in a real browser.

### 20. Playwright Validator

```typescript
// validation/playwright-validator.ts

interface PlaywrightValidatorConfig {
  baseUrl: string;
  headless: boolean;
  timeout: number;
  screenshotDir: string;
}

interface ValidationResult {
  passed: boolean;
  checks: ValidationCheck[];
  screenshots: string[];
  consoleErrors: string[];
  networkErrors: string[];
  duration: number;
}

interface ValidationCheck {
  name: string;
  passed: boolean;
  expected: string;
  actual: string;
  screenshot?: string;
}

class PlaywrightValidator {
  constructor(
    private config: PlaywrightValidatorConfig,
    private events: EventStream,
  ) {}

  async validate(
    task: Task,
    checks: ValidationSpec[],
  ): Promise<ValidationResult> {
    const start = Date.now();
    const result: ValidationResult = {
      passed: true,
      checks: [],
      screenshots: [],
      consoleErrors: [],
      networkErrors: [],
      duration: 0,
    };

    // Use Playwright MCP tools
    try {
      // Navigate to the page
      await this.mcp.browser_navigate({ url: this.config.baseUrl });

      // Collect console errors
      const consoleMessages = await this.mcp.browser_console_messages({
        level: "error",
      });
      result.consoleErrors = consoleMessages;

      // Run each validation check
      for (const check of checks) {
        const checkResult = await this.runCheck(check);
        result.checks.push(checkResult);
        if (!checkResult.passed) result.passed = false;
      }

      // Take final screenshot
      const finalScreenshot = await this.mcp.browser_take_screenshot({
        filename: `validation-${task.id}-final.png`,
      });
      result.screenshots.push(finalScreenshot);

      // Check network errors
      const networkRequests = await this.mcp.browser_network_requests({});
      result.networkErrors = networkRequests
        .filter((r) => r.status >= 400)
        .map((r) => `${r.method} ${r.url}: ${r.status}`);
    } catch (error) {
      result.passed = false;
      result.checks.push({
        name: "execution",
        passed: false,
        expected: "no errors",
        actual: error.message,
      });
    }

    result.duration = Date.now() - start;

    this.events.emit({
      type: "validation.completed",
      source: "playwright-validator",
      payload: {
        taskId: task.id,
        passed: result.passed,
        checksRun: result.checks.length,
        checksPassed: result.checks.filter((c) => c.passed).length,
      },
    });

    return result;
  }

  private async runCheck(check: ValidationSpec): Promise<ValidationCheck> {
    switch (check.type) {
      case "element_exists":
        return this.checkElementExists(check);
      case "element_text":
        return this.checkElementText(check);
      case "element_visible":
        return this.checkElementVisible(check);
      case "page_title":
        return this.checkPageTitle(check);
      case "no_console_errors":
        return this.checkNoConsoleErrors();
      case "screenshot_match":
        return this.checkScreenshotMatch(check);
      case "accessibility":
        return this.checkAccessibility(check);
      case "custom":
        return this.runCustomCheck(check);
      default:
        throw new Error(`Unknown check type: ${check.type}`);
    }
  }

  private async checkElementExists(
    check: ValidationSpec,
  ): Promise<ValidationCheck> {
    const snapshot = await this.mcp.browser_snapshot({});
    const exists = snapshot.includes(check.selector);

    return {
      name: `element_exists: ${check.selector}`,
      passed: exists,
      expected: "element to exist",
      actual: exists ? "found" : "not found",
    };
  }

  private async checkElementText(
    check: ValidationSpec,
  ): Promise<ValidationCheck> {
    const snapshot = await this.mcp.browser_snapshot({});
    // Parse snapshot to find element text
    const actualText = this.extractTextFromSnapshot(snapshot, check.selector);
    const passed = check.exact
      ? actualText === check.expected
      : actualText?.includes(check.expected);

    return {
      name: `element_text: ${check.selector}`,
      passed,
      expected: check.expected,
      actual: actualText || "not found",
    };
  }

  private async checkAccessibility(
    check: ValidationSpec,
  ): Promise<ValidationCheck> {
    // Use snapshot for accessibility tree
    const snapshot = await this.mcp.browser_snapshot({});

    // Basic accessibility checks
    const issues: string[] = [];

    // Check for images without alt text
    if (snapshot.includes("img[") && !snapshot.includes("alt=")) {
      issues.push("Images missing alt text");
    }

    // Check for form inputs without labels
    if (snapshot.includes("textbox") && !snapshot.includes("label")) {
      issues.push("Form inputs may be missing labels");
    }

    return {
      name: "accessibility",
      passed: issues.length === 0,
      expected: "no accessibility issues",
      actual: issues.length ? issues.join(", ") : "passed",
    };
  }

  private async runCustomCheck(
    check: ValidationSpec,
  ): Promise<ValidationCheck> {
    // Run custom Playwright code
    const result = await this.mcp.browser_evaluate({
      function: check.customCode,
    });

    return {
      name: check.name || "custom",
      passed: result === true || result === check.expected,
      expected: String(check.expected),
      actual: String(result),
    };
  }
}

// Validation specs that workers can create
interface ValidationSpec {
  type:
    | "element_exists"
    | "element_text"
    | "element_visible"
    | "page_title"
    | "no_console_errors"
    | "screenshot_match"
    | "accessibility"
    | "custom";
  selector?: string;
  expected?: string;
  exact?: boolean;
  customCode?: string;
  name?: string;
}
```

---

### 21. Playwright Tools for Workers

```typescript
// core/tools-playwright.ts

// Add Playwright tools to the Tool Registry
const PLAYWRIGHT_TOOLS: Tool[] = [
  {
    name: "browser_navigate",
    description: "Navigate browser to a URL",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "URL to navigate to" },
      },
      required: ["url"],
    },
    dangerous: false,
    reversible: true,
    execute: async ({ url }) => {
      await mcp.browser_navigate({ url });
      return { success: true, output: `Navigated to ${url}` };
    },
  },
  {
    name: "browser_snapshot",
    description:
      "Get accessibility snapshot of current page (better than screenshot for understanding page structure)",
    parameters: { type: "object", properties: {} },
    dangerous: false,
    reversible: true,
    execute: async () => {
      const snapshot = await mcp.browser_snapshot({});
      return { success: true, output: snapshot };
    },
  },
  {
    name: "browser_click",
    description: "Click an element on the page",
    parameters: {
      type: "object",
      properties: {
        element: {
          type: "string",
          description: "Human-readable element description",
        },
        ref: { type: "string", description: "Element reference from snapshot" },
      },
      required: ["element", "ref"],
    },
    dangerous: true,
    reversible: false,
    execute: async ({ element, ref }) => {
      await mcp.browser_click({ element, ref });
      return { success: true, output: `Clicked ${element}` };
    },
  },
  {
    name: "browser_type",
    description: "Type text into an input field",
    parameters: {
      type: "object",
      properties: {
        element: {
          type: "string",
          description: "Human-readable element description",
        },
        ref: { type: "string", description: "Element reference from snapshot" },
        text: { type: "string", description: "Text to type" },
        submit: { type: "boolean", description: "Press Enter after typing" },
      },
      required: ["element", "ref", "text"],
    },
    dangerous: true,
    reversible: false,
    execute: async ({ element, ref, text, submit }) => {
      await mcp.browser_type({ element, ref, text, submit });
      return { success: true, output: `Typed "${text}" into ${element}` };
    },
  },
  {
    name: "browser_screenshot",
    description: "Take a screenshot of the current page",
    parameters: {
      type: "object",
      properties: {
        filename: {
          type: "string",
          description: "Filename to save screenshot",
        },
        fullPage: {
          type: "boolean",
          description: "Capture full scrollable page",
        },
      },
    },
    dangerous: false,
    reversible: true,
    execute: async ({ filename, fullPage }) => {
      const path = await mcp.browser_take_screenshot({ filename, fullPage });
      return { success: true, output: path };
    },
  },
  {
    name: "browser_console",
    description: "Get console messages from the browser",
    parameters: {
      type: "object",
      properties: {
        level: {
          type: "string",
          enum: ["error", "warning", "info", "debug"],
          description: "Minimum log level to return",
        },
      },
    },
    dangerous: false,
    reversible: true,
    execute: async ({ level = "info" }) => {
      const messages = await mcp.browser_console_messages({ level });
      return { success: true, output: messages };
    },
  },
  {
    name: "browser_network",
    description: "Get network requests made by the page",
    parameters: {
      type: "object",
      properties: {
        includeStatic: {
          type: "boolean",
          description: "Include static resources",
        },
      },
    },
    dangerous: false,
    reversible: true,
    execute: async ({ includeStatic = false }) => {
      const requests = await mcp.browser_network_requests({ includeStatic });
      return { success: true, output: requests };
    },
  },
  {
    name: "browser_wait",
    description: "Wait for text to appear/disappear or time to pass",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "Text to wait for" },
        textGone: { type: "string", description: "Text to wait to disappear" },
        time: { type: "number", description: "Seconds to wait" },
      },
    },
    dangerous: false,
    reversible: true,
    execute: async ({ text, textGone, time }) => {
      await mcp.browser_wait_for({ text, textGone, time });
      return { success: true, output: "Wait completed" };
    },
  },
  {
    name: "validate_e2e",
    description: "Run E2E validation checks on the current page",
    parameters: {
      type: "object",
      properties: {
        checks: {
          type: "array",
          items: {
            type: "object",
            properties: {
              type: { type: "string" },
              selector: { type: "string" },
              expected: { type: "string" },
            },
          },
          description: "Validation checks to run",
        },
      },
      required: ["checks"],
    },
    dangerous: false,
    reversible: true,
    execute: async ({ checks }, context) => {
      const validator = new PlaywrightValidator(context.config, context.events);
      const result = await validator.validate(context.currentTask, checks);
      return {
        success: result.passed,
        output: result,
      };
    },
  },
];
```

---

### 22. Integration: Worker with E2E Validation

```typescript
// agents/worker.ts — updated with validation

class Worker {
  // ... existing code ...

  private async completeTask(
    task: Task,
    result: IterationResult,
  ): Promise<void> {
    // 1. Verify completion claim through Strawberry
    const verification = await this.strawberry.verifyTaskCompletion(task);
    if (!verification.verified) {
      this.blackboard.addNote(task.id, {
        author: this.config.id,
        content: `Completion claim rejected: ${verification.explanation}`,
        verified: true,
        confidence: 1,
      });
      return;
    }

    // 2. Run E2E validation if task has validation specs
    if (task.validationSpecs && task.validationSpecs.length > 0) {
      const validationResult = await this.runE2EValidation(task);

      if (!validationResult.passed) {
        this.blackboard.addNote(task.id, {
          author: this.config.id,
          content: `E2E validation failed: ${validationResult.checks
            .filter((c) => !c.passed)
            .map((c) => `${c.name}: expected ${c.expected}, got ${c.actual}`)
            .join("; ")}`,
          verified: true,
          confidence: 1,
        });

        // Add screenshots to artifacts
        for (const screenshot of validationResult.screenshots) {
          this.blackboard.addArtifact(task.id, {
            type: "test_result",
            path: screenshot,
            verified: true,
            confidence: 1,
          });
        }

        return; // Don't complete — needs more work
      }

      // Add passing validation to memory
      await this.memory.store({
        type: "insight",
        content: `E2E validation passed for ${task.title}: ${validationResult.checks.length} checks`,
        evidence: validationResult.screenshots,
        tags: [task.id, "validation", "e2e"],
        relatedTasks: [task.id],
      });
    }

    // 3. Actually complete the task
    this.blackboard.updateTask(task.id, {
      status: "completed",
      completedAt: Date.now(),
    });

    this.events.emit({
      type: "task.completed",
      source: this.config.id,
      payload: { taskId: task.id, verification, validation: validationResult },
    });
  }

  private async runE2EValidation(task: Task): Promise<ValidationResult> {
    // Start dev server if needed
    if (task.devServer) {
      await this.tools.execute("run_command", {
        command: task.devServer.startCommand,
        cwd: task.devServer.cwd,
      });

      // Wait for server to be ready
      await this.tools.execute("browser_wait", {
        time: task.devServer.readyDelay || 3,
      });
    }

    // Navigate to the page
    const baseUrl = task.devServer?.url || this.config.defaultBaseUrl;
    await this.tools.execute("browser_navigate", { url: baseUrl });

    // Run validation
    const validator = new PlaywrightValidator(
      {
        baseUrl,
        headless: true,
        timeout: 30000,
        screenshotDir: ".constellation/screenshots",
      },
      this.events,
    );

    return validator.validate(task, task.validationSpecs);
  }
}
```

---

### 23. Task Schema with Validation

```typescript
// Updated Task interface with validation support

interface Task {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: number;
  dependencies: string[];
  blockedBy?: string;
  claimedBy?: string;
  claimedAt?: number;
  completedAt?: number;
  artifacts: Artifact[];
  notes: Note[];

  // NEW: E2E validation
  validationSpecs?: ValidationSpec[];
  devServer?: {
    startCommand: string;
    cwd: string;
    url: string;
    readyDelay?: number; // seconds
  };

  // NEW: Acceptance criteria (human-readable)
  acceptanceCriteria?: string[];
}

// Example task with validation
const exampleTask: Task = {
  id: "bd-a3f8",
  title: "Add login form validation",
  description:
    "Add client-side validation to the login form with error messages",
  status: "ready",
  priority: 80,
  dependencies: ["bd-a3f7"], // Login form UI
  artifacts: [],
  notes: [],

  acceptanceCriteria: [
    "Email field shows error for invalid format",
    "Password field shows error if less than 8 characters",
    "Submit button is disabled until form is valid",
    "Error messages are accessible (aria-live)",
  ],

  validationSpecs: [
    {
      type: "element_exists",
      selector: "form[data-testid='login-form']",
    },
    {
      type: "custom",
      name: "email validation shows error",
      customCode: `
        async (page) => {
          await page.fill('[name="email"]', 'invalid');
          await page.click('[type="submit"]');
          const error = await page.textContent('[data-testid="email-error"]');
          return error.includes('valid email');
        }
      `,
      expected: "true",
    },
    {
      type: "accessibility",
    },
    {
      type: "no_console_errors",
    },
  ],

  devServer: {
    startCommand: "npm run dev",
    cwd: "/app",
    url: "http://localhost:3000/login",
    readyDelay: 5,
  },
};
```

---

## Updated Architecture with UI & Validation

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                              CONSTELLATION                                       │
│                                                                                  │
│  ┌────────────────────────────────────────────────────────────────────────────┐ │
│  │                         WEB DASHBOARD (React)                               │ │
│  │  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐        │ │
│  │  │Task Graph│ │ Workers  │ │ Memory   │ │  Events  │ │  Human   │        │ │
│  │  │  View    │ │  Status  │ │  Browser │ │  Stream  │ │ Requests │        │ │
│  │  └──────────┘ └──────────┘ └──────────┘ └──────────┘ └──────────┘        │ │
│  └────────────────────────────────────────────────────────────────────────────┘ │
│                              ▲ WebSocket                                         │
│                              │                                                   │
│  ┌───────────────────────────┴────────────────────────────────────────────────┐ │
│  │                        EVENT STREAM (Event Sourcing)                        │ │
│  └─────────────────────────────────────────────────────────────────────────────┘ │
│       │              │              │              │              │              │
│       ▼              ▼              ▼              ▼              ▼              │
│  ┌─────────┐   ┌─────────┐   ┌─────────┐   ┌─────────┐   ┌─────────────┐       │
│  │EPISODIC │   │BLACKBOARD│  │ METRICS │   │CHECKPOINT│  │ PLAYWRIGHT  │       │
│  │ MEMORY  │   │ (Tasks)  │  │COLLECTOR│   │ MANAGER  │  │ VALIDATOR   │       │
│  └────┬────┘   └────┬────┘   └─────────┘   └──────────┘  └──────┬──────┘       │
│       │             │                                           │               │
│       └──────┬──────┴───────────────────────────────────────────┘               │
│              │                                                                   │
│       ┌──────┴──────┐                                                           │
│       │ STRAWBERRY  │                                                           │
│       │ GATE        │                                                           │
│       └──────┬──────┘                                                           │
│              │                                                                   │
│  ┌───────────┼───────────┬───────────────────────────────┐                     │
│  │           │           │                               │                     │
│  ▼           ▼           ▼                               ▼                     │
│ ┌─────────┐ ┌─────────┐ ┌─────────┐               ┌───────────┐               │
│ │ PLANNER │ │OVERSEER │ │ DREAMER │               │  HUMAN    │               │
│ └────┬────┘ └────┬────┘ └─────────┘               │ GATEWAY   │               │
│      │           │                                └─────┬─────┘               │
│      │    ┌──────┴──────────────────────────────────────┤                     │
│      ▼    ▼                                             ▼                     │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────┐              │
│  │   WORKER    │  │   WORKER    │  │   WORKER    │  │ HUMAN   │              │
│  │ ┌─────────┐ │  │ ┌─────────┐ │  │ ┌─────────┐ │  │(Reviews)│              │
│  │ │PLAYWRIGHT│ │  │ │PLAYWRIGHT│ │  │ │PLAYWRIGHT│ │  └─────────┘              │
│  │ │  TOOLS  │ │  │ │  TOOLS  │ │  │ │  TOOLS  │ │                            │
│  │ └─────────┘ │  │ └─────────┘ │  │ └─────────┘ │                            │
│  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘                            │
│         │                │                │                                    │
│         └────────────────┴────────────────┘                                    │
│                          │                                                      │
│                   ┌──────┴──────┐                                              │
│                   │ PLAYWRIGHT  │                                              │
│                   │    MCP      │ (Browser automation)                         │
│                   └─────────────┘                                              │
│                                                                                 │
└─────────────────────────────────────────────────────────────────────────────────┘
```

## Failure Modes & Mitigations

| Failure Mode          | Detection                           | Mitigation                         |
| --------------------- | ----------------------------------- | ---------------------------------- |
| Worker spinning       | Overseer detects repetitive actions | Kill worker, replan task           |
| Circular dependencies | Planner detects cycles              | Reject plan, ask for clarification |
| Memory corruption     | Checksum validation                 | Restore from checkpoint            |
| Strawberry too strict | High rejection rate                 | Lower threshold, human override    |
| Model API down        | Connection errors                   | Retry with backoff, fallback model |
| Budget exhausted      | Cost tracking                       | Graceful shutdown, notify human    |
| All workers stuck     | No progress for N minutes           | Escalate to human                  |
| Deadlock              | Dependency graph analysis           | Break cycle, reassign              |

---

## Next Steps

1. **Implement core/events.ts** — The foundation everything else builds on
2. **Implement core/strawberry.ts** — Integration with Pythea's strawberry
3. **Implement core/model-gateway.ts** — LLM interface with cost tracking
4. **Implement agents/planner.ts** — Task decomposition
5. **Implement core/context-builder.ts** — Smart context assembly
6. **Implement agents/worker.ts** — Ralph loop + fresh context
7. **Implement core/human-gateway.ts** — Human-in-the-loop
8. **Build CLI** — Developer experience
9. **Add Claude Code integration** — Slash commands

Want me to start implementing any of these components?
