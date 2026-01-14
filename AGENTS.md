# Brute - Agent Instructions

Instructions for Claude Code on how to use the Brute task orchestration framework.

## Quick Reference

```bash
# Execute a goal (breaks into tasks, loops until done)
./brute.sh "Build feature X"

# Execute existing ready tasks
./brute.sh run

# Execute one task only
./brute.sh once

# Check status
./brute.sh status
```

## What Brute Does

1. **Breaks goals into tasks** - Claude plans the work
2. **Loops with fresh context** - Each task gets a new Claude session
3. **Persists memory** - Learnings survive across sessions
4. **Tracks progress** - Tasks have states (ready/claimed/completed/failed)

## The Ralph Principle

Each iteration spawns a **fresh Claude session**:

- No context accumulation
- No hallucination buildup
- Memories injected at start of each session

## CLI Commands

### Task Management

```bash
# Add tasks
brute add "Implement login" --type feature --priority 1
brute add "Fix bug in auth" --type bug --desc "Detailed description"
brute add "Write tests" --deps task-123,task-456  # Dependencies

# View tasks
brute tasks          # All tasks
brute ready          # Ready for execution
brute show <id>      # Task details

# Execute tasks
brute claim <id>                           # Claim for work
brute complete <id> --result "What I did"  # Mark done
brute fail <id> --reason "Why"             # Mark failed

# Stats
brute stats
```

### Memory System

```bash
# Add memories (REQUIRED after each task)
brute memory add "Using PostgreSQL for ACID" --type decision
brute memory add "Need to handle null in API" --type insight
brute memory add "OAuth implicit flow deprecated" --type failure
brute memory add "AuthService calls UserRepo" --type relationship

# With tags for searchability
brute memory add "Always validate JWT expiry" --type insight --tags "auth,security"

# View/search
brute memory list
brute memory search "database"
```

### Memory Types

| Type           | When to Use                             |
| -------------- | --------------------------------------- |
| `decision`     | Architectural/technical choices and WHY |
| `insight`      | Patterns, gotchas, things that work     |
| `failure`      | What doesn't work (prevent repeating)   |
| `relationship` | How components connect                  |
| `question`     | Unresolved questions for later          |

## Workflow: Executing a Task

When Brute spawns you (Claude) for a task:

### 1. Read Memories First

The prompt includes all project memories. **Follow established decisions**.

### 2. Execute the Task

Do the work using your tools (Read, Write, Edit, Bash, etc.)

### 3. Store Learnings (REQUIRED)

```bash
node dist/cli/claude-code.js memory add "What you learned" --type decision
```

### 4. Mark Complete

```bash
node dist/cli/claude-code.js complete <task-id> --result "What you did"
```

## Example Session Flow

```
Session 1: "Set up database"
├── Reads: (no memories yet)
├── Decides: PostgreSQL, TypeScript ORM
├── Writes memory: "Using PostgreSQL with Prisma ORM for type safety"
└── Completes task

Session 2: "Create user model"
├── Reads: "Using PostgreSQL with Prisma ORM..."
├── Follows: Uses Prisma (not raw SQL)
├── Discovers: "Prisma needs explicit ID types for relations"
├── Writes memory: insight about Prisma relations
└── Completes task

Session 3: "Add authentication"
├── Reads: All prior memories
├── Knows: Prisma ORM, PostgreSQL, relation patterns
├── Builds: Consistent with Sessions 1-2
└── Adds more learnings
```

## Task States

```
pending  →  ready  →  claimed  →  completed
                  ↘            ↗
                    →  failed
```

- `pending`: Has unmet dependencies
- `ready`: All dependencies met, can be claimed
- `claimed`: Being worked on
- `completed`: Done successfully
- `failed`: Could not complete

## Directory Structure

```
.brute/
├── config.json    # Project settings
├── tasks.json     # Task state
└── memory.json    # Persistent learnings
```

## Tips for Effective Memories

**Good memory:**

```
"Using PostgreSQL instead of MongoDB because we need ACID transactions
for payment processing. Chose Prisma as ORM for TypeScript type safety."
```

**Bad memory:**

```
"Set up database"  # Too vague, no context
```

**Include:**

- WHAT was decided
- WHY it was decided
- Any gotchas discovered

## Environment Variables

```bash
BRUTE_MAX_ITERATIONS=50  # Max tasks per run
BRUTE_DELAY=2            # Seconds between tasks
```
