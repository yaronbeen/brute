# Brute

Ralph-style task orchestration for Claude Code. Fresh context per iteration = no hallucination buildup.

## The Problem

Long Claude sessions accumulate context and can start hallucinating. Complex multi-day projects lose architectural consistency across sessions.

## The Solution

```
./brute.sh "Build a user authentication system"
```

Brute breaks goals into tasks and executes each in a **fresh Claude session**. Memories persist across sessions so decisions stay consistent.

## How It Works

```
┌─────────────────────────────────────────────────────────────┐
│  ./brute.sh "your goal"                                     │
└─────────────────────────────────────────────────────────────┘
                            │
                            ▼
┌─────────────────────────────────────────────────────────────┐
│  Claude breaks goal into tasks                              │
│  → task-1: Set up database schema                           │
│  → task-2: Create API endpoints                             │
│  → task-3: Build frontend                                   │
└─────────────────────────────────────────────────────────────┘
                            │
                            ▼
┌─────────────────────────────────────────────────────────────┐
│  LOOP (fresh Claude session each iteration):                │
│                                                             │
│  1. Read memories from previous sessions                    │
│  2. Execute ONE task                                        │
│  3. Write learnings to memory                               │
│  4. Exit session                                            │
│  5. Next iteration → fresh context                          │
└─────────────────────────────────────────────────────────────┘
                            │
                            ▼
┌─────────────────────────────────────────────────────────────┐
│  Result: Consistent codebase, no hallucinations             │
└─────────────────────────────────────────────────────────────┘
```

## Quick Start

```bash
# Clone
git clone https://github.com/yaronbeen/brute.git
cd brute

# Install
npm install
npm run build

# Run a goal
./brute.sh "Create a REST API with user authentication"

# Or run existing tasks
./brute.sh run
```

## Commands

### Bash Script (Main Interface)

```bash
./brute.sh "your goal"     # Plan goal → tasks → execute loop
./brute.sh run             # Execute all ready tasks
./brute.sh once            # Execute one task and exit
./brute.sh status          # Show current status
```

### CLI (Manual Control)

```bash
# Tasks
brute add "task title" --type feature --priority 1
brute ready                    # List tasks ready to execute
brute claim <id>               # Claim a task
brute complete <id> --result "what I did"
brute fail <id> --reason "why"

# Memory
brute memory add "learning" --type decision --tags "api,auth"
brute memory list
brute memory search "database"

# Status
brute stats
```

## Memory System

Memories persist across sessions. Each fresh Claude instance reads past learnings:

```
Session 1:  Decides "Using PostgreSQL for ACID compliance"
            Writes → memory

Session 5:  Reads ← "Using PostgreSQL for ACID compliance"
            Follows the decision
            Discovers "Need connection pooling"
            Writes → memory

Session 20: Reads ← All accumulated learnings
            Builds on consistent foundation
```

### Memory Types

| Type           | Use For                                                     |
| -------------- | ----------------------------------------------------------- |
| `decision`     | Architectural choices ("Using REST not GraphQL because...") |
| `insight`      | Patterns discovered ("Lazy images need data-\* checks")     |
| `failure`      | What didn't work ("OAuth2 implicit flow is deprecated")     |
| `relationship` | How things connect ("AuthService depends on UserRepo")      |

## When To Use Brute

**Good fit:**

- Multi-day/week projects
- Complex architectures
- Projects where consistency matters
- When you're hitting context limits

**Overkill:**

- Simple one-shot tasks
- Quick scripts
- Anything Claude can do in one session

## Architecture

```
brute.sh                 # Bash loop - spawns fresh Claude sessions
├── brute CLI            # Task & memory management
│   ├── tasks.json       # Task state
│   └── memory.json      # Persistent learnings
└── Claude Code          # Executes tasks (fresh session each)
```

## Environment

```bash
BRUTE_MAX_ITERATIONS=50  # Max loop iterations (default: 50)
BRUTE_DELAY=2            # Seconds between iterations (default: 2)
```

## Origins

Brute combines ideas from:

- **Ralph Wiggum** - Fresh context per iteration
- **Beads** - Task memory and dependencies
- **GSD** - Context engineering
- **Strawberry** - Hallucination detection

## License

MIT
