/**
 * Constellation - Agent Orchestration with Observability and Memory
 *
 * Combining Ralph Wiggum (iteration), Beads (task memory), GSD (context engineering),
 * and Strawberry (hallucination detection) into a unified system.
 */

// Core exports
export {
  createEventStream,
  type EventStream,
  type Event,
  type EventType,
} from "./core/events.js";
export {
  createBlackboard,
  type Blackboard,
  type Task,
  type TaskInput,
  type TaskStatus,
} from "./core/blackboard.js";
export {
  createEpisodicMemory,
  type EpisodicMemory,
  type Memory,
  type MemoryType,
} from "./core/memory.js";
export {
  createStrawberryGate,
  type StrawberryGate,
  type VerificationResult,
} from "./core/strawberry.js";
export {
  createModelGateway,
  type ModelGateway,
  type CompletionRequest,
  type CompletionResult,
} from "./core/model-gateway.js";
export {
  createToolRegistry,
  type ToolRegistry,
  type Tool,
  type ToolResult,
} from "./core/tools.js";
export {
  createPromptLibrary,
  type PromptLibrary,
  type PromptTemplate,
} from "./core/prompts.js";
export {
  createContextBuilder,
  type ContextBuilder,
  type ProjectContext,
  type BuiltContext,
} from "./core/context-builder.js";
export {
  createHumanGateway,
  type HumanGateway,
  type HumanRequest,
  type HumanResponse,
} from "./core/human-gateway.js";

// Storage exports
export {
  createStorage,
  createMemoryStorage,
  type Storage,
} from "./storage/sqlite.js";

// Agent exports
export {
  createWorker,
  type Worker,
  type WorkerConfig,
  type WorkerState,
} from "./agents/worker.js";
export {
  createOverseer,
  type Overseer,
  type OverseerConfig,
  type Intervention,
} from "./agents/overseer.js";
export {
  createPlanner,
  type Planner,
  type Plan,
  type PlannerConfig,
} from "./agents/planner.js";
export {
  createDreamer,
  type Dreamer,
  type DreamCycleConfig,
  type DreamResult,
} from "./agents/dreamer.js";

// Main orchestrator
export {
  createConstellation,
  type Constellation,
  type ConstellationConfig,
  type ConstellationState,
  type ConstellationStats,
} from "./constellation.js";

// UI exports
export {
  createDashboard,
  type Dashboard,
  type DashboardConfig,
  type DashboardState,
} from "./ui/dashboard.js";
