import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

function getAllSourceFiles(dir: string, fileList: string[] = []): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== 'dist' && entry.name !== '.git') {
        getAllSourceFiles(fullPath, fileList);
      }
    } else if (/\.(ts|tsx|js|jsx|css|html|json|md)$/.test(entry.name)) {
      fileList.push(fullPath);
    }
  }
  return fileList;
}

describe('Repository Hygiene & Build Integrity', () => {
  it('enforces valid UTF-8 encoding across all source files in src/', () => {
    const srcDir = path.resolve(__dirname, '../src');
    const sourceFiles = getAllSourceFiles(srcDir);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const invalidFiles: string[] = [];

    for (const file of sourceFiles) {
      const buffer = fs.readFileSync(file);
      try {
        decoder.decode(buffer);
      } catch {
        invalidFiles.push(path.relative(path.resolve(__dirname, '..'), file));
      }
    }

    expect(invalidFiles, `Files with invalid UTF-8: ${invalidFiles.join(', ')}`).toEqual([]);
  });

  it('verifies that no orphaned git submodules exist in git tree', () => {
    let output = '';
    try {
      output = execSync('git ls-files --stage', { encoding: 'utf8' });
    } catch {
      // If git is not installed or outside git repo, skip test
      return;
    }

    const submoduleLines = output
      .split('\n')
      .filter((line) => line.startsWith('160000'));

    if (submoduleLines.length === 0) {
      expect(submoduleLines.length).toBe(0);
      return;
    }

    // If submodules exist, .gitmodules must exist and declare URLs
    const gitmodulesPath = path.resolve(__dirname, '../.gitmodules');
    expect(fs.existsSync(gitmodulesPath), '.gitmodules must exist when submodules are present').toBe(true);

    const gitmodulesContent = fs.readFileSync(gitmodulesPath, 'utf8');
    for (const line of submoduleLines) {
      const parts = line.split('\t');
      const submodulePath = parts[1]?.trim();
      expect(gitmodulesContent.includes(submodulePath), `Submodule path ${submodulePath} must be defined in .gitmodules`).toBe(true);
    }
  });

  it('keeps MCP tool count in sync across tools.json, lib.rs, and modal UI', () => {
    const rootDir = path.resolve(__dirname, '..');
    const toolsJsonPath = path.join(rootDir, 'crates/mcp-wasm/tools.json');
    const libRsPath = path.join(rootDir, 'crates/mcp-wasm/src/lib.rs');
    const controllerPath = path.join(rootDir, 'src/features/mcp-bridge/McpModalController.ts');
    const modalHtmlPath = path.join(rootDir, 'src/features/mcp-bridge/mcp-modal.html');

    const tools = JSON.parse(fs.readFileSync(toolsJsonPath, 'utf8'));
    const expectedCount = Array.isArray(tools) ? tools.length : 0;
    expect(expectedCount).toBeGreaterThan(0);

    const libRs = fs.readFileSync(libRsPath, 'utf8');
    expect(libRs).toContain(`assert_eq!(tools.len(), ${expectedCount});`);

    const controller = fs.readFileSync(controllerPath, 'utf8');
    expect(controller).toContain(`typeof status?.toolCount === 'number' ? status.toolCount : ${expectedCount};`);

    const modalHtml = fs.readFileSync(modalHtmlPath, 'utf8');
    expect(modalHtml).toContain(`id="mcp-tool-count-badge">${expectedCount} Tools</span>`);
  });
});
