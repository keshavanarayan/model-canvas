import type { ModelContext } from '../../types/webmcp';

export type McpToolExecutor = (toolName: string, args: Record<string, unknown>) => Promise<any>;

export interface McpToolSchema {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface WasmMcpStatus {
  wasmReady: boolean;
  webMcpSupported: boolean;
  webMcpRegistered: boolean;
  toolCount: number;
}

/**
 * WasmMcpRuntime
 * Runs the Rust-compiled MCP JSON-RPC 2.0 engine in the browser,
 * registers tools with WebMCP (navigator.modelContext) when available,
 * and handles same-origin BroadcastChannel JSON-RPC requests.
 */
export class WasmMcpRuntime {
  private engine: any = null;
  private tools: McpToolSchema[] = [];
  private registeredToolNames: string[] = [];
  private broadcastChannel: BroadcastChannel | null = null;
  private initPromise: Promise<boolean> | null = null;
  private readonly executeTool: McpToolExecutor;

  constructor(executeTool: McpToolExecutor) {
    this.executeTool = executeTool;
  }

  public async init(): Promise<boolean> {
    if (this.engine) return true;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const wasmModule = await import('../../packages/mcp-wasm/mcp_wasm');
        if (typeof wasmModule.default === 'function') {
          await wasmModule.default({ module_or_path: '/pkg/mcp/mcp_wasm_bg.wasm' });
        }
        this.engine = new wasmModule.McpEngine();
        const rawTools = this.engine.list_tools_json();
        this.tools = JSON.parse(rawTools) as McpToolSchema[];
        this.registerWebMcpTools();
        this.setupBroadcastChannel();
        return true;
      } catch (err) {
        console.warn('[WasmMcpRuntime] Failed to initialize mcp-wasm:', err);
        this.initPromise = null;
        return false;
      }
    })();

    return this.initPromise;
  }

  private getModelContext(): ModelContext | undefined {
    if (typeof document !== 'undefined' && document.modelContext) {
      return document.modelContext;
    }
    if (typeof navigator !== 'undefined' && navigator.modelContext) {
      return navigator.modelContext;
    }
    return undefined;
  }

  public getStatus(): WasmMcpStatus {
    const webMcpSupported = Boolean(this.getModelContext());
    return {
      wasmReady: Boolean(this.engine),
      webMcpSupported,
      webMcpRegistered: this.registeredToolNames.length > 0,
      toolCount: this.tools.length,
    };
  }

  /**
   * Validates tool arguments via the Rust WASM engine before executing the tool.
   */
  public async executeValidatedTool(toolName: string, args: Record<string, unknown> = {}): Promise<any> {
    await this.init();
    if (this.engine) {
      const rpc = JSON.stringify({
        jsonrpc: '2.0',
        id: 'validated_exec',
        method: 'tools/call',
        params: { name: toolName, arguments: args },
      });
      const rawResponse: string = this.engine.handle_json_rpc(rpc);
      let parsed: any;
      try {
        parsed = JSON.parse(rawResponse);
      } catch {
        return { isError: true, error: `Invalid JSON response from WASM engine for '${toolName}'` };
      }
      if (parsed?.result?.isError) {
        const errText = parsed.result.content?.[0]?.text || `Validation failed for '${toolName}'`;
        return { isError: true, error: errText.replace(/^Error:\s*/, '') };
      }
      if (parsed?.dispatch) {
        return this.executeTool(parsed.dispatch.tool, parsed.dispatch.args || {});
      }
    }
    return this.executeTool(toolName, args);
  }

  public getTools(): McpToolSchema[] {
    return this.tools;
  }

  public async handleJsonRpc(rawJson: string): Promise<string | null> {
    await this.init();
    if (!this.engine) {
      return JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: 'WASM MCP engine is not initialized' },
      });
    }

    const rawResponse: string = this.engine.handle_json_rpc(rawJson);
    if (rawResponse === 'null') return null;

    let parsed: any;
    try {
      parsed = JSON.parse(rawResponse);
    } catch {
      return JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: 'Invalid JSON response from WASM MCP engine' },
      });
    }
    if (!parsed?.dispatch) {
      return rawResponse;
    }

    const { id, tool, args } = parsed.dispatch;
    try {
      const res = await this.executeTool(tool, args || {});
      return JSON.stringify(this.formatToolResult(id, res));
    } catch (err: any) {
      return JSON.stringify({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `Error: ${err?.message || String(err)}` }],
        },
      });
    }
  }

  private formatToolResult(id: unknown, res: any): Record<string, unknown> {
    if (res?.isError) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `Error: ${res.error || 'Unknown tool error'}` }],
        },
      };
    }

    if (res?.image && typeof res.image === 'string') {
      const rawBase64 = res.image.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      const mimeType = res.image.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/png';
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            { type: 'image', data: rawBase64, mimeType },
            { type: 'text', text: res.text || `Captured 3D viewport snapshot (${res.width}x${res.height}).` },
          ],
        },
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: typeof res === 'string' ? res : JSON.stringify(res, null, 2) }],
      },
    };
  }

  private registerWebMcpTools(): void {
    const mc = this.getModelContext();
    if (!mc) return;

    this.unregisterWebMcpTools();

    for (const tool of this.tools) {
      try {
        mc.registerTool({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
          execute: async (args: Record<string, unknown>) => {
            const res = await this.executeValidatedTool(tool.name, args || {});
            if (res?.isError) {
              throw new Error(res.error || `Tool '${tool.name}' failed`);
            }
            return res;
          },
        });
        this.registeredToolNames.push(tool.name);
      } catch (err) {
        console.warn(`[WasmMcpRuntime] Could not register WebMCP tool '${tool.name}':`, err);
      }
    }
  }

  private unregisterWebMcpTools(): void {
    const mc = this.getModelContext();
    if (!mc) {
      this.registeredToolNames = [];
      return;
    }

    if (typeof mc.unregisterTool === 'function') {
      for (const name of this.registeredToolNames) {
        try {
          mc.unregisterTool(name);
        } catch {}
      }
    }
    this.registeredToolNames = [];
  }

  private setupBroadcastChannel(): void {
    if (typeof BroadcastChannel === 'undefined' || this.broadcastChannel) return;

    this.broadcastChannel = new BroadcastChannel('prevue-mcp');
    this.broadcastChannel.onmessage = async (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      const raw = typeof data.payload === 'string' ? data.payload : JSON.stringify(data.payload ?? data);
      const reply = await this.handleJsonRpc(raw);
      if (reply && this.broadcastChannel) {
        try {
          this.broadcastChannel.postMessage({
            replyTo: data.requestId ?? null,
            payload: JSON.parse(reply),
          });
        } catch (err) {
          console.warn('[WasmMcpRuntime] Failed to parse BroadcastChannel reply:', err);
        }
      }
    };
  }

  public dispose(): void {
    this.unregisterWebMcpTools();
    if (this.broadcastChannel) {
      this.broadcastChannel.close();
      this.broadcastChannel = null;
    }
    if (this.engine && typeof this.engine.free === 'function') {
      try {
        this.engine.free();
      } catch {}
    }
    this.engine = null;
    this.initPromise = null;
  }
}
