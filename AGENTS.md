# Constellation - Agent Instructions

This document teaches Claude Code how to use and work with the Constellation agent orchestration framework.

## Overview

Constellation is a unified agent orchestration framework combining:

- **Ralph Wiggum** - Iterative execution loop with fresh context
- **Beads** - Task memory and dependency graph
- **GSD (Get Shit Done)** - Context engineering principles
- **Strawberry** - Information-theoretic hallucination detection

## Architecture

```
                    Constellation
                         |
          +--------------+--------------+
          |              |              |
      EventStream   Blackboard      Memory
          |              |              |
          v              v              v
   [All Events]  [Task Graph]   [Episodic Store]
          |              |              |
          +------+-------+------+-------+
                 |              |
             Workers        Dreamer
                 |              |
                 v              v
          [Execute Tasks]  [Consolidate]
```

## Core Components

### EventStream (`src/core/events.ts`)

All state changes flow through events. Subscribe to:

- `task.*` - Task lifecycle (created, claimed, completed, failed)
- `worker.*` - Worker state (spawned, heartbeat, died)
- `memory.*` - Memory operations (stored, verified, pruned)
- `human.*` - Human requests and responses
- `model.*` - LLM calls
- `strawberry.*` - Verification results

### Blackboard (`src/core/blackboard.ts`)

Beads-style task graph with:

- Task states: `pending`, `ready`, `claimed`, `completed`, `blocked`, `failed`
- Dependency tracking - tasks become `ready` when dependencies complete
- Atomic claim/release for worker coordination

### Memory (`src/core/memory.ts`)

Episodic memory with:

- Types: `decision`, `failure`, `insight`, `relationship`, `question`
- Confidence scores (0-1)
- Evidence chains for Strawberry verification
- Semantic search via tags

### StrawberryGate (`src/core/strawberry.ts`)

Hallucination detection using information-theoretic budget gap:

- Claims must be supported by evidence
- Budget = total information in evidence
- Gap = claim complexity - evidence support
- Verification fails if gap > threshold

### ModelGateway (`src/core/model-gateway.ts`)

Anthropic SDK integration with:

- Cost tracking per model
- Budget limits
- Tool call support

### Workers (`src/agents/worker.ts`)

Ralph Loop execution:

1. Claim ready task from blackboard
2. Build fresh context (GSD principle)
3. Execute with LLM + tools
4. Verify result through Strawberry
5. Store learnings in memory
6. Mark task complete/failed
7. Repeat until no work

### Overseer (`src/agents/overseer.ts`)

Supervises workers:

- Detects stuck workers (no heartbeat)
- Detects spin loops (same errors repeating)
- Can intervene: reassign tasks, request human help

### Dreamer (`src/agents/dreamer.ts`)

Memory consolidation:

- Triggers after N task completions
- Prunes old/low-confidence memories
- Consolidates similar memories
- Generates insights from patterns

### Dashboard (`src/ui/dashboard.ts`)

Real-time monitoring UI:

- Opens at `http://localhost:3333`
- Shows tasks, workers, events, memories
- Handles human approval requests

## Usage with Claude Code

Constellation is designed to work as a task orchestration layer for Claude Code. You (Claude Code) are the executor - Constellation tracks tasks and memory.

### Workflow

```
┌─────────────────────────────────────────────────────────┐
│                    CONSTELLATION CLI                     │
│                                                         │
│  1. constellation add "task"  ──► Creates task          │
│  2. constellation ready       ──► Shows ready tasks     │
│  3. constellation claim <id>  ──► Claims for execution  │
│  4. [Claude Code executes]    ──► You do the work       │
│  5. constellation complete    ──► Marks done            │
│  6. constellation memory add  ──► Store learnings       │
└─────────────────────────────────────────────────────────┘
```

### CLI Commands

```bash
# Initialize in current project
npx constellation init

# TASK MANAGEMENT
npx constellation add "Implement feature X" --type feature --priority 1
npx constellation add "Fix bug Y" --type bug --desc "Detailed description"
npx constellation add "Write tests" --deps task-123,task-456  # Dependencies

npx constellation tasks        # List all tasks
npx constellation ready        # Show tasks ready for execution
npx constellation claim <id>   # Claim a task (shows context + related memories)
npx constellation complete <id> --result "What was done"
npx constellation fail <id> --reason "Why it failed"

# MEMORY (persists learnings across sessions)
npx constellation memory add "Always use TypeScript strict mode" --type decision
npx constellation memory add "API returns 500 on null input" --type failure
npx constellation memory list
npx constellation memory search "typescript"

# STATUS
npx constellation stats        # Project statistics
npx constellation dashboard    # Start web dashboard
```

### Example Session

```bash
# 1. Start a new project
npx constellation init

# 2. Add tasks for a feature
npx constellation add "Design database schema" --type feature --priority 1
npx constellation add "Create API endpoints" --type feature --priority 2 --deps task-xxx
npx constellation add "Build frontend forms" --type feature --priority 3 --deps task-yyy

# 3. Work on highest priority ready task
npx constellation ready
npx constellation claim task-xxx

# 4. [You execute the task using your tools]
# ... write code, run tests, etc ...

# 5. Mark complete and record learnings
npx constellation complete task-xxx --result "Created users table with id, email, password_hash"
npx constellation memory add "Use bcrypt for password hashing" --type decision --tags security,auth

# 6. Continue with next task
npx constellation ready
```

### Daemon Mode (Optional)

For real-time dashboard without Claude Code executing:

```bash
# Start dashboard only (no workers)
npx constellation dashboard

# Or run with API-based workers (requires ANTHROPIC_API_KEY)
npx constellation-daemon run ./my-project 4
```

### Programmatic Usage

```typescript
import { createConstellation } from "constellation";

const constellation = createConstellation({
  projectPath: "./my-project",
  maxWorkers: 2,
  modelBudget: 10.0, // Max dollars to spend
});

// Start (launches workers, dashboard)
await constellation.start();
const dashboardUrl = await constellation.startDashboard();

// Add tasks manually
constellation.addTask({
  title: "Implement login form",
  description: "Create React component with email/password fields",
  type: "feature",
  priority: 1,
});

// Or plan from high-level goal
await constellation.planGoal("Add user authentication");

// Access internals
const events = constellation.getEvents();
const blackboard = constellation.getBlackboard();
const memory = constellation.getMemory();

// Stop
await constellation.stop();
```

## Key Design Principles

### Fresh Context Per Iteration (GSD)

Each Ralph loop iteration builds context from scratch:

- No accumulated hallucinations
- Task-specific focus
- Evidence-based reasoning

### Memory Verification (Strawberry)

All memories are verified before storage:

- Evidence chains required
- Information budget calculated
- Confidence scores assigned

### Event Sourcing

All state changes are events:

- Full audit trail
- Temporal queries
- Debugging visibility

### Human-in-the-Loop

Workers can request human help:

- Approvals for risky operations
- Clarification questions
- Manual intervention

## File Structure

```
src/
├── core/
│   ├── events.ts          # Event sourcing foundation
│   ├── blackboard.ts      # Task graph (Beads)
│   ├── memory.ts          # Episodic memory
│   ├── strawberry.ts      # Hallucination detection
│   ├── model-gateway.ts   # LLM integration
│   ├── tools.ts           # Tool registry
│   ├── prompts.ts         # Prompt templates
│   ├── context-builder.ts # Context assembly
│   └── human-gateway.ts   # Human requests
├── agents/
│   ├── worker.ts          # Ralph loop executor
│   ├── overseer.ts        # Worker supervisor
│   ├── planner.ts         # Goal decomposition
│   └── dreamer.ts         # Memory consolidation
├── storage/
│   └── sqlite.ts          # Persistence
├── ui/
│   └── dashboard.ts       # Web UI
├── cli/
│   └── commands.ts        # CLI interface
├── constellation.ts       # Main orchestrator
└── index.ts               # Public API
```

## Environment Variables

- `ANTHROPIC_API_KEY` - Required for Claude API (when not using Claude Code)
- `CONSTELLATION_DEBUG` - Set to `true` for verbose logging

## Task Types

When creating tasks, use these types:

- `feature` - New functionality
- `bug` - Fix existing issues
- `refactor` - Code improvement
- `docs` - Documentation
- `test` - Test coverage

## Memory Types

When storing memories:

- `decision` - Architectural choices with rationale
- `failure` - What didn't work and why
- `insight` - Patterns discovered
- `relationship` - Code/concept connections
- `question` - Unresolved questions

## Working with Claude Code

When Claude Code uses Constellation:

1. **Planning Phase**: Use `planGoal()` to decompose high-level goals
2. **Execution Phase**: Workers automatically execute tasks
3. **Monitoring**: Dashboard shows real-time progress
4. **Human Help**: Approve/deny requests in dashboard
5. **Memory**: Learnings persist across sessions

The framework handles context limits by:

- Fresh context per iteration (no accumulation)
- Episodic memory for relevant history
- Confidence-weighted memory retrieval
