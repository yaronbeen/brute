/**
 * Model Gateway - LLM Interface with cost tracking and rate limiting
 * Supports multiple providers with unified interface
 */

import Anthropic from "@anthropic-ai/sdk";
import type { EventStream } from "./events.js";

export interface ModelConfig {
  provider: "anthropic" | "openai" | "local";
  model: string;
  maxTokens: number;
  temperature: number;
  rateLimitRPM: number;
  costPerInputToken: number;
  costPerOutputToken: number;
}

export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface CompletionRequest {
  prompt: string;
  systemPrompt?: string;
  model?: string;
  maxTokens?: number;
  temperature?: number;
  tools?: ToolDefinition[];
  stopSequences?: string[];
}

export interface CompletionResult {
  content: string;
  toolCalls?: ToolCall[];
  usage: {
    inputTokens: number;
    outputTokens: number;
    cost: number;
  };
  latency: number;
  model: string;
  stopReason?: string;
}

export interface UsageStats {
  totalCost: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  calls: number;
}

export interface ModelGateway {
  complete(request: CompletionRequest): Promise<CompletionResult>;
  stream(request: CompletionRequest): AsyncIterable<string>;

  // Cost & usage tracking
  getUsage(): UsageStats;
  setBudget(maxCost: number): void;
  getRemainingBudget(): number;

  // Rate limiting
  getQueueDepth(): number;
  waitForCapacity(): Promise<void>;
}

// Default model configurations
const DEFAULT_CONFIGS: Map<string, ModelConfig> = new Map([
  [
    "default",
    {
      provider: "anthropic",
      model: "claude-sonnet-4-20250514",
      maxTokens: 4096,
      temperature: 0.7,
      rateLimitRPM: 60,
      costPerInputToken: 0.000003, // $3/1M
      costPerOutputToken: 0.000015, // $15/1M
    },
  ],
  [
    "claude-sonnet",
    {
      provider: "anthropic",
      model: "claude-sonnet-4-20250514",
      maxTokens: 4096,
      temperature: 0.7,
      rateLimitRPM: 60,
      costPerInputToken: 0.000003,
      costPerOutputToken: 0.000015,
    },
  ],
  [
    "claude-haiku",
    {
      provider: "anthropic",
      model: "claude-3-5-haiku-20241022",
      maxTokens: 4096,
      temperature: 0.7,
      rateLimitRPM: 100,
      costPerInputToken: 0.0000008, // $0.80/1M
      costPerOutputToken: 0.000004, // $4/1M
    },
  ],
]);

/**
 * Model Gateway implementation with Anthropic SDK
 */
export class ModelGatewayImpl implements ModelGateway {
  private client: Anthropic;
  private configs: Map<string, ModelConfig>;
  private usage: UsageStats = {
    totalCost: 0,
    totalTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    calls: 0,
  };
  private budget: number = Infinity;
  private lastCallTime: number = 0;
  private queueDepth: number = 0;

  constructor(
    private events: EventStream,
    configs?: Map<string, ModelConfig>,
  ) {
    this.client = new Anthropic();
    this.configs = configs ?? DEFAULT_CONFIGS;
  }

  /**
   * Complete a prompt using the specified model
   */
  async complete(request: CompletionRequest): Promise<CompletionResult> {
    // Check budget
    if (this.usage.totalCost >= this.budget) {
      throw new Error("Budget exhausted");
    }

    // Rate limiting
    await this.waitForCapacity();

    const configKey = request.model ?? "default";
    const config = this.configs.get(configKey);
    if (!config) {
      throw new Error(`Unknown model config: ${configKey}`);
    }

    this.queueDepth++;
    const start = Date.now();

    try {
      const response = await this.callAnthropic(config, request);

      const result: CompletionResult = {
        content: response.content,
        ...(response.toolCalls && { toolCalls: response.toolCalls }),
        usage: {
          inputTokens: response.inputTokens,
          outputTokens: response.outputTokens,
          cost:
            response.inputTokens * config.costPerInputToken +
            response.outputTokens * config.costPerOutputToken,
        },
        latency: Date.now() - start,
        model: config.model,
        ...(response.stopReason && { stopReason: response.stopReason }),
      };

      // Track usage
      this.usage.totalCost += result.usage.cost;
      this.usage.totalTokens +=
        result.usage.inputTokens + result.usage.outputTokens;
      this.usage.inputTokens += result.usage.inputTokens;
      this.usage.outputTokens += result.usage.outputTokens;
      this.usage.calls++;

      this.events.emit({
        type: "model.completed",
        source: "model-gateway",
        payload: {
          model: config.model,
          tokens: result.usage.inputTokens + result.usage.outputTokens,
          cost: result.usage.cost,
          latency: result.latency,
        },
      });

      return result;
    } finally {
      this.queueDepth--;
      this.lastCallTime = Date.now();
    }
  }

  /**
   * Stream a completion
   */
  async *stream(request: CompletionRequest): AsyncIterable<string> {
    // Check budget
    if (this.usage.totalCost >= this.budget) {
      throw new Error("Budget exhausted");
    }

    await this.waitForCapacity();

    const configKey = request.model ?? "default";
    const config = this.configs.get(configKey);
    if (!config) {
      throw new Error(`Unknown model config: ${configKey}`);
    }

    this.queueDepth++;
    const start = Date.now();

    try {
      const stream = await this.client.messages.stream({
        model: config.model,
        max_tokens: request.maxTokens ?? config.maxTokens,
        temperature: request.temperature ?? config.temperature,
        ...(request.systemPrompt && { system: request.systemPrompt }),
        messages: [{ role: "user", content: request.prompt }],
        ...(request.tools && { tools: request.tools }),
        ...(request.stopSequences && { stop_sequences: request.stopSequences }),
      });

      let inputTokens = 0;
      let outputTokens = 0;

      for await (const event of stream) {
        if (
          event.type === "content_block_delta" &&
          event.delta.type === "text_delta"
        ) {
          yield event.delta.text;
        }
        if (event.type === "message_delta" && event.usage) {
          outputTokens = event.usage.output_tokens;
        }
        if (event.type === "message_start" && event.message.usage) {
          inputTokens = event.message.usage.input_tokens;
        }
      }

      // Track usage
      const cost =
        inputTokens * config.costPerInputToken +
        outputTokens * config.costPerOutputToken;
      this.usage.totalCost += cost;
      this.usage.totalTokens += inputTokens + outputTokens;
      this.usage.inputTokens += inputTokens;
      this.usage.outputTokens += outputTokens;
      this.usage.calls++;

      this.events.emit({
        type: "model.completed",
        source: "model-gateway",
        payload: {
          model: config.model,
          tokens: inputTokens + outputTokens,
          cost,
          latency: Date.now() - start,
        },
      });
    } finally {
      this.queueDepth--;
      this.lastCallTime = Date.now();
    }
  }

  /**
   * Get current usage statistics
   */
  getUsage(): UsageStats {
    return { ...this.usage };
  }

  /**
   * Set maximum budget
   */
  setBudget(maxCost: number): void {
    this.budget = maxCost;
  }

  /**
   * Get remaining budget
   */
  getRemainingBudget(): number {
    return Math.max(0, this.budget - this.usage.totalCost);
  }

  /**
   * Get current queue depth
   */
  getQueueDepth(): number {
    return this.queueDepth;
  }

  /**
   * Wait for rate limit capacity
   */
  async waitForCapacity(): Promise<void> {
    const config = this.configs.get("default")!;
    const minInterval = 60000 / config.rateLimitRPM;
    const elapsed = Date.now() - this.lastCallTime;

    if (elapsed < minInterval) {
      await new Promise((resolve) =>
        setTimeout(resolve, minInterval - elapsed),
      );
    }
  }

  /**
   * Call Anthropic API
   */
  private async callAnthropic(
    config: ModelConfig,
    request: CompletionRequest,
  ): Promise<{
    content: string;
    toolCalls?: ToolCall[];
    inputTokens: number;
    outputTokens: number;
    stopReason: string;
  }> {
    const response = await this.client.messages.create({
      model: config.model,
      max_tokens: request.maxTokens ?? config.maxTokens,
      temperature: request.temperature ?? config.temperature,
      ...(request.systemPrompt && { system: request.systemPrompt }),
      messages: [{ role: "user", content: request.prompt }],
      ...(request.tools && { tools: request.tools }),
      ...(request.stopSequences && { stop_sequences: request.stopSequences }),
    });

    // Extract text content and tool calls
    let content = "";
    const toolCalls: ToolCall[] = [];

    for (const block of response.content) {
      if (block.type === "text") {
        content += block.text;
      } else if (block.type === "tool_use") {
        toolCalls.push({
          id: block.id,
          name: block.name,
          input: block.input as Record<string, unknown>,
        });
      }
    }

    return {
      content,
      ...(toolCalls.length > 0 && { toolCalls }),
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      stopReason: response.stop_reason ?? "end_turn",
    };
  }
}

/**
 * Create a new Model Gateway instance
 */
export function createModelGateway(
  events: EventStream,
  configs?: Map<string, ModelConfig>,
): ModelGateway {
  return new ModelGatewayImpl(events, configs);
}
