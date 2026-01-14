#!/usr/bin/env node
/**
 * Constellation CLI - Command line interface
 */

import { createConstellation, type TaskInput } from "../constellation.js";

const args = process.argv.slice(2);
const command = args[0];

async function main(): Promise<void> {
  switch (command) {
    case "run":
      await runCommand(args.slice(1));
      break;
    case "plan":
      await planCommand(args.slice(1));
      break;
    case "status":
      await statusCommand();
      break;
    case "help":
    case "--help":
    case "-h":
      showHelp();
      break;
    case "version":
    case "--version":
    case "-v":
      showVersion();
      break;
    default:
      if (command) {
        console.error(`Unknown command: ${command}`);
      }
      showHelp();
      process.exit(1);
  }
}

async function runCommand(args: string[]): Promise<void> {
  const projectPath = args[0] ?? process.cwd();
  const maxWorkers = parseInt(args[1] ?? "2", 10);

  console.log("🌌 Starting Constellation...");
  console.log(`   Project: ${projectPath}`);
  console.log(`   Workers: ${maxWorkers}`);

  const constellation = createConstellation({
    projectPath,
    maxWorkers,
    storagePath: `${projectPath}/.constellation/data.db`,
  });

  // Handle graceful shutdown
  process.on("SIGINT", async () => {
    console.log("\n⏹️  Stopping...");
    await constellation.stop();
    process.exit(0);
  });

  // Subscribe to events for logging
  constellation.getEvents().subscribe(["*"], (event) => {
    const time = new Date(event.timestamp).toISOString().slice(11, 19);
    switch (event.type) {
      case "task.created":
        console.log(
          `[${time}] 📝 Task created: ${(event.payload as { task: { title: string } }).task.title}`,
        );
        break;
      case "task.claimed":
        console.log(
          `[${time}] 🔒 Task claimed by ${(event.payload as { workerId: string }).workerId}`,
        );
        break;
      case "task.completed":
        console.log(
          `[${time}] ✅ Task completed: ${(event.payload as { taskId: string }).taskId}`,
        );
        break;
      case "task.failed":
        console.log(
          `[${time}] ❌ Task failed: ${(event.payload as { taskId: string }).taskId}`,
        );
        break;
      case "worker.spawned":
        console.log(
          `[${time}] 🚀 Worker spawned: ${(event.payload as { config: { id: string } }).config.id}`,
        );
        break;
      case "overseer.intervention":
        console.log(
          `[${time}] ⚠️  Intervention: ${(event.payload as { reason: string }).reason}`,
        );
        break;
      case "human.request":
        console.log(
          `[${time}] 🙋 Human request: ${(event.payload as { request: { title: string } }).request.title}`,
        );
        break;
    }
  });

  await constellation.start();

  // Start dashboard
  const dashboardUrl = await constellation.startDashboard();
  console.log(`📊 Dashboard: ${dashboardUrl}`);
  console.log("✨ Constellation running. Press Ctrl+C to stop.\n");

  // Keep process running
  await new Promise(() => {});
}

async function planCommand(args: string[]): Promise<void> {
  const goal = args.join(" ");
  if (!goal) {
    console.error("Please provide a goal to plan.");
    console.error("Usage: constellation plan <goal>");
    process.exit(1);
  }

  console.log(`🎯 Planning: ${goal}\n`);

  const constellation = createConstellation({
    projectPath: process.cwd(),
  });

  try {
    const plan = await constellation.planGoal(goal);

    console.log("📋 Generated Plan:");
    console.log(`   Goal: ${plan.goal}`);
    console.log(`   Tasks: ${plan.tasks.length}`);
    console.log(
      `   Estimated Complexity: ${plan.estimatedComplexity.toFixed(1)}/5`,
    );
    console.log("\n   Tasks:");
    plan.tasks.forEach((task, i) => {
      console.log(`   ${i + 1}. ${task.title}`);
      console.log(`      ${task.description.slice(0, 80)}...`);
    });

    if (plan.assumptions.length > 0) {
      console.log("\n   Assumptions:");
      plan.assumptions.forEach((a) => console.log(`   - ${a}`));
    }

    if (plan.questions.length > 0) {
      console.log("\n   Questions:");
      plan.questions.forEach((q) => console.log(`   - ${q}`));
    }
  } catch (error) {
    console.error("Planning failed:", error);
    process.exit(1);
  }

  await constellation.stop();
}

async function statusCommand(): Promise<void> {
  // Try to connect to running constellation (future: via socket)
  console.log("📊 Constellation Status");
  console.log("   (Status command requires running constellation)");
  console.log("   Use 'constellation run' to start.");
}

function showHelp(): void {
  console.log(`
🌌 Constellation - Agent Orchestration with Observability and Memory

Usage: constellation <command> [options]

Commands:
  run [path] [workers]  Start Constellation on a project
  plan <goal>           Plan tasks for a goal (without executing)
  status                Show current status
  help                  Show this help message
  version               Show version

Examples:
  constellation run                    # Run in current directory
  constellation run ./my-project 4     # Run with 4 workers
  constellation plan "Add user auth"   # Plan tasks for a feature

Environment Variables:
  ANTHROPIC_API_KEY     API key for Claude (required)
  CONSTELLATION_DEBUG   Set to 'true' for verbose logging

Learn more: https://github.com/your-repo/constellation
  `);
}

function showVersion(): void {
  console.log("constellation 0.1.0");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
