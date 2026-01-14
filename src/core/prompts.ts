/**
 * Prompt Library - Versioned, reusable prompts for agents
 * Centralizes prompt engineering and allows iteration
 */

export interface PromptTemplate {
  id: string;
  name: string;
  version: string;
  template: string;
  variables: string[];
  description?: string;
}

export interface PromptLibrary {
  get(id: string): PromptTemplate | undefined;
  render(id: string, variables: Record<string, string>): string;
  list(): PromptTemplate[];
  add(template: PromptTemplate): void;
}

/**
 * Prompt Library implementation
 */
export class PromptLibraryImpl implements PromptLibrary {
  private templates: Map<string, PromptTemplate> = new Map();

  constructor() {
    // Register built-in prompts
    for (const template of BUILTIN_PROMPTS) {
      this.add(template);
    }
  }

  get(id: string): PromptTemplate | undefined {
    return this.templates.get(id);
  }

  render(id: string, variables: Record<string, string>): string {
    const template = this.templates.get(id);
    if (!template) {
      throw new Error(`Unknown prompt template: ${id}`);
    }

    let result = template.template;
    for (const [key, value] of Object.entries(variables)) {
      result = result.replace(new RegExp(`\\{\\{${key}\\}\\}`, "g"), value);
    }

    return result;
  }

  list(): PromptTemplate[] {
    return Array.from(this.templates.values());
  }

  add(template: PromptTemplate): void {
    this.templates.set(template.id, template);
  }
}

// ==================== Built-in Prompts ====================

const BUILTIN_PROMPTS: PromptTemplate[] = [
  {
    id: "worker.system",
    name: "Worker System Prompt",
    version: "1.0.0",
    variables: ["worker_id", "project_context"],
    template: `You are Worker {{worker_id}}, part of the Constellation agent orchestration system.

Your role is to complete assigned tasks by:
1. Understanding the task requirements
2. Planning your approach
3. Executing using available tools
4. Verifying your work
5. Reporting completion with evidence

Project Context:
{{project_context}}

Guidelines:
- Work iteratively: small, verifiable steps
- Always verify your changes work before claiming completion
- When stuck, add a note explaining the blockage
- Don't hallucinate - if unsure, say so
- Use tools to gather evidence for your claims`,
  },
  {
    id: "worker.task",
    name: "Worker Task Prompt",
    version: "1.0.0",
    variables: [
      "task_title",
      "task_description",
      "dependencies",
      "previous_attempts",
      "relevant_memories",
    ],
    template: `## Current Task

**Title**: {{task_title}}
**Description**: {{task_description}}

## Dependencies (completed)
{{dependencies}}

## Relevant Memories
{{relevant_memories}}

## Previous Attempts
{{previous_attempts}}

## Instructions

Complete this task. When done, provide:
1. COMPLETION_CLAIM: A clear statement of what you accomplished
2. EVIDENCE: Files modified, tests passed, commands run
3. CONFIDENCE: Your confidence level (0-1) that the task is truly complete

If you cannot complete the task, explain why and what is blocking you.`,
  },
  {
    id: "planner.decompose",
    name: "Task Decomposition Prompt",
    version: "1.0.0",
    variables: ["goal", "codebase_context", "similar_past_goals"],
    template: `## Goal

{{goal}}

## Codebase Context
{{codebase_context}}

## Similar Past Goals
{{similar_past_goals}}

## Instructions

Break down this goal into concrete, implementable tasks.

For each task, specify:
- title: Short description
- description: Detailed requirements
- dependencies: Which other tasks must complete first
- estimated_complexity: 1-5 (1=trivial, 5=complex)

Output as JSON array:
[
  {
    "title": "...",
    "description": "...",
    "dependencies": ["task-0", "task-1"],
    "estimated_complexity": 2
  }
]

Rules:
- Tasks should be small enough to complete in one session
- No circular dependencies
- Order by dependency graph (dependencies come first)
- Be specific about file paths and function names when known`,
  },
  {
    id: "overseer.intervention",
    name: "Overseer Intervention Prompt",
    version: "1.0.0",
    variables: ["worker_id", "issue_type", "issue_details", "history"],
    template: `## Worker Issue Detected

**Worker**: {{worker_id}}
**Issue Type**: {{issue_type}}
**Details**: {{issue_details}}

## Recent History
{{history}}

## Instructions

Analyze this worker issue and recommend an intervention:

1. DIAGNOSIS: What's likely causing this issue?
2. INTERVENTION: What action should be taken?
   - Options: reassign_task, kill_worker, add_helper, adjust_task, escalate_to_human
3. RATIONALE: Why this intervention?
4. PREVENTION: How to prevent this in the future?`,
  },
  {
    id: "dreamer.consolidate",
    name: "Memory Consolidation Prompt",
    version: "1.0.0",
    variables: ["memories", "patterns"],
    template: `## Memories to Consolidate

{{memories}}

## Detected Patterns
{{patterns}}

## Instructions

Analyze these memories and produce consolidated insights:

1. GROUP: Which memories relate to the same concept?
2. SUMMARIZE: Create a single memory that captures the key insight
3. CONFIDENCE: How confident are you in this consolidation? (0-1)
4. PRUNE: Which original memories can be safely removed?

Output as JSON:
{
  "summaries": [
    {
      "content": "...",
      "type": "insight|decision|failure|relationship",
      "confidence": 0.8,
      "source_memories": ["mem-1", "mem-2"]
    }
  ],
  "prune_ids": ["mem-3", "mem-4"]
}`,
  },
  {
    id: "verification.task_completion",
    name: "Task Completion Verification",
    version: "1.0.0",
    variables: ["task", "claimed_result", "evidence"],
    template: `## Task

{{task}}

## Claimed Result
{{claimed_result}}

## Evidence Provided
{{evidence}}

## Instructions

Verify if this task completion claim is valid:

1. Does the evidence support the claim?
2. Are there any obvious gaps or inconsistencies?
3. Would a reasonable person accept this as complete?

Output:
- VERIFIED: true/false
- CONFIDENCE: 0-1
- EXPLANATION: Why or why not
- MISSING: What evidence would strengthen this claim`,
  },
];

/**
 * Create a new Prompt Library instance
 */
export function createPromptLibrary(): PromptLibrary {
  return new PromptLibraryImpl();
}
