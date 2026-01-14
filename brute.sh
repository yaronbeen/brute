#!/bin/bash
#
# BRUTE - Ralph-style execution loop
# Spawns fresh Claude Code sessions until all tasks are done
#

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BRUTE_CLI="node $SCRIPT_DIR/dist/cli/claude-code.js"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

# Config
MAX_ITERATIONS=${BRUTE_MAX_ITERATIONS:-50}
DELAY_BETWEEN=${BRUTE_DELAY:-2}

print_banner() {
    echo -e "${CYAN}"
    echo "  ____  ____  _   _ _____ _____ "
    echo " | __ )|  _ \| | | |_   _| ____|"
    echo " |  _ \| |_) | | | | | | |  _|  "
    echo " | |_) |  _ <| |_| | | | | |___ "
    echo " |____/|_| \_\\\\___/  |_| |_____|"
    echo -e "${NC}"
    echo -e "${YELLOW}Ralph-style task execution loop${NC}"
    echo ""
}

usage() {
    echo "Usage: brute.sh [command] [args]"
    echo ""
    echo "Commands:"
    echo "  <goal>              Plan and execute a goal"
    echo "  run                 Execute ready tasks until done"
    echo "  once                Execute one task and exit"
    echo "  status              Show current status"
    echo ""
    echo "Examples:"
    echo "  ./brute.sh \"Add dark mode to the app\""
    echo "  ./brute.sh run"
    echo "  ./brute.sh once"
    echo ""
    echo "Environment:"
    echo "  BRUTE_MAX_ITERATIONS  Max loop iterations (default: 50)"
    echo "  BRUTE_DELAY           Seconds between iterations (default: 2)"
}

# Initialize if needed
ensure_init() {
    if [ ! -d ".brute" ]; then
        echo -e "${YELLOW}Initializing Brute...${NC}"
        $BRUTE_CLI init
    fi
}

# Get next ready task
get_ready_task() {
    $BRUTE_CLI ready --json 2>/dev/null | head -1
}

# Count ready tasks
count_ready() {
    $BRUTE_CLI ready 2>/dev/null | grep -c "^\[" || echo "0"
}

# Get relevant memories for a task
get_memories() {
    local task_title="$1"

    # Get all memories and format them
    local memories=$($BRUTE_CLI memory list 2>/dev/null | grep -A2 "^##\|^  Content:" | head -50)

    if [ -z "$memories" ] || echo "$memories" | grep -q "No memories"; then
        echo "No prior memories yet. You're starting fresh."
    else
        echo "$memories"
    fi
}

# Build the prompt for Claude
build_prompt() {
    local task_id="$1"
    local task_title="$2"
    local task_desc="$3"

    # Fetch memories from previous sessions
    local memories=$(get_memories "$task_title")

    cat <<EOF
You are executing a task from Brute task orchestration.

═══════════════════════════════════════════════════════════════
PROJECT MEMORY (from previous sessions - READ THIS FIRST):
═══════════════════════════════════════════════════════════════
$memories

═══════════════════════════════════════════════════════════════
CURRENT TASK:
═══════════════════════════════════════════════════════════════
TASK ID: $task_id
TITLE: $task_title
DESCRIPTION: $task_desc

═══════════════════════════════════════════════════════════════
INSTRUCTIONS:
═══════════════════════════════════════════════════════════════

1. READ THE MEMORIES ABOVE - Follow any decisions/patterns already established

2. Execute this task completely

3. REQUIRED - Store learnings for future sessions:
   node dist/cli/claude-code.js memory add "what you learned" --type <type> --tags "relevant,tags"

   Memory types (use the right one):
   - decision: Architectural/technical choices (IMPORTANT for consistency)
   - insight: Patterns, gotchas, things that work well
   - failure: What DOESN'T work (so future sessions don't repeat mistakes)
   - relationship: How components connect to each other

4. Mark complete:
   node dist/cli/claude-code.js complete $task_id --result "what you did"

CRITICAL: Memories persist across sessions. Future you (a fresh Claude instance)
will only know what you write to memory. Be specific about WHY decisions were made.
EOF
}

# Execute one iteration
run_iteration() {
    local iteration=$1

    echo -e "\n${BLUE}━━━ Iteration $iteration ━━━${NC}"

    # Get ready tasks
    local ready_output=$($BRUTE_CLI ready 2>/dev/null)

    if echo "$ready_output" | grep -q "No tasks ready"; then
        echo -e "${GREEN}All tasks complete!${NC}"
        return 1
    fi

    # Parse first ready task (format: ◉ task-id on one line, Title: on next)
    local task_id=$(echo "$ready_output" | grep -o 'task-[a-z0-9-]*' | head -1)

    if [ -z "$task_id" ]; then
        echo -e "${GREEN}No more tasks to execute${NC}"
        return 1
    fi

    # Get title from the line after the task ID
    local task_title=$(echo "$ready_output" | grep -A1 "$task_id" | grep "Title:" | sed 's/.*Title: //')

    echo -e "${YELLOW}Claiming task:${NC} $task_title"
    echo -e "${CYAN}Task ID:${NC} $task_id"

    # Claim the task
    $BRUTE_CLI claim "$task_id" > /dev/null 2>&1 || true

    # Get full task details
    local task_details=$($BRUTE_CLI show "$task_id" 2>/dev/null || echo "")
    local task_desc=$(echo "$task_details" | grep -A1 "Description:" | tail -1 || echo "$task_title")

    # Build prompt
    local prompt=$(build_prompt "$task_id" "$task_title" "$task_desc")

    echo -e "${BLUE}Spawning Claude session...${NC}\n"

    # Run Claude with the task (verbose by default so you see everything)
    claude "$prompt" \
        --allowedTools "Bash,Read,Write,Edit,Glob,Grep,TodoWrite" \
        --dangerously-skip-permissions

    echo -e "\n${BLUE}Session complete${NC}"

    # Small delay before next iteration
    sleep "$DELAY_BETWEEN"

    return 0
}

# Main execution loop
run_loop() {
    local iteration=1

    echo -e "${GREEN}Starting execution loop...${NC}"
    echo -e "Max iterations: $MAX_ITERATIONS"
    echo ""

    while [ $iteration -le $MAX_ITERATIONS ]; do
        if ! run_iteration $iteration; then
            break
        fi
        ((iteration++))
    done

    if [ $iteration -gt $MAX_ITERATIONS ]; then
        echo -e "${RED}Max iterations reached${NC}"
    fi

    echo -e "\n${GREEN}━━━ Final Status ━━━${NC}"
    $BRUTE_CLI stats
}

# Plan a goal into tasks
plan_goal() {
    local goal="$1"

    echo -e "${YELLOW}Planning goal:${NC} $goal"
    echo ""

    # Use Claude to break down the goal into tasks
    local plan_prompt="Break down this goal into specific, actionable tasks. For each task, output a line in this exact format:
TASK: <title> | <description>

Goal: $goal

Rules:
- Each task should be completable in one session
- Be specific about what needs to be done
- Order tasks by dependency (do prerequisites first)
- Output 3-7 tasks typically"

    echo -e "${BLUE}Generating tasks...${NC}\n"

    # Get Claude to generate tasks
    local tasks=$(claude -p "$plan_prompt" --allowedTools "Read,Glob,Grep" 2>/dev/null | grep "^TASK:")

    if [ -z "$tasks" ]; then
        # Fallback: create a single task for the goal
        echo -e "${YELLOW}Creating single task for goal${NC}"
        $BRUTE_CLI add "$goal" --type feature --priority 1
    else
        # Parse and add each task
        echo "$tasks" | while IFS='|' read -r title desc; do
            title=$(echo "$title" | sed 's/^TASK: *//')
            desc=$(echo "$desc" | xargs)  # trim whitespace
            echo -e "  ${GREEN}+${NC} $title"
            $BRUTE_CLI add "$title" --desc "$desc" --type feature --priority 2
        done
    fi

    echo ""
    $BRUTE_CLI ready
}

# Main
main() {
    print_banner
    ensure_init

    case "${1:-}" in
        ""|"-h"|"--help"|"help")
            usage
            ;;
        "run")
            run_loop
            ;;
        "once")
            run_iteration 1
            ;;
        "status")
            $BRUTE_CLI stats
            ;;
        *)
            # Treat as a goal to plan and execute
            plan_goal "$*"
            echo ""
            read -p "Execute these tasks? (y/n) " -n 1 -r
            echo ""
            if [[ $REPLY =~ ^[Yy]$ ]]; then
                run_loop
            fi
            ;;
    esac
}

main "$@"
