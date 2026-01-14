/**
 * Human Gateway - Human-in-the-loop approvals and requests
 * Handles dangerous operations, stuck tasks, and clarifications
 */

import { v4 as uuid } from "uuid";
import type { EventStream } from "./events.js";

export type RequestType =
  | "approval"
  | "clarification"
  | "stuck"
  | "dangerous_action"
  | "checkpoint_restore";

export type RequestPriority = "low" | "normal" | "high" | "critical";

export type ResponseType = "approved" | "denied" | "answered" | "deferred";

export interface HumanRequest {
  id: string;
  type: RequestType;
  priority: RequestPriority;
  title: string;
  description: string;
  context: Record<string, unknown>;
  requester: string;
  created: number;
  expiresAt?: number;
  autoApproveAfter?: number;
}

export interface HumanResponse {
  requestId: string;
  type: ResponseType;
  answer?: string;
  respondedAt: number;
  respondedBy: string;
}

export interface HumanGateway {
  // Request handling
  request(req: Omit<HumanRequest, "id" | "created">): Promise<HumanResponse>;
  requestAsync(req: Omit<HumanRequest, "id" | "created">): HumanRequest;
  respond(
    requestId: string,
    response: Omit<HumanResponse, "requestId" | "respondedAt">,
  ): void;

  // Query pending requests
  getPending(): HumanRequest[];
  getPendingByPriority(priority: RequestPriority): HumanRequest[];
  getRequest(id: string): HumanRequest | undefined;

  // Auto-approval rules
  addAutoApproveRule(rule: AutoApproveRule): void;
  removeAutoApproveRule(ruleId: string): void;
}

export interface AutoApproveRule {
  id: string;
  name: string;
  match: (request: HumanRequest) => boolean;
  maxRisk: number;
}

/**
 * Human Gateway implementation
 */
export class HumanGatewayImpl implements HumanGateway {
  private pending: Map<string, HumanRequest> = new Map();
  private waiters: Map<string, (response: HumanResponse) => void> = new Map();
  private autoApproveRules: Map<string, AutoApproveRule> = new Map();

  constructor(private events: EventStream) {
    // Set up expiration checker
    setInterval(() => this.checkExpirations(), 10000);
  }

  /**
   * Submit a request and wait for response (blocking)
   */
  async request(
    input: Omit<HumanRequest, "id" | "created">,
  ): Promise<HumanResponse> {
    const request = this.createRequest(input);

    // Check auto-approve rules first
    const autoApproved = this.checkAutoApprove(request);
    if (autoApproved) {
      return autoApproved;
    }

    // Emit request event
    this.events.emit({
      type: "human.request",
      source: input.requester,
      payload: { request },
    });

    // Wait for response
    return new Promise<HumanResponse>((resolve) => {
      this.waiters.set(request.id, resolve);
      this.pending.set(request.id, request);

      // Auto-approve timeout if configured
      if (input.autoApproveAfter) {
        setTimeout(() => {
          if (this.pending.has(request.id)) {
            const autoResponse: HumanResponse = {
              requestId: request.id,
              type: "approved",
              respondedAt: Date.now(),
              respondedBy: "auto-timeout",
            };
            this.handleResponse(request.id, autoResponse);
            this.events.emit({
              type: "human.auto_approved",
              source: "human-gateway",
              payload: { request, reason: "timeout" },
            });
          }
        }, input.autoApproveAfter);
      }
    });
  }

  /**
   * Submit a request without blocking (fire-and-forget)
   */
  requestAsync(input: Omit<HumanRequest, "id" | "created">): HumanRequest {
    const request = this.createRequest(input);
    this.pending.set(request.id, request);

    this.events.emit({
      type: "human.request",
      source: input.requester,
      payload: { request },
    });

    return request;
  }

  /**
   * Respond to a pending request
   */
  respond(
    requestId: string,
    response: Omit<HumanResponse, "requestId" | "respondedAt">,
  ): void {
    const fullResponse: HumanResponse = {
      ...response,
      requestId,
      respondedAt: Date.now(),
    };
    this.handleResponse(requestId, fullResponse);
  }

  /**
   * Get all pending requests
   */
  getPending(): HumanRequest[] {
    return Array.from(this.pending.values()).sort(
      (a, b) => this.priorityValue(b.priority) - this.priorityValue(a.priority),
    );
  }

  /**
   * Get pending requests by priority
   */
  getPendingByPriority(priority: RequestPriority): HumanRequest[] {
    return Array.from(this.pending.values()).filter(
      (r) => r.priority === priority,
    );
  }

  /**
   * Get a specific request
   */
  getRequest(id: string): HumanRequest | undefined {
    return this.pending.get(id);
  }

  /**
   * Add an auto-approve rule
   */
  addAutoApproveRule(rule: AutoApproveRule): void {
    this.autoApproveRules.set(rule.id, rule);
  }

  /**
   * Remove an auto-approve rule
   */
  removeAutoApproveRule(ruleId: string): void {
    this.autoApproveRules.delete(ruleId);
  }

  /**
   * Create a request object
   */
  private createRequest(
    input: Omit<HumanRequest, "id" | "created">,
  ): HumanRequest {
    return {
      id: `req-${uuid().slice(0, 8)}`,
      created: Date.now(),
      type: input.type,
      priority: input.priority,
      title: input.title,
      description: input.description,
      context: input.context,
      requester: input.requester,
      ...(input.expiresAt !== undefined && { expiresAt: input.expiresAt }),
      ...(input.autoApproveAfter !== undefined && {
        autoApproveAfter: input.autoApproveAfter,
      }),
    };
  }

  /**
   * Handle a response to a request
   */
  private handleResponse(requestId: string, response: HumanResponse): void {
    const request = this.pending.get(requestId);
    if (!request) return;

    // Remove from pending
    this.pending.delete(requestId);

    // Emit response event
    this.events.emit({
      type: "human.response",
      source: "human-gateway",
      payload: { request, response },
    });

    // Resolve waiter if exists
    const waiter = this.waiters.get(requestId);
    if (waiter) {
      waiter(response);
      this.waiters.delete(requestId);
    }
  }

  /**
   * Check if request matches any auto-approve rules
   */
  private checkAutoApprove(request: HumanRequest): HumanResponse | undefined {
    for (const rule of this.autoApproveRules.values()) {
      if (rule.match(request)) {
        const response: HumanResponse = {
          requestId: request.id,
          type: "approved",
          respondedAt: Date.now(),
          respondedBy: `auto-rule:${rule.name}`,
        };

        this.events.emit({
          type: "human.auto_approved",
          source: "human-gateway",
          payload: { request, rule: rule.name },
        });

        return response;
      }
    }
    return undefined;
  }

  /**
   * Check for expired requests
   */
  private checkExpirations(): void {
    const now = Date.now();
    for (const request of this.pending.values()) {
      if (request.expiresAt && request.expiresAt < now) {
        const response: HumanResponse = {
          requestId: request.id,
          type: "denied",
          answer: "Request expired",
          respondedAt: now,
          respondedBy: "system-expiration",
        };
        this.handleResponse(request.id, response);
      }
    }
  }

  /**
   * Convert priority to numeric value for sorting
   */
  private priorityValue(priority: RequestPriority): number {
    switch (priority) {
      case "critical":
        return 4;
      case "high":
        return 3;
      case "normal":
        return 2;
      case "low":
        return 1;
    }
  }
}

/**
 * Create a new Human Gateway instance
 */
export function createHumanGateway(events: EventStream): HumanGateway {
  return new HumanGatewayImpl(events);
}
