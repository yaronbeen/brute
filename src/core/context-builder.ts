/**
 * Context Builder - Smart context assembly for agents
 * Inspired by GSD's fresh context approach - prevent context rot
 */

import type { Task } from "./blackboard.js";
import type { Memory, EpisodicMemory, MemoryType } from "./memory.js";
import type { PromptLibrary } from "./prompts.js";

export interface ProjectContext {
  name: string;
  description: string;
  rootPath: string;
  mainLanguages: string[];
  keyFiles: string[];
  conventions: string[];
}

export interface ContextConfig {
  maxMemories: number;
  maxTokenEstimate: number;
  includeRecentEvents: boolean;
  relevanceThreshold: number;
}

export interface BuiltContext {
  systemPrompt: string;
  taskPrompt: string;
  tokenEstimate: number;
  includedMemories: string[];
}

export interface ContextBuilder {
  buildWorkerContext(
    task: Task,
    workerId: string,
    projectContext: ProjectContext,
  ): Promise<BuiltContext>;

  buildPlannerContext(
    goal: string,
    projectContext: ProjectContext,
  ): Promise<BuiltContext>;

  buildOverseerContext(
    workerId: string,
    issue: string,
    history: string[],
  ): Promise<BuiltContext>;
}

const DEFAULT_CONFIG: ContextConfig = {
  maxMemories: 10,
  maxTokenEstimate: 8000,
  includeRecentEvents: true,
  relevanceThreshold: 0.5,
};

/**
 * Context Builder implementation
 */
export class ContextBuilderImpl implements ContextBuilder {
  constructor(
    private memory: EpisodicMemory,
    private prompts: PromptLibrary,
    private config: ContextConfig = DEFAULT_CONFIG,
  ) {}

  /**
   * Build context for a worker executing a task
   * Fresh context per iteration - key insight from GSD
   */
  async buildWorkerContext(
    task: Task,
    workerId: string,
    projectContext: ProjectContext,
  ): Promise<BuiltContext> {
    // Query relevant memories for this task
    const relevantMemories = this.queryRelevantMemories(task);

    // Format dependencies
    const dependencyContext =
      task.dependencies.map((depId) => `- ${depId}`).join("\n") || "None";

    // Format previous attempts
    const previousAttempts =
      task.notes.map((n) => `- [${n.author}] ${n.content}`).join("\n") ||
      "None";

    // Format relevant memories
    const memoryContext =
      relevantMemories
        .map(
          (m) =>
            `- [${m.type}] ${m.content} (confidence: ${m.confidence.toFixed(2)})`,
        )
        .join("\n") || "None";

    // Build system prompt
    const systemPrompt = this.prompts.render("worker.system", {
      worker_id: workerId,
      project_context: this.formatProjectContext(projectContext),
    });

    // Build task prompt
    const taskPrompt = this.prompts.render("worker.task", {
      task_title: task.title,
      task_description: task.description,
      dependencies: dependencyContext,
      previous_attempts: previousAttempts,
      relevant_memories: memoryContext,
    });

    // Estimate tokens (rough: ~4 chars per token)
    const tokenEstimate = Math.ceil(
      (systemPrompt.length + taskPrompt.length) / 4,
    );

    return {
      systemPrompt,
      taskPrompt,
      tokenEstimate,
      includedMemories: relevantMemories.map((m) => m.id),
    };
  }

  /**
   * Build context for task decomposition
   */
  async buildPlannerContext(
    goal: string,
    projectContext: ProjectContext,
  ): Promise<BuiltContext> {
    // Query memories related to similar past goals
    const similarGoals = this.memory.query({
      type: ["decision", "insight"] as MemoryType[],
      semantic: goal,
      limit: 5,
    });

    // Format memories
    const memoryContext =
      similarGoals.map((m) => `- ${m.content}`).join("\n") || "None";

    // Build system prompt (reuse worker system with planning context)
    const systemPrompt = this.prompts.render("worker.system", {
      worker_id: "planner",
      project_context: this.formatProjectContext(projectContext),
    });

    // Build planning prompt
    const taskPrompt = this.prompts.render("planner.decompose", {
      goal,
      codebase_context: this.formatProjectContext(projectContext),
      similar_past_goals: memoryContext,
    });

    const tokenEstimate = Math.ceil(
      (systemPrompt.length + taskPrompt.length) / 4,
    );

    return {
      systemPrompt,
      taskPrompt,
      tokenEstimate,
      includedMemories: similarGoals.map((m) => m.id),
    };
  }

  /**
   * Build context for overseer intervention
   */
  async buildOverseerContext(
    workerId: string,
    issue: string,
    history: string[],
  ): Promise<BuiltContext> {
    // Query memories about past interventions
    const pastInterventions = this.memory.query({
      type: ["decision", "failure"] as MemoryType[],
      tags: ["intervention", "worker-issue"],
      limit: 5,
    });

    // Build system prompt
    const systemPrompt = this.prompts.render("worker.system", {
      worker_id: "overseer",
      project_context: "Overseer supervising worker execution",
    });

    // Build intervention prompt
    const taskPrompt = this.prompts.render("overseer.intervention", {
      worker_id: workerId,
      issue_type: this.classifyIssue(issue),
      issue_details: issue,
      history: history.join("\n"),
    });

    const tokenEstimate = Math.ceil(
      (systemPrompt.length + taskPrompt.length) / 4,
    );

    return {
      systemPrompt,
      taskPrompt,
      tokenEstimate,
      includedMemories: pastInterventions.map((m) => m.id),
    };
  }

  /**
   * Query memories relevant to a task
   */
  private queryRelevantMemories(task: Task): Memory[] {
    const memories: Memory[] = [];

    // Get memories tagged with this task or its dependencies
    const taskTags = [task.id, ...task.dependencies];
    if (taskTags.length > 0) {
      const related = this.memory.query({
        tags: taskTags,
        limit: this.config.maxMemories / 2,
      });
      memories.push(...related);
    }

    // Semantic search on task title + description
    const semantic = this.memory.query({
      semantic: `${task.title} ${task.description}`,
      minConfidence: this.config.relevanceThreshold,
      limit: this.config.maxMemories / 2,
    });
    memories.push(...semantic);

    // Deduplicate
    const seen = new Set<string>();
    return memories.filter((m) => {
      if (seen.has(m.id)) return false;
      seen.add(m.id);
      return true;
    });
  }

  /**
   * Format project context for prompts
   */
  private formatProjectContext(ctx: ProjectContext): string {
    return `
Project: ${ctx.name}
Description: ${ctx.description}
Root: ${ctx.rootPath}
Languages: ${ctx.mainLanguages.join(", ")}
Key Files: ${ctx.keyFiles.join(", ")}
Conventions: ${ctx.conventions.join("; ")}
    `.trim();
  }

  /**
   * Classify the type of worker issue
   */
  private classifyIssue(issue: string): string {
    const lower = issue.toLowerCase();
    if (lower.includes("spin") || lower.includes("repeat")) return "spinning";
    if (lower.includes("stuck") || lower.includes("block")) return "blocked";
    if (lower.includes("fail") || lower.includes("error")) return "failure";
    if (lower.includes("timeout") || lower.includes("slow")) return "timeout";
    return "unknown";
  }
}

/**
 * Create a new Context Builder instance
 */
export function createContextBuilder(
  memory: EpisodicMemory,
  prompts: PromptLibrary,
  config?: ContextConfig,
): ContextBuilder {
  return new ContextBuilderImpl(memory, prompts, config);
}
