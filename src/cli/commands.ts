#!/usr/bin/env node
/**
 * Brute CLI - Command line interface
 */

import { createBrute, type TaskInput } from "../brute.js";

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

  console.log("🌌 Starting Brute...");
  console.log(`   Project: ${projectPath}`);
  console.log(`   Workers: ${maxWorkers}`);

  const brute = createBrute({
    projectPath,
    maxWorkers,
    storagePath: `${projectPath}/.brute/data.db`,
  });

  // Handle graceful shutdown
  process.on("SIGINT", async () => {
    console.log("\n⏹️  Stopping...");
    await brute.stop();
    process.exit(0);
  });

  // Subscribe to events for logging
  brute.getEvents().subscribe(["*"], (event) => {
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

  await brute.start();

  // Start dashboard
  const dashboardUrl = await brute.startDashboard();
  console.log(`📊 Dashboard: ${dashboardUrl}`);
  console.log("✨ Brute running. Press Ctrl+C to stop.\n");

  // Keep process running
  await new Promise(() => {});
}

async function planCommand(args: string[]): Promise<void> {
  const goal = args.join(" ");
  if (!goal) {
    console.error("Please provide a goal to plan.");
    console.error("Usage: brute plan <goal>");
    process.exit(1);
  }

  console.log(`🎯 Planning: ${goal}\n`);

  const brute = createBrute({
    projectPath: process.cwd(),
  });

  try {
    const plan = await brute.planGoal(goal);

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

  await brute.stop();
}

async function statusCommand(): Promise<void> {
  // Try to connect to running brute (future: via socket)
  console.log("📊 Brute Status");
  console.log("   (Status command requires running brute)");
  console.log("   Use 'brute run' to start.");
}

function showHelp(): void {
  console.log(`
🌌 Brute - Agent Orchestration with Observability and Memory

Usage: brute <command> [options]

Commands:
  run [path] [workers]  Start Brute on a project
  plan <goal>           Plan tasks for a goal (without executing)
  status                Show current status
  help                  Show this help message
  version               Show version

Examples:
  brute run                    # Run in current directory
  brute run ./my-project 4     # Run with 4 workers
  brute plan "Add user auth"   # Plan tasks for a feature

Environment Variables:
  ANTHROPIC_API_KEY     API key for Claude (required)
  BRUTE_DEBUG           Set to 'true' for verbose logging

Learn more: https://github.com/your-repo/brute
  `);
}

function showVersion(): void {
  console.log("brute 0.1.0");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
