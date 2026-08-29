import type { z } from "zod";
import type { Megabrain } from "../context.ts";

export type Role = "user" | "model" | "system" | "tool";

export interface TextPart {
  text: string;
}

export interface FunctionCallPart {
  functionCall: {
    name: string;
    args: Record<string, any>;
  };
}

export interface FunctionResponsePart {
  functionResponse: {
    name: string;
    response: {
      output: any;
    };
  };
}

export type AdkPart = TextPart | FunctionCallPart | FunctionResponsePart;

export interface AdkMessage {
  role: Role;
  parts: AdkPart[];
}

export interface AdkToolContext {
  mb: Megabrain;
  sessionId: string;
  userId: string;
  actor: string;
}

export interface AdkTool<TParams = any, TResult = any> {
  name: string;
  description: string;
  parameters: z.ZodType<TParams>;
  execute: (args: TParams, ctx: AdkToolContext) => Promise<TResult>;
}

export interface AdkAgentConfig {
  name: string;
  description?: string;
  instruction: string;
  tools?: AdkTool[];
  subagents?: AdkAgentConfig[];
  maxSteps?: number;
}

export interface AdkSession {
  id: string;
  userId: string;
  history: AdkMessage[];
  state: Record<string, any>;
  createdAt: number;
  updatedAt: number;
}

export type AdkEvent =
  | { type: "user_input"; message: string }
  | { type: "agent_thought"; thought: string }
  | { type: "tool_call"; toolName: string; args: any }
  | { type: "tool_result"; toolName: string; result: any }
  | { type: "final_response"; text: string }
  | { type: "error"; error: string };
