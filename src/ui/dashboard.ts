/**
 * Web Dashboard - Real-time monitoring for Constellation
 * Opens locally in browser, updates via WebSocket
 */

import { createServer, type IncomingMessage, type ServerResponse } from "http";
import { WebSocketServer, WebSocket } from "ws";
import type { EventStream, Event } from "../core/events.js";
import type { Blackboard, Task } from "../core/blackboard.js";
import type { EpisodicMemory, Memory } from "../core/memory.js";
import type { HumanGateway, HumanRequest } from "../core/human-gateway.js";
import type { ModelGateway } from "../core/model-gateway.js";

export interface DashboardConfig {
  port: number;
  host: string;
}

export interface DashboardState {
  tasks: Task[];
  memories: Memory[];
  events: Event[];
  workers: WorkerView[];
  humanRequests: HumanRequest[];
  stats: {
    tasksTotal: number;
    tasksCompleted: number;
    tasksPending: number;
    tasksBlocked: number;
    memoriesCount: number;
    modelCalls: number;
    totalCost: number;
  };
}

export interface WorkerView {
  id: string;
  state: string;
  currentTask: string | null;
  lastHeartbeat: number;
}

export interface Dashboard {
  start(): Promise<string>;
  stop(): void;
  broadcast(event: Event): void;
}

const DEFAULT_CONFIG: DashboardConfig = {
  port: 3333,
  host: "localhost",
};

/**
 * Dashboard implementation
 */
export class DashboardImpl implements Dashboard {
  private server: ReturnType<typeof createServer> | undefined;
  private wss: WebSocketServer | undefined;
  private clients: Set<WebSocket> = new Set();
  private workerStates: Map<string, WorkerView> = new Map();
  private recentEvents: Event[] = [];

  constructor(
    private config: DashboardConfig,
    private events: EventStream,
    private blackboard: Blackboard,
    private memory: EpisodicMemory,
    private humanGateway: HumanGateway,
    private modelGateway: ModelGateway,
  ) {
    // Subscribe to all events
    this.events.subscribe(["*"], (event) => {
      this.handleEvent(event);
      this.broadcast(event);
    });
  }

  /**
   * Start the dashboard server
   */
  async start(): Promise<string> {
    return new Promise((resolve) => {
      this.server = createServer((req, res) => {
        this.handleRequest(req, res);
      });

      this.wss = new WebSocketServer({ server: this.server });

      this.wss.on("connection", (ws) => {
        this.clients.add(ws);

        // Send initial state
        ws.send(
          JSON.stringify({
            type: "init",
            data: this.getFullState(),
          }),
        );

        ws.on("close", () => {
          this.clients.delete(ws);
        });

        ws.on("message", (data) => {
          this.handleMessage(ws, data.toString());
        });
      });

      this.server.listen(this.config.port, this.config.host, () => {
        const url = `http://${this.config.host}:${this.config.port}`;
        resolve(url);
      });
    });
  }

  /**
   * Stop the dashboard
   */
  stop(): void {
    for (const client of this.clients) {
      client.close();
    }
    this.clients.clear();
    this.wss?.close();
    this.server?.close();
  }

  /**
   * Broadcast event to all connected clients
   */
  broadcast(event: Event): void {
    const message = JSON.stringify({
      type: "event",
      data: event,
    });

    for (const client of this.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    }
  }

  /**
   * Handle incoming HTTP request
   */
  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    const url = req.url ?? "/";

    if (url === "/api/state") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(this.getFullState()));
      return;
    }

    if (url === "/api/respond" && req.method === "POST") {
      this.handleHumanResponse(req, res);
      return;
    }

    // Serve dashboard HTML
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(DASHBOARD_HTML);
  }

  /**
   * Handle WebSocket message
   */
  private handleMessage(ws: WebSocket, message: string): void {
    try {
      const data = JSON.parse(message) as { type: string; payload?: unknown };

      switch (data.type) {
        case "refresh":
          ws.send(
            JSON.stringify({
              type: "init",
              data: this.getFullState(),
            }),
          );
          break;

        case "respond":
          const payload = data.payload as {
            requestId: string;
            type: string;
            answer?: string;
          };
          this.humanGateway.respond(payload.requestId, {
            type: payload.type as "approved" | "denied",
            ...(payload.answer !== undefined && { answer: payload.answer }),
            respondedBy: "dashboard-user",
          });
          break;
      }
    } catch {
      // Ignore malformed messages
    }
  }

  /**
   * Handle human response via POST
   */
  private handleHumanResponse(req: IncomingMessage, res: ServerResponse): void {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      try {
        const data = JSON.parse(body) as {
          requestId: string;
          type: string;
          answer?: string;
        };
        this.humanGateway.respond(data.requestId, {
          type: data.type as "approved" | "denied",
          ...(data.answer !== undefined && { answer: data.answer }),
          respondedBy: "dashboard-user",
        });
        res.writeHead(200);
        res.end("OK");
      } catch {
        res.writeHead(400);
        res.end("Invalid request");
      }
    });
  }

  /**
   * Handle event for state tracking
   */
  private handleEvent(event: Event): void {
    // Keep recent events
    this.recentEvents.push(event);
    if (this.recentEvents.length > 100) {
      this.recentEvents.shift();
    }

    // Track worker states
    if (event.type === "worker.heartbeat") {
      const payload = event.payload as {
        workerId: string;
        state: string;
        currentTask: string | null;
        timestamp: number;
      };
      this.workerStates.set(payload.workerId, {
        id: payload.workerId,
        state: payload.state,
        currentTask: payload.currentTask,
        lastHeartbeat: payload.timestamp,
      });
    }

    if (event.type === "worker.spawned") {
      const payload = event.payload as { config: { id: string } };
      this.workerStates.set(payload.config.id, {
        id: payload.config.id,
        state: "idle",
        currentTask: null,
        lastHeartbeat: Date.now(),
      });
    }

    if (event.type === "worker.died") {
      // Mark as dead but keep in view
      const workerId = event.source;
      const existing = this.workerStates.get(workerId);
      if (existing) {
        existing.state = "dead";
      }
    }
  }

  /**
   * Get full dashboard state
   */
  private getFullState(): DashboardState {
    const tasks = this.blackboard.getAll();
    const memories = this.memory.export();
    const usage = this.modelGateway.getUsage();

    return {
      tasks,
      memories: memories.slice(-50), // Last 50 memories
      events: this.recentEvents.slice(-50), // Last 50 events
      workers: Array.from(this.workerStates.values()),
      humanRequests: this.humanGateway.getPending(),
      stats: {
        tasksTotal: tasks.length,
        tasksCompleted: tasks.filter((t) => t.status === "completed").length,
        tasksPending: tasks.filter(
          (t) => t.status === "pending" || t.status === "ready",
        ).length,
        tasksBlocked: tasks.filter((t) => t.status === "blocked").length,
        memoriesCount: memories.length,
        modelCalls: usage.calls,
        totalCost: usage.totalCost,
      },
    };
  }
}

/**
 * Embedded Dashboard HTML
 */
const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Constellation Dashboard</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    .status-completed { background: #22c55e; }
    .status-ready { background: #3b82f6; }
    .status-claimed { background: #f59e0b; }
    .status-pending { background: #6b7280; }
    .status-blocked { background: #ef4444; }
    .status-failed { background: #dc2626; }
    .worker-idle { color: #6b7280; }
    .worker-executing { color: #3b82f6; }
    .worker-stuck { color: #ef4444; }
    .worker-dead { color: #dc2626; text-decoration: line-through; }
    .event-item { border-left: 3px solid #3b82f6; }
    .event-item.task { border-color: #22c55e; }
    .event-item.worker { border-color: #f59e0b; }
    .event-item.error { border-color: #ef4444; }
    @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
    .live-indicator { animation: pulse 2s infinite; }
  </style>
</head>
<body class="bg-gray-900 text-white min-h-screen">
  <div id="app" class="container mx-auto p-4">
    <!-- Header -->
    <header class="flex items-center justify-between mb-6">
      <div>
        <h1 class="text-3xl font-bold flex items-center gap-2">
          <span class="live-indicator text-green-500">●</span>
          Constellation
        </h1>
        <p class="text-gray-400">Agent Orchestration Dashboard</p>
      </div>
      <div id="stats" class="flex gap-4 text-sm">
        <div class="bg-gray-800 px-3 py-2 rounded">
          <span class="text-gray-400">Tasks:</span>
          <span id="stat-tasks">0</span>
        </div>
        <div class="bg-gray-800 px-3 py-2 rounded">
          <span class="text-gray-400">Workers:</span>
          <span id="stat-workers">0</span>
        </div>
        <div class="bg-gray-800 px-3 py-2 rounded">
          <span class="text-gray-400">Cost:</span>
          $<span id="stat-cost">0.00</span>
        </div>
      </div>
    </header>

    <div class="grid grid-cols-12 gap-4">
      <!-- Task Graph (Left) -->
      <div class="col-span-8 bg-gray-800 rounded-lg p-4">
        <h2 class="text-xl font-semibold mb-4">Task Graph</h2>
        <div id="tasks" class="space-y-2 max-h-96 overflow-y-auto">
          <p class="text-gray-500">No tasks yet...</p>
        </div>
      </div>

      <!-- Workers (Right) -->
      <div class="col-span-4 bg-gray-800 rounded-lg p-4">
        <h2 class="text-xl font-semibold mb-4">Workers</h2>
        <div id="workers" class="space-y-2">
          <p class="text-gray-500">No workers active...</p>
        </div>
      </div>

      <!-- Human Requests (Full Width) -->
      <div id="human-requests-container" class="col-span-12 bg-yellow-900/30 rounded-lg p-4 hidden">
        <h2 class="text-xl font-semibold mb-4 text-yellow-400">Human Requests</h2>
        <div id="human-requests" class="space-y-2"></div>
      </div>

      <!-- Event Stream (Left) -->
      <div class="col-span-6 bg-gray-800 rounded-lg p-4">
        <h2 class="text-xl font-semibold mb-4">Event Stream</h2>
        <div id="events" class="space-y-1 max-h-64 overflow-y-auto text-sm font-mono">
          <p class="text-gray-500">Waiting for events...</p>
        </div>
      </div>

      <!-- Memories (Right) -->
      <div class="col-span-6 bg-gray-800 rounded-lg p-4">
        <h2 class="text-xl font-semibold mb-4">Recent Memories</h2>
        <div id="memories" class="space-y-2 max-h-64 overflow-y-auto text-sm">
          <p class="text-gray-500">No memories stored...</p>
        </div>
      </div>
    </div>
  </div>

  <script>
    const state = {
      tasks: [],
      workers: [],
      events: [],
      memories: [],
      humanRequests: [],
      stats: { tasksTotal: 0, tasksCompleted: 0, tasksPending: 0, tasksBlocked: 0, memoriesCount: 0, modelCalls: 0, totalCost: 0 }
    };

    // WebSocket connection
    const ws = new WebSocket('ws://' + window.location.host);

    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === 'init') {
        Object.assign(state, msg.data);
        render();
      } else if (msg.type === 'event') {
        handleEvent(msg.data);
      }
    };

    ws.onclose = () => {
      document.querySelector('.live-indicator').classList.remove('text-green-500');
      document.querySelector('.live-indicator').classList.add('text-red-500');
    };

    function handleEvent(event) {
      state.events.unshift(event);
      if (state.events.length > 100) state.events.pop();

      // Update relevant state based on event type
      if (event.type.startsWith('task.')) {
        ws.send(JSON.stringify({ type: 'refresh' }));
      } else if (event.type.startsWith('worker.')) {
        if (event.type === 'worker.heartbeat') {
          const payload = event.payload;
          const idx = state.workers.findIndex(w => w.id === payload.workerId);
          if (idx >= 0) {
            state.workers[idx] = { id: payload.workerId, state: payload.state, currentTask: payload.currentTask, lastHeartbeat: payload.timestamp };
          } else {
            state.workers.push({ id: payload.workerId, state: payload.state, currentTask: payload.currentTask, lastHeartbeat: payload.timestamp });
          }
        }
      } else if (event.type === 'human.request') {
        state.humanRequests.push(event.payload.request);
      } else if (event.type === 'human.response') {
        state.humanRequests = state.humanRequests.filter(r => r.id !== event.payload.request.id);
      }

      render();
    }

    function render() {
      renderStats();
      renderTasks();
      renderWorkers();
      renderEvents();
      renderMemories();
      renderHumanRequests();
    }

    function renderStats() {
      document.getElementById('stat-tasks').textContent =
        state.stats.tasksCompleted + '/' + state.stats.tasksTotal;
      document.getElementById('stat-workers').textContent = state.workers.length;
      document.getElementById('stat-cost').textContent = state.stats.totalCost.toFixed(4);
    }

    function renderTasks() {
      const container = document.getElementById('tasks');
      if (state.tasks.length === 0) {
        container.innerHTML = '<p class="text-gray-500">No tasks yet...</p>';
        return;
      }
      container.innerHTML = state.tasks.map(task => {
        const statusClass = 'status-' + task.status;
        return '<div class="flex items-center gap-2 p-2 bg-gray-700 rounded">' +
          '<span class="w-3 h-3 rounded-full ' + statusClass + '"></span>' +
          '<span class="font-medium">' + task.title + '</span>' +
          '<span class="text-gray-400 text-xs ml-auto">' + task.status + '</span>' +
          '</div>';
      }).join('');
    }

    function renderWorkers() {
      const container = document.getElementById('workers');
      if (state.workers.length === 0) {
        container.innerHTML = '<p class="text-gray-500">No workers active...</p>';
        return;
      }
      container.innerHTML = state.workers.map(worker => {
        const stateClass = 'worker-' + worker.state;
        const ago = Math.round((Date.now() - worker.lastHeartbeat) / 1000);
        return '<div class="p-2 bg-gray-700 rounded">' +
          '<div class="flex justify-between">' +
          '<span class="font-medium ' + stateClass + '">' + worker.id + '</span>' +
          '<span class="text-xs text-gray-400">' + ago + 's ago</span>' +
          '</div>' +
          '<div class="text-xs text-gray-400 mt-1">' +
          'State: ' + worker.state +
          (worker.currentTask ? ' | Task: ' + worker.currentTask : '') +
          '</div>' +
          '</div>';
      }).join('');
    }

    function renderEvents() {
      const container = document.getElementById('events');
      if (state.events.length === 0) {
        container.innerHTML = '<p class="text-gray-500">Waiting for events...</p>';
        return;
      }
      container.innerHTML = state.events.slice(0, 30).map(event => {
        const time = new Date(event.timestamp).toISOString().slice(11, 19);
        let eventClass = 'event-item';
        if (event.type.startsWith('task.')) eventClass += ' task';
        else if (event.type.startsWith('worker.')) eventClass += ' worker';
        else if (event.type.includes('fail') || event.type.includes('error')) eventClass += ' error';
        return '<div class="' + eventClass + ' pl-2 py-1">' +
          '<span class="text-gray-500">' + time + '</span> ' +
          '<span class="text-blue-400">' + event.type + '</span> ' +
          '<span class="text-gray-400">from ' + event.source + '</span>' +
          '</div>';
      }).join('');
    }

    function renderMemories() {
      const container = document.getElementById('memories');
      if (state.memories.length === 0) {
        container.innerHTML = '<p class="text-gray-500">No memories stored...</p>';
        return;
      }
      container.innerHTML = state.memories.slice(-10).reverse().map(memory => {
        const typeColors = {
          decision: 'text-green-400',
          failure: 'text-red-400',
          insight: 'text-blue-400',
          relationship: 'text-purple-400',
          question: 'text-yellow-400'
        };
        const color = typeColors[memory.type] || 'text-gray-400';
        return '<div class="p-2 bg-gray-700 rounded">' +
          '<span class="' + color + ' text-xs uppercase">' + memory.type + '</span>' +
          '<span class="text-xs text-gray-500 ml-2">conf: ' + (memory.confidence * 100).toFixed(0) + '%</span>' +
          '<p class="text-sm mt-1">' + memory.content.slice(0, 100) + '...</p>' +
          '</div>';
      }).join('');
    }

    function renderHumanRequests() {
      const container = document.getElementById('human-requests-container');
      const inner = document.getElementById('human-requests');
      if (state.humanRequests.length === 0) {
        container.classList.add('hidden');
        return;
      }
      container.classList.remove('hidden');
      inner.innerHTML = state.humanRequests.map(req => {
        return '<div class="p-3 bg-yellow-900/50 rounded border border-yellow-600">' +
          '<div class="flex justify-between items-start">' +
          '<div>' +
          '<span class="font-medium">' + req.title + '</span>' +
          '<p class="text-sm text-gray-300 mt-1">' + req.description + '</p>' +
          '</div>' +
          '<div class="flex gap-2">' +
          '<button onclick="respond(\\'' + req.id + '\\', \\'approved\\')" class="px-3 py-1 bg-green-600 rounded text-sm hover:bg-green-500">Approve</button>' +
          '<button onclick="respond(\\'' + req.id + '\\', \\'denied\\')" class="px-3 py-1 bg-red-600 rounded text-sm hover:bg-red-500">Deny</button>' +
          '</div>' +
          '</div>' +
          '</div>';
      }).join('');
    }

    function respond(requestId, type) {
      ws.send(JSON.stringify({ type: 'respond', payload: { requestId, type } }));
    }

    // Initial render
    render();
  </script>
</body>
</html>`;

/**
 * Create a new Dashboard instance
 */
export function createDashboard(
  config: Partial<DashboardConfig>,
  events: EventStream,
  blackboard: Blackboard,
  memory: EpisodicMemory,
  humanGateway: HumanGateway,
  modelGateway: ModelGateway,
): Dashboard {
  return new DashboardImpl(
    { ...DEFAULT_CONFIG, ...config },
    events,
    blackboard,
    memory,
    humanGateway,
    modelGateway,
  );
}
