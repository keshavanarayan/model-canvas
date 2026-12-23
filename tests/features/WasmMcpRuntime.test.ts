import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../src/packages/mcp-wasm/mcp_wasm', () => {
  return {
    default: vi.fn().mockResolvedValue(undefined),
    McpEngine: class MockMcpEngine {
      list_tools_json() {
        return JSON.stringify([
          {
            name: 'get_active_model',
            description: 'Inspect active model',
            inputSchema: { type: 'object', properties: {} },
          },
          {
            name: 'zoom_extents',
            description: 'Zoom extents',
            inputSchema: { type: 'object', properties: {} },
          },
        ]);
      }
      handle_json_rpc(raw: string) {
        const req = JSON.parse(raw);
        if (req.method === 'tools/call') {
          if (req.params?.name === 'unlink_model' && !req.params?.arguments?.modelId) {
            return JSON.stringify({
              jsonrpc: '2.0',
              id: req.id,
              result: {
                isError: true,
                content: [{ type: 'text', text: "Error: Missing required parameter 'modelId' for tool 'unlink_model'" }],
              },
            });
          }
          return JSON.stringify({
            dispatch: {
              id: req.id,
              tool: req.params?.name,
              args: req.params?.arguments || {},
            },
          });
        }
        return JSON.stringify({ jsonrpc: '2.0', id: req.id, result: {} });
      }
      free() {}
    },
  };
});

import { WasmMcpRuntime } from '../../src/features/mcp-bridge/WasmMcpRuntime';

describe('WasmMcpRuntime', () => {
  const registeredTools: any[] = [];
  const unregisteredNames: string[] = [];

  beforeEach(() => {
    registeredTools.length = 0;
    unregisteredNames.length = 0;
    Object.defineProperty(navigator, 'modelContext', {
      configurable: true,
      value: {
        registerTool: (tool: any) => registeredTools.push(tool),
        unregisterTool: (name: string) => unregisteredNames.push(name),
      },
    });
  });

  afterEach(() => {
    delete (navigator as any).modelContext;
    delete (document as any).modelContext;
  });

  it('initializes WASM engine and registers tools with navigator.modelContext', async () => {
    const executor = vi.fn().mockResolvedValue({ status: 'ok', meshCount: 42 });
    const runtime = new WasmMcpRuntime(executor);

    const ready = await runtime.init();
    expect(ready).toBe(true);
    expect(runtime.getStatus()).toEqual({
      wasmReady: true,
      webMcpSupported: true,
      webMcpRegistered: true,
      toolCount: 2,
    });
    expect(registeredTools.map((t) => t.name)).toEqual(['get_active_model', 'zoom_extents']);

    const webMcpResult = await registeredTools[0].execute({});
    expect(webMcpResult).toEqual({ status: 'ok', meshCount: 42 });
    expect(executor).toHaveBeenCalledWith('get_active_model', {});

    runtime.dispose();
    expect(unregisteredNames).toEqual(['get_active_model', 'zoom_extents']);
  });

  it('dispatches JSON-RPC tools/call through WASM engine and formats image payloads', async () => {
    const executor = vi.fn().mockResolvedValue({
      image: 'data:image/png;base64,iVBORw0KGgo=',
      width: 1280,
      height: 720,
    });
    const runtime = new WasmMcpRuntime(executor);

    const rawReply = await runtime.handleJsonRpc(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'capture_viewport', arguments: {} },
      })
    );

    const parsed = JSON.parse(rawReply!);
    expect(parsed.id).toBe(7);
    expect(parsed.result.content[0]).toEqual({
      type: 'image',
      data: 'iVBORw0KGgo=',
      mimeType: 'image/png',
    });
    expect(parsed.result.content[1]).toEqual({
      type: 'text',
      text: 'Captured 3D viewport snapshot (1280x720).',
    });

    runtime.dispose();
  });

  it('prefers document.modelContext over navigator.modelContext when both exist', async () => {
    const docRegistered: any[] = [];
    Object.defineProperty(document, 'modelContext', {
      configurable: true,
      value: {
        registerTool: (tool: any) => docRegistered.push(tool),
        unregisterTool: vi.fn(),
      },
    });

    const runtime = new WasmMcpRuntime(vi.fn());
    await runtime.init();

    expect(docRegistered.map((t) => t.name)).toEqual(['get_active_model', 'zoom_extents']);
    expect(registeredTools).toHaveLength(0);
    runtime.dispose();
  });

  it('validates arguments in executeValidatedTool before invoking executor', async () => {
    const executor = vi.fn().mockResolvedValue({ success: true });
    const runtime = new WasmMcpRuntime(executor);

    const invalid = await runtime.executeValidatedTool('unlink_model', {});
    expect(invalid).toEqual({
      isError: true,
      error: "Missing required parameter 'modelId' for tool 'unlink_model'",
    });
    expect(executor).not.toHaveBeenCalled();

    const valid = await runtime.executeValidatedTool('get_active_model', {});
    expect(valid).toEqual({ success: true });
    expect(executor).toHaveBeenCalledWith('get_active_model', {});
    runtime.dispose();
  });
});
