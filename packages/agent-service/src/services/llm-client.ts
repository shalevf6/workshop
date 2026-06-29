import Anthropic from "@anthropic-ai/sdk";
import type { AgentConfig } from "../types.js";
import { MockAnthropic } from "./mock-anthropic.js";

/**
 * Returns the LLM client used for all model calls.
 *
 * On this `develop-mock` branch the runtime client is always {@link MockAnthropic}
 * (no model credential required). Under Vitest we return the real `Anthropic`
 * constructor instead, so the existing test suites — which `vi.mock("@anthropic-ai/sdk")`
 * and control `messages.create`/`messages.stream` themselves — keep working unchanged.
 *
 * `opts.agents` is only consumed by the mock's Auto-mode router targeting.
 */
export function createLLMClient(opts?: { agents?: Map<string, AgentConfig> }): Anthropic {
  if (process.env.VITEST) {
    return new Anthropic();
  }
  return new MockAnthropic(opts) as unknown as Anthropic;
}
