/**
 * Overseer Agent - Worker supervision and intervention
 * Monitors worker health, detects spinning, triggers interventions
 */

import type { EventStream, Event } from "../core/events.js";
import type { Blackboard } from "../core/blackboard.js";
import type { EpisodicMemory } from "../core/memory.js";
import type { StrawberryGate } from "../core/strawberry.js";
import type { HumanGateway } from "../core/human-gateway.js";
import type { Heartbeat, WorkerState } from "./worker.js";

export interface OverseerConfig {
  maxConsecutiveFailures: number;
  heartbeatTimeout: number;
  spinDetectionWindow: number;
  confidenceDropThreshold: number;
  checkIntervalMs: number;
}

export type InterventionType =
  | "reassign_task"
  | "kill_worker"
  | "add_helper"
  | "adjust_task"
  | "escalate_to_human";

export interface Intervention {
  type: InterventionType;
  workerId: string;
  taskId?: string;
  reason: string;
  timestamp: number;
}

export interface Overseer {
  start(): void;
  stop(): void;
  getWorkerStates(): Map<string, WorkerState[]>;
  getInterventionHistory(): Intervention[];
}

const DEFAULT_CONFIG: OverseerConfig = {
  maxConsecutiveFailures: 3,
  heartbeatTimeout: 30000,
  spinDetectionWindow: 5,
  confidenceDropThreshold: 0.3,
  checkIntervalMs: 10000,
};

/**
 * Overseer implementation
 */
export class OverseerImpl implements Overseer {
  private workerStates: Map<string, WorkerState[]> = new Map();
  private lastHeartbeats: Map<string, number> = new Map();
  private interventions: Intervention[] = [];
  private checkTimer: NodeJS.Timeout | undefined;

  constructor(
    private config: OverseerConfig,
    private blackboard: Blackboard,
    private memory: EpisodicMemory,
    private events: EventStream,
    private strawberry: StrawberryGate,
    private humanGateway: HumanGateway,
  ) {}

  /**
   * Start the overseer
   */
  start(): void {
    // Subscribe to worker events
    this.events.subscribe(["worker.heartbeat"], this.onHeartbeat.bind(this));
    this.events.subscribe(["worker.spawned"], this.onWorkerSpawned.bind(this));
    this.events.subscribe(["worker.died"], this.onWorkerDied.bind(this));
    this.events.subscribe(["task.failed"], this.onTaskFailed.bind(this));

    // Start periodic health checks
    this.checkTimer = setInterval(
      () => this.runHealthChecks(),
      this.config.checkIntervalMs,
    );
  }

  /**
   * Stop the overseer
   */
  stop(): void {
    if (this.checkTimer) {
      clearInterval(this.checkTimer);
    }
  }

  /**
   * Get worker state history
   */
  getWorkerStates(): Map<string, WorkerState[]> {
    return new Map(this.workerStates);
  }

  /**
   * Get intervention history
   */
  getInterventionHistory(): Intervention[] {
    return [...this.interventions];
  }

  /**
   * Handle worker heartbeat
   */
  private async onHeartbeat(event: Event): Promise<void> {
    const heartbeat = event.payload as Heartbeat;

    // Update last heartbeat time
    this.lastHeartbeats.set(heartbeat.workerId, heartbeat.timestamp);

    // Track state history
    const history = this.workerStates.get(heartbeat.workerId) ?? [];
    history.push(heartbeat.state);

    // Keep only recent history
    if (history.length > this.config.spinDetectionWindow) {
      history.shift();
    }
    this.workerStates.set(heartbeat.workerId, history);

    // Check for spinning
    if (this.detectSpinning(history)) {
      await this.handleSpinning(heartbeat);
    }

    // Check for confidence drop
    if (
      heartbeat.verifiedConfidence !== undefined &&
      heartbeat.statedConfidence - heartbeat.verifiedConfidence >
        this.config.confidenceDropThreshold
    ) {
      await this.handleConfidenceDrop(heartbeat);
    }
  }

  /**
   * Handle worker spawn
   */
  private onWorkerSpawned(event: Event): void {
    const payload = event.payload as { config: { id: string } };
    this.workerStates.set(payload.config.id, []);
    this.lastHeartbeats.set(payload.config.id, Date.now());
  }

  /**
   * Handle worker death
   */
  private onWorkerDied(event: Event): void {
    const payload = event.payload as { reason: string };
    // Log for debugging but don't remove state immediately
    // (might need for post-mortem analysis)
  }

  /**
   * Handle task failure
   */
  private async onTaskFailed(event: Event): Promise<void> {
    const payload = event.payload as { taskId: string; workerId?: string };

    // Query memory for similar failures
    const similarFailures = this.memory.query({
      type: ["failure"],
      semantic: payload.taskId,
      limit: 5,
    });

    if (similarFailures.length >= this.config.maxConsecutiveFailures) {
      // This task has failed too many times
      await this.escalateToHuman(
        payload.workerId ?? "unknown",
        payload.taskId,
        "Repeated task failures",
      );
    }
  }

  /**
   * Run periodic health checks
   */
  private async runHealthChecks(): Promise<void> {
    const now = Date.now();

    // Check for dead workers (no heartbeat)
    for (const [workerId, lastTime] of this.lastHeartbeats) {
      if (now - lastTime > this.config.heartbeatTimeout) {
        await this.handleDeadWorker(workerId);
      }
    }

    // Check for blocked tasks
    const blocked = this.blackboard.getBlocked();
    for (const task of blocked) {
      // Query memory for solutions
      const solutions = this.memory.query({
        type: ["decision", "insight"],
        semantic: task.blockedBy ?? task.title,
        limit: 3,
      });

      if (solutions.length > 0) {
        // Add potential solutions as notes
        this.blackboard.addNote(task.id, {
          author: "overseer",
          content: `Potential solutions from memory: ${solutions.map((s) => s.content).join("; ")}`,
          verified: true,
          confidence: 0.7,
        });
      }
    }
  }

  /**
   * Detect if worker is spinning (repeating same states)
   */
  private detectSpinning(history: WorkerState[]): boolean {
    if (history.length < this.config.spinDetectionWindow) {
      return false;
    }

    // Check if all recent states are the same
    const uniqueStates = new Set(history);
    if (uniqueStates.size === 1 && history[0] === "executing") {
      return true;
    }

    // Check for oscillating pattern (e.g., executing -> verifying -> executing)
    const pattern = history.slice(-4);
    if (
      pattern.length >= 4 &&
      pattern[0] === pattern[2] &&
      pattern[1] === pattern[3]
    ) {
      return true;
    }

    return false;
  }

  /**
   * Handle spinning worker
   */
  private async handleSpinning(heartbeat: Heartbeat): Promise<void> {
    const intervention: Intervention = {
      type: "reassign_task",
      workerId: heartbeat.workerId,
      ...(heartbeat.currentTask && { taskId: heartbeat.currentTask }),
      reason: "Worker spinning detected",
      timestamp: Date.now(),
    };

    this.interventions.push(intervention);

    this.events.emit({
      type: "overseer.intervention",
      source: "overseer",
      payload: intervention,
    });

    // Store in memory
    await this.memory.store({
      type: "failure",
      content: `Worker ${heartbeat.workerId} spinning on task ${heartbeat.currentTask}`,
      evidence: [],
      confidence: 0.9,
      tags: ["spinning", "worker-issue"],
      relatedTasks: heartbeat.currentTask ? [heartbeat.currentTask] : [],
    });

    // If task exists, release it
    if (heartbeat.currentTask) {
      this.blackboard.release(heartbeat.currentTask);
      this.blackboard.addNote(heartbeat.currentTask, {
        author: "overseer",
        content: "Released due to worker spinning",
        verified: true,
        confidence: 1,
      });
    }
  }

  /**
   * Handle significant confidence drop
   */
  private async handleConfidenceDrop(heartbeat: Heartbeat): Promise<void> {
    // This indicates the worker may be hallucinating
    if (heartbeat.currentTask) {
      this.blackboard.addNote(heartbeat.currentTask, {
        author: "overseer",
        content: `Confidence verification gap detected: stated ${heartbeat.statedConfidence}, verified ${heartbeat.verifiedConfidence}`,
        verified: true,
        confidence: 1,
      });
    }

    // Store as insight
    await this.memory.store({
      type: "insight",
      content: `Worker ${heartbeat.workerId} showing confidence-verification gap`,
      evidence: [],
      confidence: 0.8,
      tags: ["confidence-gap", "hallucination-risk"],
      relatedTasks: heartbeat.currentTask ? [heartbeat.currentTask] : [],
    });
  }

  /**
   * Handle dead worker
   */
  private async handleDeadWorker(workerId: string): Promise<void> {
    const intervention: Intervention = {
      type: "kill_worker",
      workerId,
      reason: "Heartbeat timeout",
      timestamp: Date.now(),
    };

    this.interventions.push(intervention);

    this.events.emit({
      type: "overseer.intervention",
      source: "overseer",
      payload: intervention,
    });

    // Release any tasks claimed by this worker
    const workerTasks = this.blackboard.getByWorker(workerId);
    for (const task of workerTasks) {
      this.blackboard.release(task.id);
    }

    // Clean up tracking
    this.workerStates.delete(workerId);
    this.lastHeartbeats.delete(workerId);
  }

  /**
   * Escalate to human for intervention
   */
  private async escalateToHuman(
    workerId: string,
    taskId: string,
    reason: string,
  ): Promise<void> {
    const intervention: Intervention = {
      type: "escalate_to_human",
      workerId,
      taskId,
      reason,
      timestamp: Date.now(),
    };

    this.interventions.push(intervention);

    // Request human intervention
    this.humanGateway.requestAsync({
      type: "stuck",
      priority: "high",
      title: `Task requires human intervention`,
      description: `Task ${taskId} has encountered repeated issues: ${reason}`,
      context: {
        workerId,
        taskId,
        reason,
      },
      requester: "overseer",
    });

    this.events.emit({
      type: "overseer.intervention",
      source: "overseer",
      payload: intervention,
    });
  }
}

/**
 * Create a new Overseer instance
 */
export function createOverseer(
  config: Partial<OverseerConfig>,
  blackboard: Blackboard,
  memory: EpisodicMemory,
  events: EventStream,
  strawberry: StrawberryGate,
  humanGateway: HumanGateway,
): Overseer {
  return new OverseerImpl(
    { ...DEFAULT_CONFIG, ...config },
    blackboard,
    memory,
    events,
    strawberry,
    humanGateway,
  );
}
