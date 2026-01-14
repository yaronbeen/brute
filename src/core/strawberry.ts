/**
 * Strawberry Gate - Hallucination Detection Layer
 * Nothing enters memory unverified. Uses information-theoretic budget gap.
 *
 * Based on Pythea's strawberry: https://github.com/leochlon/pythea/tree/main/strawberry
 */

import type { Task } from "./blackboard.js";

export interface VerificationResult {
  verified: boolean;
  confidence: number; // 0-1, derived from budget gap
  budgetGap: number; // In bits — lower is better
  explanation: string;
  suggestions?: string[];
}

export interface Memory {
  type: string;
  content: string;
  evidence: string[];
  tags: string[];
  relatedTasks: string[];
}

export interface StrawberryGate {
  // Verify a claim against evidence
  verify(claim: string, evidence: string[]): Promise<VerificationResult>;

  // Batch verification
  verifyBatch(
    claims: Array<{ claim: string; evidence: string[] }>,
  ): Promise<VerificationResult[]>;

  // Specialized verifiers
  verifyTaskCompletion(task: Task): Promise<VerificationResult>;
  verifyMemory(memory: Memory): Promise<VerificationResult>;

  // Configuration
  setThreshold(threshold: number): void;
  getThreshold(): number;
}

/**
 * Default Strawberry Gate implementation
 * Uses heuristic analysis when no LLM is available
 */
export class StrawberryGateImpl implements StrawberryGate {
  private threshold: number;

  constructor(threshold: number = 2.0) {
    this.threshold = threshold;
  }

  /**
   * Verify a claim against provided evidence
   * Uses information-theoretic budget gap calculation
   */
  async verify(claim: string, evidence: string[]): Promise<VerificationResult> {
    // Calculate evidence support score
    const evidenceScore = this.calculateEvidenceSupport(claim, evidence);

    // Calculate claim specificity (more specific = harder to verify)
    const specificity = this.calculateSpecificity(claim);

    // Budget gap: high specificity claims need strong evidence
    const budgetGap = specificity - evidenceScore;

    // Determine verification status
    const verified = budgetGap <= this.threshold;
    const confidence = Math.max(
      0,
      Math.min(1, 1 - budgetGap / (this.threshold * 2)),
    );

    return {
      verified,
      confidence,
      budgetGap,
      explanation: this.generateExplanation(verified, budgetGap, evidence),
      ...(verified
        ? {}
        : { suggestions: this.generateSuggestions(claim, evidence) }),
    };
  }

  /**
   * Verify multiple claims in batch
   */
  async verifyBatch(
    claims: Array<{ claim: string; evidence: string[] }>,
  ): Promise<VerificationResult[]> {
    return Promise.all(claims.map((c) => this.verify(c.claim, c.evidence)));
  }

  /**
   * Verify task completion claim
   */
  async verifyTaskCompletion(task: Task): Promise<VerificationResult> {
    // Build evidence from task artifacts and notes
    const evidence: string[] = [];

    // Add artifact evidence
    for (const artifact of task.artifacts) {
      if (artifact.path) {
        evidence.push(`File artifact: ${artifact.path}`);
      }
      if (artifact.content) {
        evidence.push(`Content: ${artifact.content.slice(0, 200)}`);
      }
      if (artifact.sha) {
        evidence.push(`Commit: ${artifact.sha}`);
      }
    }

    // Add note evidence (from verified notes only)
    for (const note of task.notes) {
      if (note.verified && note.confidence > 0.7) {
        evidence.push(`Note: ${note.content}`);
      }
    }

    const claim = `Task "${task.title}" has been completed`;
    const result = await this.verify(claim, evidence);

    // Apply task-specific adjustments
    if (task.artifacts.length === 0) {
      result.confidence *= 0.5;
      result.explanation += " Warning: No artifacts produced.";
    }

    return result;
  }

  /**
   * Verify a memory before storage
   */
  async verifyMemory(memory: Memory): Promise<VerificationResult> {
    return this.verify(memory.content, memory.evidence);
  }

  /**
   * Set the budget gap threshold
   */
  setThreshold(threshold: number): void {
    this.threshold = threshold;
  }

  /**
   * Get the current threshold
   */
  getThreshold(): number {
    return this.threshold;
  }

  /**
   * Calculate how well evidence supports the claim
   * Returns a score from 0-10
   */
  private calculateEvidenceSupport(claim: string, evidence: string[]): number {
    if (evidence.length === 0) return 0;

    // Extract key terms from claim
    const claimTerms = this.extractKeyTerms(claim);

    // Count how many terms appear in evidence
    let matchCount = 0;
    const evidenceText = evidence.join(" ").toLowerCase();

    for (const term of claimTerms) {
      if (evidenceText.includes(term.toLowerCase())) {
        matchCount++;
      }
    }

    // Base score from term coverage
    const coverage = claimTerms.length > 0 ? matchCount / claimTerms.length : 0;

    // Bonus for evidence quantity (diminishing returns)
    const quantityBonus = Math.log2(evidence.length + 1);

    return coverage * 7 + quantityBonus;
  }

  /**
   * Calculate claim specificity
   * More specific claims require stronger evidence
   */
  private calculateSpecificity(claim: string): number {
    let specificity = 3; // Base level

    // Numbers and specific values increase specificity
    if (/\d+/.test(claim)) specificity += 1;

    // Technical terms increase specificity
    const technicalTerms = [
      "implemented",
      "fixed",
      "added",
      "created",
      "tested",
      "deployed",
      "migrated",
      "refactored",
    ];
    for (const term of technicalTerms) {
      if (claim.toLowerCase().includes(term)) {
        specificity += 0.5;
      }
    }

    // Length correlates with specificity
    specificity += Math.min(2, claim.length / 100);

    return specificity;
  }

  /**
   * Extract key terms from a claim
   */
  private extractKeyTerms(claim: string): string[] {
    const stopWords = new Set([
      "the",
      "a",
      "an",
      "is",
      "are",
      "was",
      "were",
      "been",
      "has",
      "have",
      "had",
      "do",
      "does",
      "did",
      "will",
      "would",
      "could",
      "should",
      "may",
      "might",
      "must",
      "shall",
      "can",
      "to",
      "of",
      "in",
      "for",
      "on",
      "with",
      "at",
      "by",
      "from",
      "as",
      "into",
      "through",
      "during",
      "before",
      "after",
      "above",
      "below",
      "between",
      "under",
      "again",
      "further",
      "then",
      "once",
      "and",
      "but",
      "or",
      "nor",
      "so",
      "yet",
      "both",
      "either",
      "neither",
      "not",
      "only",
      "same",
      "that",
      "this",
      "these",
      "those",
      "such",
      "no",
      "than",
      "too",
      "very",
      "just",
      "also",
    ]);

    return claim
      .split(/\s+/)
      .map((word) => word.replace(/[^a-zA-Z0-9]/g, "").toLowerCase())
      .filter((word) => word.length > 2 && !stopWords.has(word));
  }

  /**
   * Generate human-readable explanation
   */
  private generateExplanation(
    verified: boolean,
    budgetGap: number,
    evidence: string[],
  ): string {
    if (verified) {
      if (budgetGap < 0) {
        return "Strongly supported by evidence.";
      } else if (budgetGap < 1) {
        return "Well supported by evidence.";
      } else {
        return "Marginally supported by evidence.";
      }
    } else {
      if (evidence.length === 0) {
        return "No evidence provided.";
      } else if (budgetGap > this.threshold * 2) {
        return "Claim far exceeds available evidence.";
      } else {
        return "Evidence insufficient to support claim.";
      }
    }
  }

  /**
   * Generate suggestions for improving verification
   */
  private generateSuggestions(claim: string, evidence: string[]): string[] {
    const suggestions: string[] = [];

    if (evidence.length === 0) {
      suggestions.push("Provide at least one piece of supporting evidence");
    } else if (evidence.length < 3) {
      suggestions.push("Add more supporting evidence");
    }

    const keyTerms = this.extractKeyTerms(claim);
    const evidenceText = evidence.join(" ").toLowerCase();
    const missingTerms = keyTerms.filter(
      (term) => !evidenceText.includes(term.toLowerCase()),
    );

    if (missingTerms.length > 0) {
      suggestions.push(
        `Provide evidence for: ${missingTerms.slice(0, 3).join(", ")}`,
      );
    }

    suggestions.push(
      "Consider breaking down the claim into smaller verifiable parts",
    );

    return suggestions;
  }
}

/**
 * Create a new Strawberry Gate instance
 */
export function createStrawberryGate(threshold?: number): StrawberryGate {
  return new StrawberryGateImpl(threshold);
}
