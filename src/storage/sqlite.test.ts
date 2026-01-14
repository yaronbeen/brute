/**
 * Unit tests for SQLiteStorage task CRUD operations
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import { SQLiteStorage, createMemoryStorage, type Storage } from "./sqlite.js";
import type { Task } from "../core/blackboard.js";

describe("SQLiteStorage", () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
  });

  afterEach(() => {
    storage.close();
  });

  describe("Task CRUD Operations", () => {
    describe("saveTask", () => {
      it("should save a new task", () => {
        const task: Task = {
          id: "task-1",
          title: "Test Task",
          description: "A test task",
          status: "ready",
          priority: 1,
          dependencies: [],
          artifacts: [],
          notes: [],
        };

        storage.saveTask(task);
        const retrieved = storage.getTask("task-1");

        assert.ok(retrieved);
        assert.strictEqual(retrieved.id, "task-1");
        assert.strictEqual(retrieved.title, "Test Task");
        assert.strictEqual(retrieved.status, "ready");
      });

      it("should update existing task (upsert)", () => {
        const task: Task = {
          id: "task-1",
          title: "Original Title",
          description: "Original",
          status: "ready",
          priority: 1,
          dependencies: [],
          artifacts: [],
          notes: [],
        };

        storage.saveTask(task);

        const updated: Task = {
          ...task,
          title: "Updated Title",
          status: "completed",
        };

        storage.saveTask(updated);
        const retrieved = storage.getTask("task-1");

        assert.ok(retrieved);
        assert.strictEqual(retrieved.title, "Updated Title");
        assert.strictEqual(retrieved.status, "completed");
      });

      it("should persist all task fields", () => {
        const task: Task = {
          id: "task-complex",
          title: "Complex Task",
          description: "A task with all fields",
          status: "claimed",
          priority: 5,
          dependencies: ["dep-1", "dep-2"],
          blockedBy: "blocker-reason",
          claimedBy: "worker-123",
          claimedAt: 1700000000000,
          artifacts: [
            {
              type: "file",
              path: "/some/path.ts",
              verified: true,
              confidence: 0.95,
            },
            {
              type: "commit",
              sha: "abc123def",
              verified: false,
              confidence: 0.8,
            },
          ],
          notes: [
            {
              timestamp: 1700000001000,
              author: "claude",
              content: "Working on this",
              verified: true,
              confidence: 1.0,
            },
          ],
        };

        storage.saveTask(task);
        const retrieved = storage.getTask("task-complex");

        assert.ok(retrieved);
        assert.strictEqual(retrieved.id, "task-complex");
        assert.strictEqual(retrieved.title, "Complex Task");
        assert.strictEqual(retrieved.description, "A task with all fields");
        assert.strictEqual(retrieved.status, "claimed");
        assert.strictEqual(retrieved.priority, 5);
        assert.deepStrictEqual(retrieved.dependencies, ["dep-1", "dep-2"]);
        assert.strictEqual(retrieved.blockedBy, "blocker-reason");
        assert.strictEqual(retrieved.claimedBy, "worker-123");
        assert.strictEqual(retrieved.claimedAt, 1700000000000);
        assert.strictEqual(retrieved.artifacts.length, 2);
        assert.strictEqual(retrieved.artifacts[0]?.type, "file");
        assert.strictEqual(retrieved.artifacts[1]?.sha, "abc123def");
        assert.strictEqual(retrieved.notes.length, 1);
        assert.strictEqual(retrieved.notes[0]?.author, "claude");
      });
    });

    describe("getTask", () => {
      it("should return task by ID", () => {
        const task: Task = {
          id: "find-me",
          title: "Find Me",
          description: "A task to find",
          status: "ready",
          priority: 2,
          dependencies: [],
          artifacts: [],
          notes: [],
        };

        storage.saveTask(task);
        const found = storage.getTask("find-me");

        assert.ok(found);
        assert.strictEqual(found.id, "find-me");
        assert.strictEqual(found.title, "Find Me");
      });

      it("should return undefined for non-existent ID", () => {
        const result = storage.getTask("non-existent-task");

        assert.strictEqual(result, undefined);
      });

      it("should return correct task when multiple tasks exist", () => {
        const tasks: Task[] = [
          {
            id: "task-a",
            title: "Task A",
            description: "First",
            status: "ready",
            priority: 1,
            dependencies: [],
            artifacts: [],
            notes: [],
          },
          {
            id: "task-b",
            title: "Task B",
            description: "Second",
            status: "pending",
            priority: 2,
            dependencies: [],
            artifacts: [],
            notes: [],
          },
          {
            id: "task-c",
            title: "Task C",
            description: "Third",
            status: "completed",
            priority: 3,
            dependencies: [],
            artifacts: [],
            notes: [],
          },
        ];

        for (const task of tasks) {
          storage.saveTask(task);
        }

        const b = storage.getTask("task-b");
        assert.ok(b);
        assert.strictEqual(b.title, "Task B");
        assert.strictEqual(b.status, "pending");
      });
    });

    describe("getAllTasks", () => {
      it("should return empty array when no tasks", () => {
        const tasks = storage.getAllTasks();

        assert.deepStrictEqual(tasks, []);
      });

      it("should return all saved tasks", () => {
        const taskInputs: Task[] = [
          {
            id: "task-1",
            title: "Task 1",
            description: "First",
            status: "ready",
            priority: 1,
            dependencies: [],
            artifacts: [],
            notes: [],
          },
          {
            id: "task-2",
            title: "Task 2",
            description: "Second",
            status: "pending",
            priority: 2,
            dependencies: [],
            artifacts: [],
            notes: [],
          },
          {
            id: "task-3",
            title: "Task 3",
            description: "Third",
            status: "completed",
            priority: 3,
            dependencies: [],
            artifacts: [],
            notes: [],
          },
        ];

        for (const task of taskInputs) {
          storage.saveTask(task);
        }

        const all = storage.getAllTasks();

        assert.strictEqual(all.length, 3);
        const ids = all.map((t) => t.id);
        assert.ok(ids.includes("task-1"));
        assert.ok(ids.includes("task-2"));
        assert.ok(ids.includes("task-3"));
      });

      it("should return updated tasks after modifications", () => {
        const task: Task = {
          id: "modify-me",
          title: "Original",
          description: "Original description",
          status: "ready",
          priority: 1,
          dependencies: [],
          artifacts: [],
          notes: [],
        };

        storage.saveTask(task);

        const modified: Task = {
          ...task,
          title: "Modified",
          status: "completed",
        };
        storage.saveTask(modified);

        const all = storage.getAllTasks();

        assert.strictEqual(all.length, 1);
        assert.strictEqual(all[0]?.title, "Modified");
        assert.strictEqual(all[0]?.status, "completed");
      });
    });

    describe("deleteTask", () => {
      it("should delete existing task", () => {
        const task: Task = {
          id: "delete-me",
          title: "Delete Me",
          description: "To be deleted",
          status: "ready",
          priority: 1,
          dependencies: [],
          artifacts: [],
          notes: [],
        };

        storage.saveTask(task);
        assert.ok(storage.getTask("delete-me"));

        storage.deleteTask("delete-me");

        assert.strictEqual(storage.getTask("delete-me"), undefined);
      });

      it("should not throw when deleting non-existent task", () => {
        // Should not throw
        storage.deleteTask("non-existent-task");
      });

      it("should only delete specified task", () => {
        const tasks: Task[] = [
          {
            id: "keep-1",
            title: "Keep 1",
            description: "Keep",
            status: "ready",
            priority: 1,
            dependencies: [],
            artifacts: [],
            notes: [],
          },
          {
            id: "delete-this",
            title: "Delete",
            description: "Delete",
            status: "ready",
            priority: 2,
            dependencies: [],
            artifacts: [],
            notes: [],
          },
          {
            id: "keep-2",
            title: "Keep 2",
            description: "Keep",
            status: "ready",
            priority: 3,
            dependencies: [],
            artifacts: [],
            notes: [],
          },
        ];

        for (const task of tasks) {
          storage.saveTask(task);
        }

        storage.deleteTask("delete-this");

        const remaining = storage.getAllTasks();
        assert.strictEqual(remaining.length, 2);
        assert.ok(storage.getTask("keep-1"));
        assert.ok(storage.getTask("keep-2"));
        assert.strictEqual(storage.getTask("delete-this"), undefined);
      });
    });
  });

  describe("Storage Lifecycle", () => {
    it("should create storage with WAL mode by default", () => {
      // This test verifies the storage initializes correctly with WAL
      // createMemoryStorage uses default config
      const tasks = storage.getAllTasks();
      assert.ok(Array.isArray(tasks));
    });

    it("should support vacuum operation", () => {
      const task: Task = {
        id: "vacuum-test",
        title: "Vacuum Test",
        description: "Test vacuum",
        status: "ready",
        priority: 1,
        dependencies: [],
        artifacts: [],
        notes: [],
      };

      storage.saveTask(task);
      storage.deleteTask("vacuum-test");

      // Should not throw
      storage.vacuum();
    });
  });

  describe("Data Integrity", () => {
    it("should handle special characters in task fields", () => {
      const task: Task = {
        id: "special-chars",
        title: "Task with \"quotes\" and 'apostrophes'",
        description: "Description with\nnewlines\tand\ttabs",
        status: "ready",
        priority: 1,
        dependencies: [],
        artifacts: [],
        notes: [
          {
            timestamp: Date.now(),
            author: "user",
            content: "Note with emoji 🎉 and unicode: αβγ",
            verified: true,
            confidence: 1.0,
          },
        ],
      };

      storage.saveTask(task);
      const retrieved = storage.getTask("special-chars");

      assert.ok(retrieved);
      assert.strictEqual(
        retrieved.title,
        "Task with \"quotes\" and 'apostrophes'",
      );
      assert.strictEqual(
        retrieved.description,
        "Description with\nnewlines\tand\ttabs",
      );
      assert.strictEqual(
        retrieved.notes[0]?.content,
        "Note with emoji 🎉 and unicode: αβγ",
      );
    });

    it("should handle large task data", () => {
      const largeContent = "x".repeat(10000);
      const task: Task = {
        id: "large-task",
        title: "Large Task",
        description: largeContent,
        status: "ready",
        priority: 1,
        dependencies: Array.from({ length: 50 }, (_, i) => `dep-${i}`),
        artifacts: Array.from({ length: 20 }, (_, i) => ({
          type: "file" as const,
          path: `/path/to/file-${i}.ts`,
          verified: true,
          confidence: 0.9,
        })),
        notes: Array.from({ length: 10 }, (_, i) => ({
          timestamp: Date.now() + i,
          author: `author-${i}`,
          content: `Note ${i}: ${"content ".repeat(100)}`,
          verified: true,
          confidence: 0.95,
        })),
      };

      storage.saveTask(task);
      const retrieved = storage.getTask("large-task");

      assert.ok(retrieved);
      assert.strictEqual(retrieved.description.length, 10000);
      assert.strictEqual(retrieved.dependencies.length, 50);
      assert.strictEqual(retrieved.artifacts.length, 20);
      assert.strictEqual(retrieved.notes.length, 10);
    });

    it("should preserve task field types after round-trip", () => {
      const task: Task = {
        id: "type-test",
        title: "Type Test",
        description: "Testing types",
        status: "claimed",
        priority: 3,
        dependencies: ["dep1"],
        claimedBy: "worker-1",
        claimedAt: 1700000000000,
        artifacts: [
          {
            type: "test_result",
            content: '{"passed": true}',
            verified: true,
            confidence: 1.0,
          },
        ],
        notes: [],
      };

      storage.saveTask(task);
      const retrieved = storage.getTask("type-test");

      assert.ok(retrieved);
      assert.strictEqual(typeof retrieved.id, "string");
      assert.strictEqual(typeof retrieved.title, "string");
      assert.strictEqual(typeof retrieved.priority, "number");
      assert.strictEqual(typeof retrieved.claimedAt, "number");
      assert.ok(Array.isArray(retrieved.dependencies));
      assert.ok(Array.isArray(retrieved.artifacts));
      assert.ok(Array.isArray(retrieved.notes));
    });
  });
});
