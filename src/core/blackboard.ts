/**
 * Blackboard - Beads-inspired Task Graph
 * Tasks live here until done. Every state change emits an event.
 */

import { v4 as uuid } from "uuid";
import type { EventStream } from "./events.js";

export type TaskStatus =
  | "pending"
  | "ready"
  | "claimed"
  | "blocked"
  | "completed"
  | "failed";

export type ArtifactType = "file" | "commit" | "test_result" | "decision";

export interface Artifact {
  type: ArtifactType;
  path?: string;
  sha?: string;
  content?: string;
  verified: boolean;
  confidence: number;
}

export interface Note {
  timestamp: number;
  author: string;
  content: string;
  verified: boolean;
  confidence: number;
}

export interface Task {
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
}

export type TaskInput = Omit<Task, "id" | "status" | "artifacts" | "notes">;

export interface Blackboard {
  // Task management
  createTask(task: TaskInput): Task;
  getTask(id: string): Task | undefined;
  updateTask(id: string, updates: Partial<Task>): Task | undefined;
  deleteTask(id: string): boolean;

  // Queries
  getAll(): Task[];
  getReady(): Task[];
  getBlocked(): Task[];
  getByStatus(status: TaskStatus): Task[];
  getByWorker(workerId: string): Task[];

  // Claims
  claim(taskId: string, workerId: string): boolean;
  release(taskId: string): void;

  // Artifacts & Notes
  addArtifact(taskId: string, artifact: Artifact): void;
  addNote(taskId: string, note: Omit<Note, "timestamp">): void;

  // Persistence
  export(): Task[];
  import(tasks: Task[]): void;
}

/**
 * In-memory Blackboard implementation
 * Emits events on all state changes
 */
export class BlackboardImpl implements Blackboard {
  private tasks: Map<string, Task> = new Map();

  constructor(private events: EventStream) {}

  /**
   * Create a new task
   */
  createTask(input: TaskInput): Task {
    const id = `bd-${uuid().slice(0, 8)}`;

    // Determine initial status based on dependencies
    const status = this.computeStatus(input.dependencies);

    const task: Task = {
      id,
      title: input.title,
      description: input.description,
      status,
      priority: input.priority,
      dependencies: [...input.dependencies],
      artifacts: [],
      notes: [],
      ...(input.blockedBy !== undefined && { blockedBy: input.blockedBy }),
    };

    this.tasks.set(id, task);

    this.events.emit({
      type: "task.created",
      source: "blackboard",
      payload: { task },
    });

    return task;
  }

  /**
   * Get a task by ID
   */
  getTask(id: string): Task | undefined {
    return this.tasks.get(id);
  }

  /**
   * Update a task
   */
  updateTask(id: string, updates: Partial<Task>): Task | undefined {
    const task = this.tasks.get(id);
    if (!task) return undefined;

    // Apply updates
    const updated: Task = {
      ...task,
      ...updates,
      // Don't allow overwriting core fields
      id: task.id,
      artifacts: updates.artifacts ?? task.artifacts,
      notes: updates.notes ?? task.notes,
    };

    this.tasks.set(id, updated);

    // Emit appropriate event based on status change
    if (updates.status && updates.status !== task.status) {
      this.emitStatusEvent(updated, task.status);
    }

    // Recompute dependent task statuses
    this.recomputeDependentStatuses(id);

    return updated;
  }

  /**
   * Delete a task
   */
  deleteTask(id: string): boolean {
    return this.tasks.delete(id);
  }

  /**
   * Get all tasks
   */
  getAll(): Task[] {
    return Array.from(this.tasks.values());
  }

  /**
   * Get tasks that are ready to be worked on
   * (all dependencies completed, not claimed)
   */
  getReady(): Task[] {
    return Array.from(this.tasks.values())
      .filter((t) => t.status === "ready")
      .sort((a, b) => b.priority - a.priority);
  }

  /**
   * Get blocked tasks
   */
  getBlocked(): Task[] {
    return Array.from(this.tasks.values()).filter(
      (t) => t.status === "blocked",
    );
  }

  /**
   * Get tasks by status
   */
  getByStatus(status: TaskStatus): Task[] {
    return Array.from(this.tasks.values()).filter((t) => t.status === status);
  }

  /**
   * Get tasks claimed by a worker
   */
  getByWorker(workerId: string): Task[] {
    return Array.from(this.tasks.values()).filter(
      (t) => t.claimedBy === workerId,
    );
  }

  /**
   * Claim a task for a worker
   * Returns true if claim successful, false if task not available
   */
  claim(taskId: string, workerId: string): boolean {
    const task = this.tasks.get(taskId);
    if (!task) return false;
    if (task.status !== "ready") return false;
    if (task.claimedBy) return false;

    const updated: Task = {
      ...task,
      status: "claimed",
      claimedBy: workerId,
      claimedAt: Date.now(),
    };

    this.tasks.set(taskId, updated);

    this.events.emit({
      type: "task.claimed",
      source: "blackboard",
      payload: { taskId, workerId },
    });

    return true;
  }

  /**
   * Release a claimed task back to ready
   */
  release(taskId: string): void {
    const task = this.tasks.get(taskId);
    if (!task) return;
    if (task.status !== "claimed") return;

    // Create new task without claimed fields
    const { claimedBy, claimedAt, ...rest } = task;
    const updated: Task = {
      ...rest,
      status: "ready",
    };

    this.tasks.set(taskId, updated);

    this.events.emit({
      type: "task.released",
      source: "blackboard",
      payload: { taskId },
    });
  }

  /**
   * Add an artifact to a task
   */
  addArtifact(taskId: string, artifact: Artifact): void {
    const task = this.tasks.get(taskId);
    if (!task) return;

    const updated: Task = {
      ...task,
      artifacts: [...task.artifacts, artifact],
    };

    this.tasks.set(taskId, updated);
  }

  /**
   * Add a note to a task
   */
  addNote(taskId: string, note: Omit<Note, "timestamp">): void {
    const task = this.tasks.get(taskId);
    if (!task) return;

    const fullNote: Note = {
      ...note,
      timestamp: Date.now(),
    };

    const updated: Task = {
      ...task,
      notes: [...task.notes, fullNote],
    };

    this.tasks.set(taskId, updated);
  }

  /**
   * Export all tasks for persistence
   */
  export(): Task[] {
    return Array.from(this.tasks.values());
  }

  /**
   * Import tasks (for recovery)
   */
  import(tasks: Task[]): void {
    this.tasks.clear();
    for (const task of tasks) {
      this.tasks.set(task.id, task);
    }
  }

  /**
   * Compute task status based on dependencies
   */
  private computeStatus(dependencies: string[]): TaskStatus {
    if (dependencies.length === 0) {
      return "ready";
    }

    const allDepsCompleted = dependencies.every((depId) => {
      const dep = this.tasks.get(depId);
      return dep?.status === "completed";
    });

    return allDepsCompleted ? "ready" : "pending";
  }

  /**
   * Recompute statuses of tasks that depend on the given task
   */
  private recomputeDependentStatuses(completedTaskId: string): void {
    for (const task of this.tasks.values()) {
      if (task.status !== "pending") continue;
      if (!task.dependencies.includes(completedTaskId)) continue;

      const newStatus = this.computeStatus(task.dependencies);
      if (newStatus !== task.status) {
        this.tasks.set(task.id, { ...task, status: newStatus });
      }
    }
  }

  /**
   * Emit the appropriate event for a status change
   */
  private emitStatusEvent(task: Task, oldStatus: TaskStatus): void {
    const eventMap: Record<TaskStatus, string> = {
      pending: "task.created",
      ready: "task.released",
      claimed: "task.claimed",
      blocked: "task.blocked",
      completed: "task.completed",
      failed: "task.failed",
    };

    const eventType = eventMap[task.status];
    if (eventType) {
      this.events.emit({
        type: eventType as "task.completed",
        source: "blackboard",
        payload: { task, previousStatus: oldStatus },
      });
    }
  }
}

/**
 * Create a new Blackboard instance
 */
export function createBlackboard(events: EventStream): Blackboard {
  return new BlackboardImpl(events);
}
