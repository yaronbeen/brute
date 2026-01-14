/**
 * Unit tests for Blackboard task CRUD operations
 */

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert";
import {
  BlackboardImpl,
  type Blackboard,
  type Task,
  type TaskInput,
} from "./blackboard.js";
import { EventStreamImpl, type EventStream } from "./events.js";

describe("Blackboard", () => {
  let blackboard: Blackboard;
  let events: EventStream;

  beforeEach(() => {
    events = new EventStreamImpl();
    blackboard = new BlackboardImpl(events);
  });

  describe("createTask", () => {
    it("should create a task with auto-generated ID", () => {
      const input: TaskInput = {
        title: "Test Task",
        description: "A test task",
        priority: 1,
        dependencies: [],
      };

      const task = blackboard.createTask(input);

      assert.ok(task.id.startsWith("bd-"));
      assert.strictEqual(task.title, "Test Task");
      assert.strictEqual(task.description, "A test task");
      assert.strictEqual(task.priority, 1);
      assert.deepStrictEqual(task.dependencies, []);
      assert.deepStrictEqual(task.artifacts, []);
      assert.deepStrictEqual(task.notes, []);
    });

    it("should set status to ready when no dependencies", () => {
      const input: TaskInput = {
        title: "Ready Task",
        description: "Should be ready",
        priority: 2,
        dependencies: [],
      };

      const task = blackboard.createTask(input);

      assert.strictEqual(task.status, "ready");
    });

    it("should set status to pending when has unresolved dependencies", () => {
      const dep = blackboard.createTask({
        title: "Dependency",
        description: "A dependency",
        priority: 1,
        dependencies: [],
      });

      const task = blackboard.createTask({
        title: "Dependent Task",
        description: "Depends on another task",
        priority: 2,
        dependencies: [dep.id],
      });

      assert.strictEqual(task.status, "pending");
    });

    it("should set status to ready when all dependencies are completed", () => {
      const dep = blackboard.createTask({
        title: "Dependency",
        description: "A dependency",
        priority: 1,
        dependencies: [],
      });

      blackboard.updateTask(dep.id, { status: "completed" });

      const task = blackboard.createTask({
        title: "Dependent Task",
        description: "Depends on completed task",
        priority: 2,
        dependencies: [dep.id],
      });

      assert.strictEqual(task.status, "ready");
    });

    it("should emit task.created event", () => {
      const emittedEvents: Array<{ type: string; payload: unknown }> = [];
      events.subscribe(["task.created"], (event) => {
        emittedEvents.push({ type: event.type, payload: event.payload });
      });

      blackboard.createTask({
        title: "Event Test",
        description: "Testing events",
        priority: 1,
        dependencies: [],
      });

      // Events are notified asynchronously, check after microtask
      setTimeout(() => {
        assert.strictEqual(emittedEvents.length, 1);
        assert.strictEqual(emittedEvents[0]?.type, "task.created");
      }, 0);
    });

    it("should preserve blockedBy field if provided", () => {
      const task = blackboard.createTask({
        title: "Blocked Task",
        description: "Blocked by something",
        priority: 1,
        dependencies: [],
        blockedBy: "external-issue",
      });

      assert.strictEqual(task.blockedBy, "external-issue");
    });
  });

  describe("getTask", () => {
    it("should return task by ID", () => {
      const created = blackboard.createTask({
        title: "Find Me",
        description: "A task to find",
        priority: 1,
        dependencies: [],
      });

      const found = blackboard.getTask(created.id);

      assert.ok(found);
      assert.strictEqual(found.id, created.id);
      assert.strictEqual(found.title, "Find Me");
    });

    it("should return undefined for non-existent ID", () => {
      const found = blackboard.getTask("non-existent-id");

      assert.strictEqual(found, undefined);
    });
  });

  describe("updateTask", () => {
    it("should update task fields", () => {
      const task = blackboard.createTask({
        title: "Original",
        description: "Original description",
        priority: 1,
        dependencies: [],
      });

      const updated = blackboard.updateTask(task.id, {
        title: "Updated",
        description: "Updated description",
        priority: 3,
      });

      assert.ok(updated);
      assert.strictEqual(updated.title, "Updated");
      assert.strictEqual(updated.description, "Updated description");
      assert.strictEqual(updated.priority, 3);
    });

    it("should not allow overwriting ID", () => {
      const task = blackboard.createTask({
        title: "Test",
        description: "Test",
        priority: 1,
        dependencies: [],
      });

      const originalId = task.id;
      const updated = blackboard.updateTask(task.id, {
        id: "new-id-attempt",
      } as Partial<Task>);

      assert.ok(updated);
      assert.strictEqual(updated.id, originalId);
    });

    it("should return undefined for non-existent task", () => {
      const result = blackboard.updateTask("non-existent", { title: "New" });

      assert.strictEqual(result, undefined);
    });

    it("should update status and emit appropriate event", () => {
      const task = blackboard.createTask({
        title: "Status Test",
        description: "Testing status update",
        priority: 1,
        dependencies: [],
      });

      const emittedEvents: string[] = [];
      events.subscribe(["task.completed"], (event) => {
        emittedEvents.push(event.type);
      });

      blackboard.updateTask(task.id, { status: "completed" });

      setTimeout(() => {
        assert.ok(emittedEvents.includes("task.completed"));
      }, 0);
    });

    it("should recompute dependent task statuses when task completes", () => {
      const dep = blackboard.createTask({
        title: "Dependency",
        description: "A dependency",
        priority: 1,
        dependencies: [],
      });

      const dependent = blackboard.createTask({
        title: "Dependent",
        description: "Depends on first task",
        priority: 2,
        dependencies: [dep.id],
      });

      assert.strictEqual(dependent.status, "pending");

      blackboard.updateTask(dep.id, { status: "completed" });

      const updatedDependent = blackboard.getTask(dependent.id);
      assert.ok(updatedDependent);
      assert.strictEqual(updatedDependent.status, "ready");
    });
  });

  describe("deleteTask", () => {
    it("should delete existing task and return true", () => {
      const task = blackboard.createTask({
        title: "Delete Me",
        description: "To be deleted",
        priority: 1,
        dependencies: [],
      });

      const result = blackboard.deleteTask(task.id);

      assert.strictEqual(result, true);
      assert.strictEqual(blackboard.getTask(task.id), undefined);
    });

    it("should return false for non-existent task", () => {
      const result = blackboard.deleteTask("non-existent");

      assert.strictEqual(result, false);
    });
  });

  describe("getAll", () => {
    it("should return all tasks", () => {
      blackboard.createTask({
        title: "Task 1",
        description: "First",
        priority: 1,
        dependencies: [],
      });
      blackboard.createTask({
        title: "Task 2",
        description: "Second",
        priority: 2,
        dependencies: [],
      });
      blackboard.createTask({
        title: "Task 3",
        description: "Third",
        priority: 3,
        dependencies: [],
      });

      const all = blackboard.getAll();

      assert.strictEqual(all.length, 3);
    });

    it("should return empty array when no tasks", () => {
      const all = blackboard.getAll();

      assert.deepStrictEqual(all, []);
    });
  });

  describe("getReady", () => {
    it("should return only ready tasks sorted by priority", () => {
      const t1 = blackboard.createTask({
        title: "Low Priority",
        description: "Low",
        priority: 1,
        dependencies: [],
      });
      const t2 = blackboard.createTask({
        title: "High Priority",
        description: "High",
        priority: 3,
        dependencies: [],
      });
      const t3 = blackboard.createTask({
        title: "Medium Priority",
        description: "Medium",
        priority: 2,
        dependencies: [],
      });

      const ready = blackboard.getReady();

      assert.strictEqual(ready.length, 3);
      assert.strictEqual(ready[0]?.priority, 3);
      assert.strictEqual(ready[1]?.priority, 2);
      assert.strictEqual(ready[2]?.priority, 1);
    });

    it("should exclude pending tasks", () => {
      const dep = blackboard.createTask({
        title: "Dependency",
        description: "Dep",
        priority: 1,
        dependencies: [],
      });
      blackboard.createTask({
        title: "Pending",
        description: "Pending task",
        priority: 2,
        dependencies: [dep.id],
      });

      const ready = blackboard.getReady();

      assert.strictEqual(ready.length, 1);
      assert.strictEqual(ready[0]?.title, "Dependency");
    });
  });

  describe("getBlocked", () => {
    it("should return only blocked tasks", () => {
      const t1 = blackboard.createTask({
        title: "Ready",
        description: "Ready task",
        priority: 1,
        dependencies: [],
      });
      const t2 = blackboard.createTask({
        title: "To Block",
        description: "Will be blocked",
        priority: 2,
        dependencies: [],
      });

      blackboard.updateTask(t2.id, { status: "blocked" });

      const blocked = blackboard.getBlocked();

      assert.strictEqual(blocked.length, 1);
      assert.strictEqual(blocked[0]?.title, "To Block");
    });
  });

  describe("getByStatus", () => {
    it("should filter tasks by status", () => {
      const t1 = blackboard.createTask({
        title: "Ready 1",
        description: "Ready",
        priority: 1,
        dependencies: [],
      });
      const t2 = blackboard.createTask({
        title: "Ready 2",
        description: "Ready",
        priority: 2,
        dependencies: [],
      });
      blackboard.updateTask(t2.id, { status: "completed" });

      const ready = blackboard.getByStatus("ready");
      const completed = blackboard.getByStatus("completed");

      assert.strictEqual(ready.length, 1);
      assert.strictEqual(completed.length, 1);
      assert.strictEqual(ready[0]?.title, "Ready 1");
      assert.strictEqual(completed[0]?.title, "Ready 2");
    });
  });

  describe("getByWorker", () => {
    it("should return tasks claimed by specific worker", () => {
      const t1 = blackboard.createTask({
        title: "Task 1",
        description: "Task 1",
        priority: 1,
        dependencies: [],
      });
      const t2 = blackboard.createTask({
        title: "Task 2",
        description: "Task 2",
        priority: 2,
        dependencies: [],
      });

      blackboard.claim(t1.id, "worker-1");
      blackboard.claim(t2.id, "worker-2");

      const worker1Tasks = blackboard.getByWorker("worker-1");
      const worker2Tasks = blackboard.getByWorker("worker-2");

      assert.strictEqual(worker1Tasks.length, 1);
      assert.strictEqual(worker2Tasks.length, 1);
      assert.strictEqual(worker1Tasks[0]?.title, "Task 1");
      assert.strictEqual(worker2Tasks[0]?.title, "Task 2");
    });
  });

  describe("claim", () => {
    it("should claim a ready task", () => {
      const task = blackboard.createTask({
        title: "Claimable",
        description: "Ready to claim",
        priority: 1,
        dependencies: [],
      });

      const result = blackboard.claim(task.id, "worker-1");

      assert.strictEqual(result, true);
      const updated = blackboard.getTask(task.id);
      assert.ok(updated);
      assert.strictEqual(updated.status, "claimed");
      assert.strictEqual(updated.claimedBy, "worker-1");
      assert.ok(updated.claimedAt);
    });

    it("should not claim non-existent task", () => {
      const result = blackboard.claim("non-existent", "worker-1");

      assert.strictEqual(result, false);
    });

    it("should not claim non-ready task", () => {
      const dep = blackboard.createTask({
        title: "Dependency",
        description: "Dep",
        priority: 1,
        dependencies: [],
      });
      const task = blackboard.createTask({
        title: "Pending",
        description: "Pending task",
        priority: 2,
        dependencies: [dep.id],
      });

      const result = blackboard.claim(task.id, "worker-1");

      assert.strictEqual(result, false);
    });

    it("should not claim already claimed task", () => {
      const task = blackboard.createTask({
        title: "Claimable",
        description: "Ready to claim",
        priority: 1,
        dependencies: [],
      });

      blackboard.claim(task.id, "worker-1");
      const result = blackboard.claim(task.id, "worker-2");

      assert.strictEqual(result, false);
    });
  });

  describe("release", () => {
    it("should release claimed task back to ready", () => {
      const task = blackboard.createTask({
        title: "Releasable",
        description: "Can be released",
        priority: 1,
        dependencies: [],
      });

      blackboard.claim(task.id, "worker-1");
      blackboard.release(task.id);

      const released = blackboard.getTask(task.id);
      assert.ok(released);
      assert.strictEqual(released.status, "ready");
      assert.strictEqual(released.claimedBy, undefined);
      assert.strictEqual(released.claimedAt, undefined);
    });

    it("should not release non-claimed task", () => {
      const task = blackboard.createTask({
        title: "Ready",
        description: "Not claimed",
        priority: 1,
        dependencies: [],
      });

      blackboard.release(task.id);

      const unchanged = blackboard.getTask(task.id);
      assert.ok(unchanged);
      assert.strictEqual(unchanged.status, "ready");
    });
  });

  describe("addArtifact", () => {
    it("should add artifact to task", () => {
      const task = blackboard.createTask({
        title: "Artifact Test",
        description: "Testing artifacts",
        priority: 1,
        dependencies: [],
      });

      blackboard.addArtifact(task.id, {
        type: "file",
        path: "/path/to/file.ts",
        verified: true,
        confidence: 0.95,
      });

      const updated = blackboard.getTask(task.id);
      assert.ok(updated);
      assert.strictEqual(updated.artifacts.length, 1);
      assert.strictEqual(updated.artifacts[0]?.type, "file");
      assert.strictEqual(updated.artifacts[0]?.path, "/path/to/file.ts");
    });

    it("should not add artifact to non-existent task", () => {
      // Should not throw
      blackboard.addArtifact("non-existent", {
        type: "commit",
        sha: "abc123",
        verified: true,
        confidence: 1.0,
      });
    });
  });

  describe("addNote", () => {
    it("should add note with timestamp", () => {
      const task = blackboard.createTask({
        title: "Note Test",
        description: "Testing notes",
        priority: 1,
        dependencies: [],
      });

      const before = Date.now();
      blackboard.addNote(task.id, {
        author: "test-author",
        content: "This is a note",
        verified: true,
        confidence: 0.9,
      });
      const after = Date.now();

      const updated = blackboard.getTask(task.id);
      assert.ok(updated);
      assert.strictEqual(updated.notes.length, 1);
      assert.strictEqual(updated.notes[0]?.author, "test-author");
      assert.strictEqual(updated.notes[0]?.content, "This is a note");
      assert.ok(updated.notes[0]?.timestamp >= before);
      assert.ok(updated.notes[0]?.timestamp <= after);
    });
  });

  describe("export/import", () => {
    it("should export all tasks", () => {
      blackboard.createTask({
        title: "Task 1",
        description: "First",
        priority: 1,
        dependencies: [],
      });
      blackboard.createTask({
        title: "Task 2",
        description: "Second",
        priority: 2,
        dependencies: [],
      });

      const exported = blackboard.export();

      assert.strictEqual(exported.length, 2);
    });

    it("should import tasks replacing existing", () => {
      blackboard.createTask({
        title: "Existing",
        description: "To be replaced",
        priority: 1,
        dependencies: [],
      });

      const tasksToImport: Task[] = [
        {
          id: "imported-1",
          title: "Imported 1",
          description: "First imported",
          status: "ready",
          priority: 1,
          dependencies: [],
          artifacts: [],
          notes: [],
        },
        {
          id: "imported-2",
          title: "Imported 2",
          description: "Second imported",
          status: "completed",
          priority: 2,
          dependencies: [],
          artifacts: [],
          notes: [],
        },
      ];

      blackboard.import(tasksToImport);

      const all = blackboard.getAll();
      assert.strictEqual(all.length, 2);
      assert.ok(blackboard.getTask("imported-1"));
      assert.ok(blackboard.getTask("imported-2"));
    });
  });
});
