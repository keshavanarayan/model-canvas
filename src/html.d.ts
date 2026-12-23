declare module '*.html?raw' {
  const content: string;
  export default content;
}

declare module 'pako' {
  export function deflate(data: Uint8Array | ArrayBuffer | string, options?: any): Uint8Array;
  export function inflate(data: Uint8Array | ArrayBuffer, options?: any): Uint8Array;
}

declare module 'n8ao' {
  export class N8AOPass {
    constructor(scene: any, camera: any, width: number, height: number);
    configuration: any;
    enabled: boolean;
    camera: any;
    setSize(width: number, height: number): void;
  }
}

