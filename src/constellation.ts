/**
 * Constellation - Main Orchestrator
 * Coordinates all agents, manages lifecycle, provides unified interface
 */

import { createEventStream, type EventStream } from "./core/events.js";
import {
  createBlackboard,
  type Blackboard,
  type TaskInput,
} from "./core/blackboard.js";
import { createEpisodicMemory, type EpisodicMemory } from "./core/memory.js";
import {
  createStrawberryGate,
  type StrawberryGate,
} from "./core/strawberry.js";
import { createModelGateway, type ModelGateway } from "./core/model-gateway.js";
import { createToolRegistry, type ToolRegistry } from "./core/tools.js";
import { createPromptLibrary, type PromptLibrary } from "./core/prompts.js";
import {
  createContextBuilder,
  type ContextBuilder,
  type ProjectContext,
} from "./core/context-builder.js";
import { createHumanGateway, type HumanGateway } from "./core/human-gateway.js";
import { createStorage, type Storage } from "./storage/sqlite.js";
import { createWorker, type Worker } from "./agents/worker.js";
import { createOverseer, type Overseer } from "./agents/overseer.js";
import { createPlanner, type Planner, type Plan } from "./agents/planner.js";
import { createDreamer, type Dreamer } from "./agents/dreamer.js";
import { createDashboard, type Dashboard } from "./ui/dashboard.js";

export interface ConstellationConfig {
  projectName: string;
  projectPath: string;
  maxWorkers: number;
  strawberryThreshold: number;
  modelBudget: number;
  storagePath: string;
  dashboardPort: number;
  workerConfig?: {
    maxIterations?: number;
    iterationDelayMs?: number;
    heartbeatIntervalMs?: number;
  };
}

export type ConstellationState = "stopped" | "running" | "paused";

export interface Constellation {
  // Lifecycle
  start(initialTasks?: TaskInput[]): Promise<void>;
  stop(): Promise<void>;
  pause(): void;
  resume(): void;

  // Task management
  addTask(task: TaskInput): string;
  addTasks(tasks: TaskInput[]): string[];
  planGoal(goal: string): Promise<Plan>;

  // Dashboard
  startDashboard(): Promise<string>;
  stopDashboard(): void;

  // Queries
  getState(): ConstellationState;
  getStats(): ConstellationStats;
  getPendingTasks(): number;

  // Access to internals
  getEvents(): EventStream;
  getBlackboard(): Blackboard;
  getMemory(): EpisodicMemory;
  getHumanGateway(): HumanGateway;
}

export interface ConstellationStats {
  state: ConstellationState;
  tasksTotal: number;
  tasksCompleted: number;
  tasksPending: number;
  tasksBlocked: number;
  workersActive: number;
  memoriesStored: number;
  modelCalls: number;
  totalCost: number;
}

const DEFAULT_CONFIG: ConstellationConfig = {
  projectName: "unnamed",
  projectPath: process.cwd(),
  maxWorkers: 2,
  strawberryThreshold: 2.0,
  modelBudget: 10.0,
  storagePath: ".constellation/data.db",
  dashboardPort: 3333,
};

/**
 * Constellation implementation
 */
export class ConstellationImpl implements Constellation {
  private state: ConstellationState = "stopped";

  // Core infrastructure
  private events: EventStream;
  private blackboard: Blackboard;
  private memory: EpisodicMemory;
  private strawberry: StrawberryGate;
  private modelGateway: ModelGateway;
  private tools: ToolRegistry;
  private prompts: PromptLibrary;
  private contextBuilder: ContextBuilder;
  private humanGateway: HumanGateway;
  private storage: Storage;

  // Agents
  private workers: Worker[] = [];
  private overseer: Overseer;
  private planner: Planner;
  private dreamer: Dreamer;
  private dashboard: Dashboard | undefined;

  // Config
  private projectContext: ProjectContext;

  constructor(private config: ConstellationConfig) {
    // Initialize core infrastructure
    this.events = createEventStream();
    this.blackboard = createBlackboard(this.events);
    this.strawberry = createStrawberryGate(config.strawberryThreshold);
    this.memory = createEpisodicMemory(this.events, this.strawberry);
    this.modelGateway = createModelGateway(this.events);
    this.tools = createToolRegistry();
    this.prompts = createPromptLibrary();
    this.contextBuilder = createContextBuilder(this.memory, this.prompts);
    this.humanGateway = createHumanGateway(this.events);
    this.storage = createStorage({ path: config.storagePath });

    // Set budget
    this.modelGateway.setBudget(config.modelBudget);

    // Initialize project context
    this.projectContext = {
      name: config.projectName,
      description: `Project at ${config.projectPath}`,
      rootPath: config.projectPath,
      mainLanguages: ["typescript"],
      keyFiles: [],
      conventions: [],
    };

    // Initialize agents
    this.overseer = createOverseer(
      {},
      this.blackboard,
      this.memory,
      this.events,
      this.strawberry,
      this.humanGateway,
    );

    this.planner = createPlanner(
      {},
      this.blackboard,
      this.memory,
      this.events,
      this.modelGateway,
      this.contextBuilder,
    );

    this.dreamer = createDreamer(
      {},
      this.memory,
      this.events,
      this.strawberry,
      this.modelGateway,
    );
  }

  /**
   * Start the constellation
   */
  async start(initialTasks?: TaskInput[]): Promise<void> {
    if (this.state === "running") return;

    // Load initial tasks
    if (initialTasks) {
      for (const task of initialTasks) {
        this.blackboard.createTask(task);
      }
    }

    // Start overseer and dreamer
    this.overseer.start();
    this.dreamer.start();

    // Spawn workers
    for (let i = 0; i < this.config.maxWorkers; i++) {
      const worker = createWorker(
        {
          id: `worker-${i}`,
          ...this.config.workerConfig,
        },
        this.blackboard,
        this.memory,
        this.events,
        this.strawberry,
        this.modelGateway,
        this.tools,
        this.contextBuilder,
        this.projectContext,
      );
      this.workers.push(worker);

      // Start worker in background
      worker.start().catch((err) => {
        console.error(`Worker ${i} error:`, err);
      });
    }

    this.state = "running";
  }

  /**
   * Stop the constellation
   */
  async stop(): Promise<void> {
    if (this.state === "stopped") return;

    // Stop all workers
    for (const worker of this.workers) {
      worker.stop();
    }
    this.workers = [];

    // Stop agents
    this.overseer.stop();
    this.dreamer.stop();

    // Stop dashboard if running
    this.stopDashboard();

    // Persist state
    await this.persistState();

    this.state = "stopped";
  }

  /**
   * Pause (stop workers but keep state)
   */
  pause(): void {
    if (this.state !== "running") return;

    for (const worker of this.workers) {
      worker.stop();
    }
    this.workers = [];

    this.state = "paused";
  }

  /**
   * Resume from paused state
   */
  resume(): void {
    if (this.state !== "paused") return;

    // Respawn workers
    for (let i = 0; i < this.config.maxWorkers; i++) {
      const worker = createWorker(
        {
          id: `worker-${i}`,
          ...this.config.workerConfig,
        },
        this.blackboard,
        this.memory,
        this.events,
        this.strawberry,
        this.modelGateway,
        this.tools,
        this.contextBuilder,
        this.projectContext,
      );
      this.workers.push(worker);
      worker.start().catch((err) => {
        console.error(`Worker ${i} error:`, err);
      });
    }

    this.state = "running";
  }

  /**
   * Add a single task
   */
  addTask(task: TaskInput): string {
    const created = this.blackboard.createTask(task);
    return created.id;
  }

  /**
   * Add multiple tasks
   */
  addTasks(tasks: TaskInput[]): string[] {
    return tasks.map((t) => this.addTask(t));
  }

  /**
   * Plan a high-level goal into tasks
   */
  async planGoal(goal: string): Promise<Plan> {
    const plan = await this.planner.plan(goal, this.projectContext);

    // Add planned tasks to blackboard
    for (const task of plan.tasks) {
      this.blackboard.createTask(task);
    }

    return plan;
  }

  /**
   * Start the dashboard server
   */
  async startDashboard(): Promise<string> {
    if (this.dashboard) {
      return `http://localhost:${this.config.dashboardPort}`;
    }

    this.dashboard = createDashboard(
      { port: this.config.dashboardPort },
      this.events,
      this.blackboard,
      this.memory,
      this.humanGateway,
      this.modelGateway,
    );

    return this.dashboard.start();
  }

  /**
   * Stop the dashboard
   */
  stopDashboard(): void {
    if (this.dashboard) {
      this.dashboard.stop();
      this.dashboard = undefined;
    }
  }

  /**
   * Get current state
   */
  getState(): ConstellationState {
    return this.state;
  }

  /**
   * Get statistics
   */
  getStats(): ConstellationStats {
    const allTasks = this.blackboard.getAll();
    const usage = this.modelGateway.getUsage();

    return {
      state: this.state,
      tasksTotal: allTasks.length,
      tasksCompleted: allTasks.filter((t) => t.status === "completed").length,
      tasksPending: allTasks.filter(
        (t) => t.status === "pending" || t.status === "ready",
      ).length,
      tasksBlocked: allTasks.filter((t) => t.status === "blocked").length,
      workersActive: this.workers.filter((w) => w.getState() !== "idle").length,
      memoriesStored: this.memory.count(),
      modelCalls: usage.calls,
      totalCost: usage.totalCost,
    };
  }

  /**
   * Get number of pending tasks
   */
  getPendingTasks(): number {
    return (
      this.blackboard.getReady().length +
      this.blackboard.getByStatus("claimed").length
    );
  }

  /**
   * Get event stream
   */
  getEvents(): EventStream {
    return this.events;
  }

  /**
   * Get blackboard
   */
  getBlackboard(): Blackboard {
    return this.blackboard;
  }

  /**
   * Get memory
   */
  getMemory(): EpisodicMemory {
    return this.memory;
  }

  /**
   * Get human gateway
   */
  getHumanGateway(): HumanGateway {
    return this.humanGateway;
  }

  /**
   * Persist state to storage
   */
  private async persistState(): Promise<void> {
    // Save events
    for (const event of this.events.query()) {
      this.storage.saveEvent(event);
    }

    // Save tasks
    for (const task of this.blackboard.getAll()) {
      this.storage.saveTask(task);
    }

    // Save memories
    for (const memory of this.memory.export()) {
      this.storage.saveMemory(memory.id, memory);
    }
  }
}

/**
 * Create a new Constellation instance
 */
export function createConstellation(
  config: Partial<ConstellationConfig>,
): Constellation {
  return new ConstellationImpl({ ...DEFAULT_CONFIG, ...config });
}

// Re-export types for convenience
export type { TaskInput, Plan, ProjectContext };
