/**
 * Worker Agent - Ralph Loop execution engine
 * Iterates until task completion, with fresh context per iteration
 */

import type { EventStream } from "../core/events.js";
import type { Blackboard, Task } from "../core/blackboard.js";
import type { EpisodicMemory } from "../core/memory.js";
import type { StrawberryGate } from "../core/strawberry.js";
import type { ModelGateway, ToolCall } from "../core/model-gateway.js";
import type { ToolRegistry, ExecutionContext } from "../core/tools.js";
import type {
  ContextBuilder,
  ProjectContext,
} from "../core/context-builder.js";

export type WorkerState =
  | "idle"
  | "claiming"
  | "executing"
  | "verifying"
  | "stuck"
  | "completed";

export interface WorkerConfig {
  id: string;
  maxIterations: number;
  iterationDelayMs: number;
  heartbeatIntervalMs: number;
  model: string;
}

export interface IterationResult {
  actions: string[];
  confidence: number;
  completionClaim?: string;
  evidence?: string[];
  nextIntent: string;
  blockers: string[];
}

export interface Heartbeat {
  workerId: string;
  timestamp: number;
  state: WorkerState;
  currentTask: string | null;
  recentActions: string[];
  statedConfidence: number;
  verifiedConfidence?: number;
  nextIntent: string;
  blockers: string[];
}

export interface Worker {
  start(): Promise<void>;
  stop(): void;
  getState(): WorkerState;
  getCurrentTask(): Task | undefined;
}

const DEFAULT_CONFIG: WorkerConfig = {
  id: "worker-0",
  maxIterations: 100,
  iterationDelayMs: 1000,
  heartbeatIntervalMs: 5000,
  model: "default",
};

/**
 * Worker implementation - Ralph Loop
 */
export class WorkerImpl implements Worker {
  private state: WorkerState = "idle";
  private currentTask: Task | undefined;
  private running = false;
  private heartbeatTimer: NodeJS.Timeout | undefined;
  private iterationCount = 0;

  constructor(
    private config: WorkerConfig,
    private blackboard: Blackboard,
    private memory: EpisodicMemory,
    private events: EventStream,
    private strawberry: StrawberryGate,
    private modelGateway: ModelGateway,
    private tools: ToolRegistry,
    private contextBuilder: ContextBuilder,
    private projectContext: ProjectContext,
  ) {}

  /**
   * Start the worker loop
   */
  async start(): Promise<void> {
    this.running = true;

    // Emit spawn event
    this.events.emit({
      type: "worker.spawned",
      source: this.config.id,
      payload: { config: this.config },
    });

    // Start heartbeat
    this.startHeartbeat();

    // Main loop
    while (this.running) {
      await this.runIteration();
      await this.delay(this.config.iterationDelayMs);
    }
  }

  /**
   * Stop the worker
   */
  stop(): void {
    this.running = false;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }

    // Release current task if any
    if (this.currentTask) {
      this.blackboard.release(this.currentTask.id);
    }

    this.events.emit({
      type: "worker.died",
      source: this.config.id,
      payload: { reason: "stopped" },
    });
  }

  /**
   * Get current state
   */
  getState(): WorkerState {
    return this.state;
  }

  /**
   * Get current task
   */
  getCurrentTask(): Task | undefined {
    return this.currentTask;
  }

  /**
   * Run one iteration of the Ralph loop
   */
  private async runIteration(): Promise<void> {
    // If no current task, try to claim one
    if (!this.currentTask) {
      this.state = "claiming";
      const ready = this.blackboard.getReady();

      if (ready.length === 0) {
        this.state = "idle";
        return;
      }

      // Try to claim highest priority task
      for (const task of ready) {
        if (this.blackboard.claim(task.id, this.config.id)) {
          this.currentTask = task;
          this.iterationCount = 0;
          break;
        }
      }

      if (!this.currentTask) {
        this.state = "idle";
        return;
      }
    }

    // Execute on current task
    this.state = "executing";
    this.iterationCount++;

    // Check iteration limit
    if (this.iterationCount > this.config.maxIterations) {
      this.state = "stuck";
      this.blackboard.addNote(this.currentTask.id, {
        author: this.config.id,
        content: `Max iterations (${this.config.maxIterations}) reached without completion`,
        verified: true,
        confidence: 1,
      });
      this.blackboard.updateTask(this.currentTask.id, { status: "blocked" });
      this.currentTask = undefined;
      return;
    }

    try {
      // Build fresh context for this iteration (GSD insight)
      const context = await this.contextBuilder.buildWorkerContext(
        this.currentTask,
        this.config.id,
        this.projectContext,
      );

      // Call model
      const result = await this.callModel(
        context.systemPrompt,
        context.taskPrompt,
      );

      // Process result
      await this.processResult(result);
    } catch (error) {
      this.blackboard.addNote(this.currentTask.id, {
        author: this.config.id,
        content: `Error in iteration ${this.iterationCount}: ${error instanceof Error ? error.message : String(error)}`,
        verified: true,
        confidence: 1,
      });
    }
  }

  /**
   * Call the model with context
   */
  private async callModel(
    systemPrompt: string,
    taskPrompt: string,
  ): Promise<IterationResult> {
    const toolDefinitions = this.tools.list().map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: {
        type: "object" as const,
        properties: t.parameters.properties ?? {},
        ...(t.parameters.required && { required: t.parameters.required }),
      },
    }));

    const response = await this.modelGateway.complete({
      systemPrompt,
      prompt: taskPrompt,
      model: this.config.model,
      tools: toolDefinitions,
    });

    // Process tool calls if any
    const actions: string[] = [];
    const evidence: string[] = [];

    if (response.toolCalls) {
      for (const toolCall of response.toolCalls) {
        const execContext: ExecutionContext = {
          workingDir: this.projectContext.rootPath,
          workerId: this.config.id,
          ...(this.currentTask && { taskId: this.currentTask.id }),
          timeout: 30000,
        };

        const result = await this.tools.execute(
          toolCall.name,
          toolCall.input,
          execContext,
        );

        actions.push(
          `${toolCall.name}: ${result.success ? "success" : "failed"}`,
        );

        if (result.success && result.sideEffects) {
          for (const effect of result.sideEffects) {
            evidence.push(`${effect.type}: ${effect.target}`);
          }
        }
      }
    }

    // Parse completion claim from response
    const completionMatch = response.content.match(
      /COMPLETION_CLAIM:\s*(.+?)(?=EVIDENCE:|CONFIDENCE:|$)/is,
    );
    const confidenceMatch = response.content.match(/CONFIDENCE:\s*([\d.]+)/i);

    const completionClaim = completionMatch?.[1]?.trim();
    return {
      actions,
      confidence: confidenceMatch ? parseFloat(confidenceMatch[1]!) : 0.5,
      ...(completionClaim && { completionClaim }),
      evidence,
      nextIntent: this.parseNextIntent(response.content),
      blockers: this.parseBlockers(response.content),
    };
  }

  /**
   * Process iteration result
   */
  private async processResult(result: IterationResult): Promise<void> {
    const task = this.currentTask;
    if (!task) return;

    // If there's a completion claim, verify it
    if (result.completionClaim) {
      this.state = "verifying";

      const verification = await this.strawberry.verifyTaskCompletion(task);

      if (verification.verified) {
        // Task completed!
        this.state = "completed";
        this.blackboard.updateTask(task.id, {
          status: "completed",
          completedAt: Date.now(),
        });

        // Store learnings in memory
        await this.memory.store({
          type: "decision",
          content: `Task "${task.title}" completed: ${result.completionClaim}`,
          evidence: result.evidence ?? [],
          confidence: verification.confidence,
          tags: [task.id],
          relatedTasks: [task.id],
        });

        this.events.emit({
          type: "task.completed",
          source: this.config.id,
          payload: {
            taskId: task.id,
            iterations: this.iterationCount,
          },
        });

        this.currentTask = undefined;
        return; // Task done, exit early
      } else {
        // Completion claim rejected
        this.blackboard.addNote(task.id, {
          author: this.config.id,
          content: `Completion rejected: ${verification.explanation}`,
          verified: true,
          confidence: 1,
        });
        this.state = "executing";
      }
    }

    // Handle blockers
    if (result.blockers.length > 0) {
      this.blackboard.addNote(task.id, {
        author: this.config.id,
        content: `Blockers: ${result.blockers.join(", ")}`,
        verified: true,
        confidence: 0.8,
      });
    }

    // Send heartbeat
    await this.sendHeartbeat(result);
  }

  /**
   * Send heartbeat event
   */
  private async sendHeartbeat(result?: IterationResult): Promise<void> {
    const heartbeat: Heartbeat = {
      workerId: this.config.id,
      timestamp: Date.now(),
      state: this.state,
      currentTask: this.currentTask?.id ?? null,
      recentActions: result?.actions ?? [],
      statedConfidence: result?.confidence ?? 0,
      nextIntent: result?.nextIntent ?? "idle",
      blockers: result?.blockers ?? [],
    };

    this.events.emit({
      type: "worker.heartbeat",
      source: this.config.id,
      payload: heartbeat,
    });
  }

  /**
   * Start heartbeat timer
   */
  private startHeartbeat(): void {
    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeat();
    }, this.config.heartbeatIntervalMs);
  }

  /**
   * Parse next intent from response
   */
  private parseNextIntent(content: string): string {
    if (content.includes("COMPLETION_CLAIM")) return "completing";
    if (content.includes("blocked") || content.includes("stuck"))
      return "blocked";
    return "continuing";
  }

  /**
   * Parse blockers from response
   */
  private parseBlockers(content: string): string[] {
    const blockerMatch = content.match(/BLOCKERS?:\s*(.+?)(?=\n\n|$)/is);
    if (!blockerMatch) return [];
    return blockerMatch[1]!
      .split(/[,\n]/)
      .map((b) => b.trim())
      .filter(Boolean);
  }

  /**
   * Delay helper
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

/**
 * Create a new Worker instance
 */
export function createWorker(
  config: Partial<WorkerConfig>,
  blackboard: Blackboard,
  memory: EpisodicMemory,
  events: EventStream,
  strawberry: StrawberryGate,
  modelGateway: ModelGateway,
  tools: ToolRegistry,
  contextBuilder: ContextBuilder,
  projectContext: ProjectContext,
): Worker {
  return new WorkerImpl(
    { ...DEFAULT_CONFIG, ...config },
    blackboard,
    memory,
    events,
    strawberry,
    modelGateway,
    tools,
    contextBuilder,
    projectContext,
  );
}
