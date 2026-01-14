/**
 * Tool Registry - Execution Capabilities for Workers
 * Workers use tools to actually DO things: edit files, run commands, search code
 */

import * as fs from "fs/promises";
import * as path from "path";
import { exec } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);

export interface JSONSchema {
  type: string;
  properties?: Record<string, JSONSchema>;
  required?: string[];
  items?: JSONSchema;
  description?: string;
  enum?: string[];
}

export interface SideEffect {
  type:
    | "file_created"
    | "file_modified"
    | "file_deleted"
    | "command_run"
    | "api_call";
  target: string;
  before?: string;
  after?: string;
}

export interface ToolResult {
  success: boolean;
  output: unknown;
  error?: string;
  sideEffects?: SideEffect[];
  rollback?: () => Promise<void>;
}

export interface ExecutionContext {
  workingDir: string;
  workerId: string;
  taskId?: string;
  timeout?: number;
}

export interface Tool {
  name: string;
  description: string;
  parameters: JSONSchema;
  dangerous: boolean;
  reversible: boolean;
  execute: (params: unknown, context: ExecutionContext) => Promise<ToolResult>;
}

export interface ToolRegistry {
  register(tool: Tool): void;
  unregister(name: string): void;
  get(name: string): Tool | undefined;
  list(): Tool[];
  listDangerous(): Tool[];
  execute(
    name: string,
    params: unknown,
    context: ExecutionContext,
  ): Promise<ToolResult>;
}

/**
 * Tool Registry implementation
 */
export class ToolRegistryImpl implements ToolRegistry {
  private tools: Map<string, Tool> = new Map();

  constructor() {
    // Register built-in tools
    for (const tool of BUILTIN_TOOLS) {
      this.register(tool);
    }
  }

  register(tool: Tool): void {
    this.tools.set(tool.name, tool);
  }

  unregister(name: string): void {
    this.tools.delete(name);
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  list(): Tool[] {
    return Array.from(this.tools.values());
  }

  listDangerous(): Tool[] {
    return Array.from(this.tools.values()).filter((t) => t.dangerous);
  }

  async execute(
    name: string,
    params: unknown,
    context: ExecutionContext,
  ): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        success: false,
        output: null,
        error: `Unknown tool: ${name}`,
      };
    }

    try {
      return await tool.execute(params, context);
    } catch (error) {
      return {
        success: false,
        output: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

// ==================== Built-in Tools ====================

const BUILTIN_TOOLS: Tool[] = [
  {
    name: "read_file",
    description: "Read contents of a file",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to the file" },
      },
      required: ["path"],
    },
    dangerous: false,
    reversible: true,
    execute: async (params, context) => {
      const { path: filePath } = params as { path: string };
      const fullPath = path.isAbsolute(filePath)
        ? filePath
        : path.join(context.workingDir, filePath);

      try {
        const content = await fs.readFile(fullPath, "utf-8");
        return { success: true, output: content };
      } catch (error) {
        return {
          success: false,
          output: null,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  },
  {
    name: "write_file",
    description: "Write contents to a file",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to the file" },
        content: { type: "string", description: "Content to write" },
      },
      required: ["path", "content"],
    },
    dangerous: true,
    reversible: true,
    execute: async (params, context) => {
      const { path: filePath, content } = params as {
        path: string;
        content: string;
      };
      const fullPath = path.isAbsolute(filePath)
        ? filePath
        : path.join(context.workingDir, filePath);

      // Save original content for rollback
      let originalContent: string | undefined;
      let fileExisted = true;
      try {
        originalContent = await fs.readFile(fullPath, "utf-8");
      } catch {
        fileExisted = false;
      }

      // Ensure directory exists
      await fs.mkdir(path.dirname(fullPath), { recursive: true });

      // Write file
      await fs.writeFile(fullPath, content, "utf-8");

      const sideEffect: SideEffect = {
        type: fileExisted ? "file_modified" : "file_created",
        target: fullPath,
        ...(originalContent !== undefined && { before: originalContent }),
        after: content,
      };

      return {
        success: true,
        output: `Wrote ${content.length} bytes to ${filePath}`,
        sideEffects: [sideEffect],
        rollback: async () => {
          if (fileExisted && originalContent !== undefined) {
            await fs.writeFile(fullPath, originalContent, "utf-8");
          } else {
            await fs.unlink(fullPath);
          }
        },
      };
    },
  },
  {
    name: "list_files",
    description: "List files in a directory",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Directory path" },
        recursive: {
          type: "boolean",
          description: "List recursively (default: false)",
        },
      },
      required: ["path"],
    },
    dangerous: false,
    reversible: true,
    execute: async (params, context) => {
      const { path: dirPath, recursive } = params as {
        path: string;
        recursive?: boolean;
      };
      const fullPath = path.isAbsolute(dirPath)
        ? dirPath
        : path.join(context.workingDir, dirPath);

      try {
        if (recursive) {
          const files = await listFilesRecursive(fullPath);
          return { success: true, output: files };
        } else {
          const entries = await fs.readdir(fullPath, { withFileTypes: true });
          const files = entries.map((e) => ({
            name: e.name,
            isDirectory: e.isDirectory(),
          }));
          return { success: true, output: files };
        }
      } catch (error) {
        return {
          success: false,
          output: null,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  },
  {
    name: "search_files",
    description: "Search for files matching a pattern",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Glob pattern to match" },
        path: { type: "string", description: "Starting directory" },
      },
      required: ["pattern"],
    },
    dangerous: false,
    reversible: true,
    execute: async (params, context) => {
      const { pattern, path: startPath } = params as {
        pattern: string;
        path?: string;
      };
      const fullPath = startPath
        ? path.isAbsolute(startPath)
          ? startPath
          : path.join(context.workingDir, startPath)
        : context.workingDir;

      try {
        // Simple glob implementation using find
        const { stdout } = await execAsync(
          `find "${fullPath}" -name "${pattern}" -type f 2>/dev/null | head -100`,
          { timeout: context.timeout ?? 30000 },
        );
        const files = stdout.trim().split("\n").filter(Boolean);
        return { success: true, output: files };
      } catch (error) {
        return {
          success: false,
          output: null,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  },
  {
    name: "grep",
    description: "Search for text in files",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Text pattern to search for" },
        path: { type: "string", description: "File or directory to search" },
        recursive: { type: "boolean", description: "Search recursively" },
      },
      required: ["pattern", "path"],
    },
    dangerous: false,
    reversible: true,
    execute: async (params, context) => {
      const {
        pattern,
        path: searchPath,
        recursive,
      } = params as {
        pattern: string;
        path: string;
        recursive?: boolean;
      };
      const fullPath = path.isAbsolute(searchPath)
        ? searchPath
        : path.join(context.workingDir, searchPath);

      try {
        const flags = recursive ? "-rn" : "-n";
        const { stdout } = await execAsync(
          `grep ${flags} "${pattern}" "${fullPath}" 2>/dev/null | head -100`,
          { timeout: context.timeout ?? 30000 },
        );
        return { success: true, output: stdout };
      } catch (error) {
        // grep returns exit code 1 when no matches found
        if (
          error instanceof Error &&
          "code" in error &&
          (error as NodeJS.ErrnoException).code === "1"
        ) {
          return { success: true, output: "No matches found" };
        }
        return {
          success: false,
          output: null,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  },
  {
    name: "run_command",
    description: "Execute a shell command",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Command to execute" },
        cwd: { type: "string", description: "Working directory" },
      },
      required: ["command"],
    },
    dangerous: true,
    reversible: false,
    execute: async (params, context) => {
      const { command, cwd } = params as { command: string; cwd?: string };
      const workDir = cwd
        ? path.isAbsolute(cwd)
          ? cwd
          : path.join(context.workingDir, cwd)
        : context.workingDir;

      try {
        const { stdout, stderr } = await execAsync(command, {
          cwd: workDir,
          timeout: context.timeout ?? 60000,
        });

        return {
          success: true,
          output: { stdout, stderr },
          sideEffects: [
            {
              type: "command_run",
              target: command,
            },
          ],
        };
      } catch (error) {
        return {
          success: false,
          output: null,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  },
  {
    name: "delete_file",
    description: "Delete a file",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to the file" },
      },
      required: ["path"],
    },
    dangerous: true,
    reversible: true,
    execute: async (params, context) => {
      const { path: filePath } = params as { path: string };
      const fullPath = path.isAbsolute(filePath)
        ? filePath
        : path.join(context.workingDir, filePath);

      // Save content for rollback
      let originalContent: string;
      try {
        originalContent = await fs.readFile(fullPath, "utf-8");
      } catch {
        return {
          success: false,
          output: null,
          error: `File not found: ${filePath}`,
        };
      }

      await fs.unlink(fullPath);

      return {
        success: true,
        output: `Deleted ${filePath}`,
        sideEffects: [
          {
            type: "file_deleted",
            target: fullPath,
            before: originalContent,
          },
        ],
        rollback: async () => {
          await fs.writeFile(fullPath, originalContent, "utf-8");
        },
      };
    },
  },
];

/**
 * Recursively list files in a directory
 */
async function listFilesRecursive(
  dir: string,
  baseDir?: string,
): Promise<string[]> {
  const base = baseDir ?? dir;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Skip common non-essential directories
      if (!["node_modules", ".git", "dist", ".next"].includes(entry.name)) {
        files.push(...(await listFilesRecursive(fullPath, base)));
      }
    } else {
      files.push(path.relative(base, fullPath));
    }
  }

  return files;
}

/**
 * Create a new Tool Registry instance
 */
export function createToolRegistry(): ToolRegistry {
  return new ToolRegistryImpl();
}
