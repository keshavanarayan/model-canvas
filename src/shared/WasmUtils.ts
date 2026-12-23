/**
 * Recursively converts Map instances returned by serde_wasm_bindgen into plain JS objects.
 */
export function normalizeWasmValue<T>(value: T): T {
    if (value instanceof Map) {
        const out: Record<string, any> = {};
        value.forEach((v, k) => {
            out[String(k)] = normalizeWasmValue(v);
        });
        return out as T;
    }
    if (Array.isArray(value)) {
        return value.map((item) => normalizeWasmValue(item)) as T;
    }
    if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
        const out: Record<string, any> = {};
        for (const [k, v] of Object.entries(value)) {
            out[k] = normalizeWasmValue(v);
        }
        return out as T;
    }
    return value;
}
