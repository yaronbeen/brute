/**
 * Planner Agent - Task Decomposition
 * Breaks down high-level goals into concrete, implementable tasks
 */

import type { EventStream } from "../core/events.js";
import type { Blackboard, TaskInput } from "../core/blackboard.js";
import type { EpisodicMemory } from "../core/memory.js";
import type { ModelGateway } from "../core/model-gateway.js";
import type {
  ContextBuilder,
  ProjectContext,
} from "../core/context-builder.js";

export interface PlannerConfig {
  maxTaskDepth: number;
  minTaskGranularity: "function" | "file" | "feature";
  planningModel: string;
}

export interface Plan {
  goal: string;
  tasks: TaskInput[];
  dependencies: Map<string, string[]>;
  estimatedComplexity: number;
  assumptions: string[];
  questions: string[];
}

export interface Planner {
  plan(goal: string, projectContext: ProjectContext): Promise<Plan>;
  refine(plan: Plan, feedback: string): Promise<Plan>;
}

const DEFAULT_CONFIG: PlannerConfig = {
  maxTaskDepth: 3,
  minTaskGranularity: "file",
  planningModel: "default",
};

/**
 * Planner implementation
 */
export class PlannerImpl implements Planner {
  constructor(
    private config: PlannerConfig,
    private blackboard: Blackboard,
    private memory: EpisodicMemory,
    private events: EventStream,
    private modelGateway: ModelGateway,
    private contextBuilder: ContextBuilder,
  ) {}

  /**
   * Generate a plan for a goal
   */
  async plan(goal: string, projectContext: ProjectContext): Promise<Plan> {
    // Build context for planning
    const context = await this.contextBuilder.buildPlannerContext(
      goal,
      projectContext,
    );

    // Call model to generate plan
    const response = await this.modelGateway.complete({
      systemPrompt: context.systemPrompt,
      prompt: context.taskPrompt,
      model: this.config.planningModel,
    });

    // Parse the response
    const plan = this.parsePlanResponse(goal, response.content);

    // Validate plan
    this.validatePlan(plan);

    // Store planning decision in memory
    await this.memory.store({
      type: "decision",
      content: `Planned "${goal}" as ${plan.tasks.length} tasks`,
      evidence: [],
      confidence: 0.8,
      tags: ["planning"],
      relatedTasks: [],
    });

    // Emit plan event
    this.events.emit({
      type: "plan.created",
      source: "planner",
      payload: { plan },
    });

    return plan;
  }

  /**
   * Refine an existing plan based on feedback
   */
  async refine(plan: Plan, feedback: string): Promise<Plan> {
    const prompt = `
Original plan for: ${plan.goal}

Tasks:
${plan.tasks.map((t, i) => `${i + 1}. ${t.title}: ${t.description}`).join("\n")}

Feedback: ${feedback}

Please revise the plan based on this feedback. Output as JSON array of tasks.
    `;

    const response = await this.modelGateway.complete({
      prompt,
      model: this.config.planningModel,
    });

    const refinedPlan = this.parsePlanResponse(plan.goal, response.content);

    this.events.emit({
      type: "plan.revised",
      source: "planner",
      payload: { originalPlan: plan, refinedPlan, feedback },
    });

    return refinedPlan;
  }

  /**
   * Parse model response into a Plan
   */
  private parsePlanResponse(goal: string, content: string): Plan {
    // Try to extract JSON from response
    const jsonMatch = content.match(/\[[\s\S]*\]/);
    if (!jsonMatch) {
      // If no JSON, create a single task from the response
      return {
        goal,
        tasks: [
          {
            title: goal,
            description: content,
            priority: 50,
            dependencies: [],
          },
        ],
        dependencies: new Map(),
        estimatedComplexity: 3,
        assumptions: [],
        questions: [],
      };
    }

    try {
      const tasksJson = JSON.parse(jsonMatch[0]) as Array<{
        title: string;
        description: string;
        dependencies?: string[];
        estimated_complexity?: number;
      }>;

      const tasks: TaskInput[] = [];
      const dependencies = new Map<string, string[]>();
      let totalComplexity = 0;

      for (let i = 0; i < tasksJson.length; i++) {
        const t = tasksJson[i]!;
        const taskId = `plan-task-${i}`;

        tasks.push({
          title: t.title,
          description: t.description,
          priority: 100 - i * 5, // Higher priority for earlier tasks
          dependencies: [],
          ...(t.dependencies && { blockedBy: t.dependencies.join(", ") }),
        });

        if (t.dependencies) {
          dependencies.set(taskId, t.dependencies);
        }

        totalComplexity += t.estimated_complexity ?? 2;
      }

      return {
        goal,
        tasks,
        dependencies,
        estimatedComplexity: totalComplexity / tasks.length,
        assumptions: this.extractAssumptions(content),
        questions: this.extractQuestions(content),
      };
    } catch {
      // Fallback to single task
      return {
        goal,
        tasks: [
          {
            title: goal,
            description: content,
            priority: 50,
            dependencies: [],
          },
        ],
        dependencies: new Map(),
        estimatedComplexity: 3,
        assumptions: [],
        questions: [],
      };
    }
  }

  /**
   * Validate plan for circular dependencies
   */
  private validatePlan(plan: Plan): void {
    this.detectCycles(plan.dependencies);
  }

  /**
   * Detect circular dependencies
   */
  private detectCycles(deps: Map<string, string[]>): void {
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

  /**
   * Extract assumptions from plan response
   */
  private extractAssumptions(content: string): string[] {
    const match = content.match(/ASSUMPTIONS?:?\s*(.+?)(?=QUESTIONS?:|$)/is);
    if (!match) return [];
    return match[1]!
      .split(/[\n,]/)
      .map((a) => a.trim())
      .filter((a) => a.length > 0);
  }

  /**
   * Extract questions from plan response
   */
  private extractQuestions(content: string): string[] {
    const match = content.match(/QUESTIONS?:?\s*(.+?)$/is);
    if (!match) return [];
    return match[1]!
      .split(/[\n,]/)
      .map((q) => q.trim())
      .filter((q) => q.length > 0);
  }
}

/**
 * Create a new Planner instance
 */
export function createPlanner(
  config: Partial<PlannerConfig>,
  blackboard: Blackboard,
  memory: EpisodicMemory,
  events: EventStream,
  modelGateway: ModelGateway,
  contextBuilder: ContextBuilder,
): Planner {
  return new PlannerImpl(
    { ...DEFAULT_CONFIG, ...config },
    blackboard,
    memory,
    events,
    modelGateway,
    contextBuilder,
  );
}
