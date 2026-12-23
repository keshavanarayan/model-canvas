export interface WebMcpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (args: Record<string, unknown>, client?: unknown) => Promise<unknown> | unknown;
}

export interface ModelContext {
  registerTool: (tool: WebMcpToolDefinition) => void;
  unregisterTool?: (name: string) => void;
  provideContext?: (context: { tools: WebMcpToolDefinition[] }) => void;
  clearContext?: () => void;
}

declare global {
  interface Navigator {
    readonly modelContext?: ModelContext;
  }
  interface Document {
    readonly modelContext?: ModelContext;
  }
}
