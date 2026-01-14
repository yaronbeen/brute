#!/usr/bin/env node
/**
 * Constellation CLI for Claude Code Integration
 *
 * This CLI allows Claude Code to interact with Constellation as a task
 * orchestration layer. Claude Code executes tasks, Constellation tracks them.
 */

import { createConstellation } from "../constellation.js";
import * as fs from "fs";
import * as path from "path";

// State file for persistent constellation instance data
const STATE_DIR = ".constellation";
const TASKS_FILE = path.join(STATE_DIR, "tasks.json");
const MEMORY_FILE = path.join(STATE_DIR, "memory.json");
const CONFIG_FILE = path.join(STATE_DIR, "config.json");

type TaskType = "feature" | "bug" | "refactor" | "docs" | "test" | "task";

interface StoredTask {
  id: string;
  title: string;
  description: string;
  type: TaskType;
  priority: number;
  dependencies: string[];
  status: "pending" | "ready" | "claimed" | "completed" | "failed" | "blocked";
  claimedBy?: string;
  result?: string;
  error?: string;
  createdAt: number;
  completedAt?: number;
}

interface StoredMemory {
  id: string;
  type: "decision" | "failure" | "insight" | "relationship" | "question";
  content: string;
  confidence: number;
  tags: string[];
  createdAt: number;
}

interface Config {
  projectName: string;
  projectPath: string;
}

// Ensure state directory exists
function ensureStateDir(): void {
  if (!fs.existsSync(STATE_DIR)) {
    fs.mkdirSync(STATE_DIR, { recursive: true });
  }
}

// Load tasks from file
function loadTasks(): StoredTask[] {
  ensureStateDir();
  if (!fs.existsSync(TASKS_FILE)) {
    return [];
  }
  return JSON.parse(fs.readFileSync(TASKS_FILE, "utf-8"));
}

// Save tasks to file
function saveTasks(tasks: StoredTask[]): void {
  ensureStateDir();
  fs.writeFileSync(TASKS_FILE, JSON.stringify(tasks, null, 2));
}

// Load memory from file
function loadMemory(): StoredMemory[] {
  ensureStateDir();
  if (!fs.existsSync(MEMORY_FILE)) {
    return [];
  }
  return JSON.parse(fs.readFileSync(MEMORY_FILE, "utf-8"));
}

// Save memory to file
function saveMemory(memories: StoredMemory[]): void {
  ensureStateDir();
  fs.writeFileSync(MEMORY_FILE, JSON.stringify(memories, null, 2));
}

// Load config
function loadConfig(): Config {
  ensureStateDir();
  if (!fs.existsSync(CONFIG_FILE)) {
    const defaultConfig: Config = {
      projectName: path.basename(process.cwd()),
      projectPath: process.cwd(),
    };
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(defaultConfig, null, 2));
    return defaultConfig;
  }
  return JSON.parse(fs.readFileSync(CONFIG_FILE, "utf-8"));
}

// Generate simple ID
function generateId(): string {
  return `task-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

// Update task dependencies (mark as ready if deps complete)
function updateTaskStatuses(tasks: StoredTask[]): StoredTask[] {
  const completedIds = new Set(
    tasks.filter((t) => t.status === "completed").map((t) => t.id),
  );

  return tasks.map((task) => {
    if (task.status === "pending") {
      const deps = task.dependencies || [];
      const allDepsComplete = deps.every((depId) => completedIds.has(depId));
      if (allDepsComplete) {
        return { ...task, status: "ready" as const };
      }
    }
    return task;
  });
}

// CLI Commands
const args = process.argv.slice(2);
const command = args[0];

function printHelp(): void {
  console.log(`
CONSTELLATION - Task Orchestration for Claude Code

Usage: npx constellation <command> [options]

TASK COMMANDS:
  tasks                     List all tasks with status
  ready                     List tasks ready for execution
  add <title>               Add a new task
    --desc <description>    Task description
    --type <type>           Task type (feature|bug|refactor|docs|test)
    --priority <1-5>        Priority (1=highest)
    --deps <id1,id2>        Comma-separated dependency IDs

  claim <id>                Claim a task for execution
  complete <id>             Mark task as completed
    --result <text>         Result/output of the task
  fail <id>                 Mark task as failed
    --reason <text>         Failure reason

  show <id>                 Show task details
  delete <id>               Delete a task

MEMORY COMMANDS:
  memory list               List all memories
  memory add <content>      Add a memory
    --type <type>           Memory type (decision|failure|insight|relationship|question)
    --confidence <0-1>      Confidence score
    --tags <t1,t2>          Comma-separated tags
  memory search <query>     Search memories by content/tags

WORKFLOW COMMANDS:
  plan <goal>               Break down a goal into tasks (requires your help)
  stats                     Show project statistics
  dashboard                 Start the web dashboard
  init                      Initialize Constellation in current directory

EXAMPLES:
  npx constellation add "Implement login form" --type feature --priority 1
  npx constellation ready
  npx constellation claim task-123
  npx constellation complete task-123 --result "Created LoginForm component"
  npx constellation memory add "Use React hooks for state" --type decision
`);
}

async function main(): Promise<void> {
  switch (command) {
    case "tasks":
      listTasks();
      break;
    case "ready":
      listReady();
      break;
    case "add":
      addTask();
      break;
    case "claim":
      claimTask();
      break;
    case "complete":
      completeTask();
      break;
    case "fail":
      failTask();
      break;
    case "show":
      showTask();
      break;
    case "delete":
      deleteTask();
      break;
    case "memory":
      handleMemory();
      break;
    case "stats":
      showStats();
      break;
    case "dashboard":
      await startDashboard();
      break;
    case "init":
      initProject();
      break;
    case "plan":
      planGoal();
      break;
    case "help":
    case "--help":
    case "-h":
    case undefined:
      printHelp();
      break;
    default:
      console.error(`Unknown command: ${command}`);
      printHelp();
      process.exit(1);
  }
}

function listTasks(): void {
  let tasks = loadTasks();
  tasks = updateTaskStatuses(tasks);
  saveTasks(tasks);

  if (tasks.length === 0) {
    console.log("No tasks yet. Use 'constellation add <title>' to create one.");
    return;
  }

  console.log("\n TASKS\n" + "=".repeat(60));

  const statusOrder = [
    "claimed",
    "ready",
    "pending",
    "blocked",
    "completed",
    "failed",
  ];
  tasks.sort(
    (a, b) => statusOrder.indexOf(a.status) - statusOrder.indexOf(b.status),
  );

  for (const task of tasks) {
    const statusIcon = {
      pending: "○",
      ready: "◉",
      claimed: "▶",
      completed: "✓",
      failed: "✗",
      blocked: "◌",
    }[task.status];

    const priorityStr = task.priority ? `P${task.priority}` : "P3";
    console.log(
      `${statusIcon} [${task.status.toUpperCase().padEnd(9)}] ${task.id.slice(0, 12)}  ${priorityStr}  ${task.title}`,
    );
  }
  console.log("");
}

function listReady(): void {
  let tasks = loadTasks();
  tasks = updateTaskStatuses(tasks);
  saveTasks(tasks);

  const ready = tasks.filter((t) => t.status === "ready");

  if (ready.length === 0) {
    console.log("No tasks ready for execution.");
    const pending = tasks.filter((t) => t.status === "pending");
    if (pending.length > 0) {
      console.log(
        `(${pending.length} tasks pending - waiting for dependencies)`,
      );
    }
    return;
  }

  console.log("\n READY FOR EXECUTION\n" + "=".repeat(60));

  ready.sort((a, b) => (a.priority || 3) - (b.priority || 3));

  for (const task of ready) {
    console.log(`\n◉ ${task.id}`);
    console.log(`  Title: ${task.title}`);
    if (task.description) {
      console.log(
        `  Desc:  ${task.description.slice(0, 80)}${task.description.length > 80 ? "..." : ""}`,
      );
    }
    console.log(
      `  Type:  ${task.type || "task"}  Priority: ${task.priority || 3}`,
    );
  }
  console.log("\nUse 'constellation claim <id>' to start working on a task.\n");
}

function addTask(): void {
  const title = args[1];
  if (!title) {
    console.error("Error: Title required. Usage: constellation add <title>");
    process.exit(1);
  }

  const tasks = loadTasks();

  // Parse options
  let description = "";
  let type = "task";
  let priority = 3;
  let dependencies: string[] = [];

  for (let i = 2; i < args.length; i++) {
    const arg = args[i];
    const nextArg = args[i + 1];
    if (arg === "--desc" && nextArg) {
      description = nextArg;
      i++;
    } else if (arg === "--type" && nextArg) {
      type = nextArg;
      i++;
    } else if (arg === "--priority" && nextArg) {
      priority = parseInt(nextArg, 10);
      i++;
    } else if (arg === "--deps" && nextArg) {
      dependencies = nextArg.split(",").map((s) => s.trim());
      i++;
    }
  }

  const newTask: StoredTask = {
    id: generateId(),
    title,
    description,
    type: type as TaskType,
    priority,
    dependencies,
    status: dependencies.length > 0 ? "pending" : "ready",
    createdAt: Date.now(),
  };

  tasks.push(newTask);
  saveTasks(updateTaskStatuses(tasks));

  console.log(`✓ Task created: ${newTask.id}`);
  console.log(`  Title: ${title}`);
  console.log(`  Status: ${newTask.status}`);
}

function claimTask(): void {
  const taskId = args[1];
  if (!taskId) {
    console.error("Error: Task ID required. Usage: constellation claim <id>");
    process.exit(1);
  }

  const tasks = loadTasks();
  const task = tasks.find((t) => t.id === taskId || t.id.startsWith(taskId));

  if (!task) {
    console.error(`Error: Task not found: ${taskId}`);
    process.exit(1);
  }

  if (task.status !== "ready") {
    console.error(`Error: Task is not ready (status: ${task.status})`);
    process.exit(1);
  }

  task.status = "claimed";
  task.claimedBy = "claude-code";
  saveTasks(tasks);

  console.log(`\n▶ CLAIMED: ${task.id}\n`);
  console.log(`Title: ${task.title}`);
  if (task.description) {
    console.log(`\nDescription:\n${task.description}`);
  }
  console.log(
    `\nType: ${task.type || "task"}  Priority: ${task.priority || 3}`,
  );

  // Show related memories
  const memories = loadMemory();
  const relatedTags = [task.type, ...task.title.toLowerCase().split(" ")];
  const related = memories
    .filter((m) => m.tags.some((t) => relatedTags.includes(t.toLowerCase())))
    .slice(0, 3);

  if (related.length > 0) {
    console.log("\nRelated Memories:");
    for (const mem of related) {
      console.log(`  - [${mem.type}] ${mem.content.slice(0, 60)}...`);
    }
  }

  console.log(
    "\nWhen done, run: constellation complete " + task.id.slice(0, 12),
  );
}

function completeTask(): void {
  const taskId = args[1];
  if (!taskId) {
    console.error(
      "Error: Task ID required. Usage: constellation complete <id>",
    );
    process.exit(1);
  }

  let tasks = loadTasks();
  const task = tasks.find((t) => t.id === taskId || t.id.startsWith(taskId));

  if (!task) {
    console.error(`Error: Task not found: ${taskId}`);
    process.exit(1);
  }

  // Parse result
  let result = "";
  for (let i = 2; i < args.length; i++) {
    const nextArg = args[i + 1];
    if (args[i] === "--result" && nextArg) {
      result = nextArg;
      i++;
    }
  }

  task.status = "completed";
  task.result = result;
  task.completedAt = Date.now();

  // Update dependent tasks
  tasks = updateTaskStatuses(tasks);
  saveTasks(tasks);

  console.log(`✓ Task completed: ${task.id}`);

  // Check if any tasks became ready
  const nowReady = tasks.filter((t) => t.status === "ready");
  if (nowReady.length > 0) {
    console.log(`\n${nowReady.length} task(s) now ready:`);
    for (const t of nowReady.slice(0, 3)) {
      console.log(`  ◉ ${t.id.slice(0, 12)} - ${t.title}`);
    }
  }
}

function failTask(): void {
  const taskId = args[1];
  if (!taskId) {
    console.error("Error: Task ID required. Usage: constellation fail <id>");
    process.exit(1);
  }

  const tasks = loadTasks();
  const task = tasks.find((t) => t.id === taskId || t.id.startsWith(taskId));

  if (!task) {
    console.error(`Error: Task not found: ${taskId}`);
    process.exit(1);
  }

  // Parse reason
  let reason = "";
  for (let i = 2; i < args.length; i++) {
    const nextArg = args[i + 1];
    if (args[i] === "--reason" && nextArg) {
      reason = nextArg;
      i++;
    }
  }

  task.status = "failed";
  task.error = reason;
  saveTasks(tasks);

  // Add failure to memory
  if (reason) {
    const memories = loadMemory();
    memories.push({
      id: `mem-${Date.now()}`,
      type: "failure",
      content: `Task "${task.title}" failed: ${reason}`,
      confidence: 1.0,
      tags: ["failure", task.type || "task"],
      createdAt: Date.now(),
    });
    saveMemory(memories);
  }

  console.log(`✗ Task failed: ${task.id}`);
  if (reason) {
    console.log(`  Reason: ${reason}`);
    console.log(`  (Added to memory for future reference)`);
  }
}

function showTask(): void {
  const taskId = args[1];
  if (!taskId) {
    console.error("Error: Task ID required. Usage: constellation show <id>");
    process.exit(1);
  }

  const tasks = loadTasks();
  const task = tasks.find((t) => t.id === taskId || t.id.startsWith(taskId));

  if (!task) {
    console.error(`Error: Task not found: ${taskId}`);
    process.exit(1);
  }

  console.log(`\n TASK DETAILS\n` + "=".repeat(60));
  console.log(`ID:          ${task.id}`);
  console.log(`Title:       ${task.title}`);
  console.log(`Status:      ${task.status}`);
  console.log(`Type:        ${task.type || "task"}`);
  console.log(`Priority:    ${task.priority || 3}`);
  console.log(`Created:     ${new Date(task.createdAt).toLocaleString()}`);

  if (task.description) {
    console.log(`\nDescription:\n${task.description}`);
  }

  if (task.dependencies && task.dependencies.length > 0) {
    console.log(`\nDependencies: ${task.dependencies.join(", ")}`);
  }

  if (task.result) {
    console.log(`\nResult:\n${task.result}`);
  }

  if (task.error) {
    console.log(`\nError:\n${task.error}`);
  }
  console.log("");
}

function deleteTask(): void {
  const taskId = args[1];
  if (!taskId) {
    console.error("Error: Task ID required. Usage: constellation delete <id>");
    process.exit(1);
  }

  let tasks = loadTasks();
  const index = tasks.findIndex(
    (t) => t.id === taskId || t.id.startsWith(taskId),
  );

  if (index === -1) {
    console.error(`Error: Task not found: ${taskId}`);
    process.exit(1);
  }

  const deleted = tasks.splice(index, 1)[0]!;
  saveTasks(tasks);

  console.log(`✓ Deleted task: ${deleted.id}`);
}

function handleMemory(): void {
  const subCommand = args[1];

  switch (subCommand) {
    case "list":
      listMemory();
      break;
    case "add":
      addMemory();
      break;
    case "search":
      searchMemory();
      break;
    default:
      console.log("Memory commands: list, add, search");
      console.log("Usage: constellation memory <command>");
  }
}

function listMemory(): void {
  const memories = loadMemory();

  if (memories.length === 0) {
    console.log("No memories stored yet.");
    return;
  }

  console.log("\n MEMORIES\n" + "=".repeat(60));

  const grouped: Record<string, StoredMemory[]> = {};
  for (const mem of memories) {
    if (!grouped[mem.type]) {
      grouped[mem.type] = [];
    }
    grouped[mem.type]!.push(mem);
  }

  for (const [type, mems] of Object.entries(grouped)) {
    console.log(`\n[${type.toUpperCase()}]`);
    for (const mem of mems.slice(-5)) {
      console.log(
        `  • ${mem.content.slice(0, 70)}${mem.content.length > 70 ? "..." : ""}`,
      );
      console.log(
        `    confidence: ${mem.confidence}  tags: ${mem.tags.join(", ")}`,
      );
    }
  }
  console.log("");
}

function addMemory(): void {
  const content = args[2];
  if (!content) {
    console.error(
      "Error: Content required. Usage: constellation memory add <content>",
    );
    process.exit(1);
  }

  const memories = loadMemory();

  // Parse options
  let type: StoredMemory["type"] = "insight";
  let confidence = 0.8;
  let tags: string[] = [];

  for (let i = 3; i < args.length; i++) {
    const nextArg = args[i + 1];
    if (args[i] === "--type" && nextArg) {
      type = nextArg as StoredMemory["type"];
      i++;
    } else if (args[i] === "--confidence" && nextArg) {
      confidence = parseFloat(nextArg);
      i++;
    } else if (args[i] === "--tags" && nextArg) {
      tags = nextArg.split(",").map((s) => s.trim());
      i++;
    }
  }

  const newMemory: StoredMemory = {
    id: `mem-${Date.now()}`,
    type,
    content,
    confidence,
    tags,
    createdAt: Date.now(),
  };

  memories.push(newMemory);
  saveMemory(memories);

  console.log(`✓ Memory added: ${newMemory.id}`);
  console.log(`  Type: ${type}  Confidence: ${confidence}`);
}

function searchMemory(): void {
  const query = args[2];
  if (!query) {
    console.error(
      "Error: Query required. Usage: constellation memory search <query>",
    );
    process.exit(1);
  }

  const memories = loadMemory();
  const queryLower = query.toLowerCase();

  const matches = memories.filter(
    (m) =>
      m.content.toLowerCase().includes(queryLower) ||
      m.tags.some((t) => t.toLowerCase().includes(queryLower)),
  );

  if (matches.length === 0) {
    console.log(`No memories found matching: ${query}`);
    return;
  }

  console.log(`\nFound ${matches.length} matching memories:\n`);
  for (const mem of matches) {
    console.log(`[${mem.type}] ${mem.content}`);
    console.log(
      `  confidence: ${mem.confidence}  tags: ${mem.tags.join(", ")}\n`,
    );
  }
}

function showStats(): void {
  const tasks = loadTasks();
  const memories = loadMemory();
  const config = loadConfig();

  const stats = {
    total: tasks.length,
    ready: tasks.filter((t) => t.status === "ready").length,
    claimed: tasks.filter((t) => t.status === "claimed").length,
    completed: tasks.filter((t) => t.status === "completed").length,
    failed: tasks.filter((t) => t.status === "failed").length,
    pending: tasks.filter((t) => t.status === "pending").length,
  };

  console.log(`\n CONSTELLATION STATS\n` + "=".repeat(60));
  console.log(`Project: ${config.projectName}`);
  console.log(`Path:    ${config.projectPath}\n`);

  console.log(`Tasks:`);
  console.log(`  Total:     ${stats.total}`);
  console.log(`  Ready:     ${stats.ready}`);
  console.log(`  Claimed:   ${stats.claimed}`);
  console.log(`  Completed: ${stats.completed}`);
  console.log(`  Failed:    ${stats.failed}`);
  console.log(`  Pending:   ${stats.pending}`);

  console.log(`\nMemories: ${memories.length}`);

  if (stats.completed > 0) {
    const completionRate = ((stats.completed / stats.total) * 100).toFixed(1);
    console.log(`\nCompletion Rate: ${completionRate}%`);
  }
  console.log("");
}

async function startDashboard(): Promise<void> {
  console.log("Starting Constellation dashboard...");

  const constellation = createConstellation({
    projectPath: process.cwd(),
    maxWorkers: 0, // No workers - Claude Code is the executor
  });

  // Load existing tasks into constellation
  const tasks = loadTasks();
  for (const task of tasks) {
    // We'd need to sync state here
  }

  const url = await constellation.startDashboard();
  console.log(`\n📊 Dashboard running at: ${url}\n`);
  console.log("Press Ctrl+C to stop.\n");

  process.on("SIGINT", async () => {
    constellation.stopDashboard();
    await constellation.stop();
    process.exit(0);
  });

  // Keep alive
  await new Promise(() => {});
}

function initProject(): void {
  ensureStateDir();

  const config: Config = {
    projectName: path.basename(process.cwd()),
    projectPath: process.cwd(),
  };

  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));

  if (!fs.existsSync(TASKS_FILE)) {
    saveTasks([]);
  }

  if (!fs.existsSync(MEMORY_FILE)) {
    saveMemory([]);
  }

  console.log(`✓ Constellation initialized in ${process.cwd()}`);
  console.log(`\nNext steps:`);
  console.log(`  1. Add tasks:    npx constellation add "Your first task"`);
  console.log(`  2. View tasks:   npx constellation ready`);
  console.log(`  3. Claim & work: npx constellation claim <task-id>`);
  console.log(`  4. Complete:     npx constellation complete <task-id>`);
}

function planGoal(): void {
  const goal = args.slice(1).join(" ");
  if (!goal) {
    console.error("Error: Goal required. Usage: constellation plan <goal>");
    process.exit(1);
  }

  console.log(`\n🎯 PLANNING: ${goal}\n`);
  console.log("To break this down into tasks, I need your help!");
  console.log("\nSuggested workflow:");
  console.log("1. Analyze the goal and identify sub-tasks");
  console.log(
    "2. Add each task with: npx constellation add <title> --desc <description>",
  );
  console.log("3. Set dependencies with: --deps <task-id1,task-id2>");
  console.log("4. Start executing with: npx constellation ready");
  console.log("\nExample:");
  console.log(
    `  npx constellation add "Design database schema" --type feature --priority 1`,
  );
  console.log(
    `  npx constellation add "Implement API endpoints" --type feature --priority 2 --deps task-xxx`,
  );
}

main().catch((error) => {
  console.error("Error:", error.message);
  process.exit(1);
});
