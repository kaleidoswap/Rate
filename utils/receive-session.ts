export type ReceiveProtocol = 'RGB' | 'SPARK' | 'ARKADE' | 'BARK';
export type ReceiveMethodKind = 'address' | 'invoice';
export type ReceiveMonitorKind = 'balance' | 'invoice' | 'spark-claim' | 'rgb-transfer' | 'none';
export type ReceiveLayer = 'onchain' | 'lightning' | 'rgb' | 'spark' | 'arkade' | 'bark';

export interface ReceiveMethod {
  key: string;
  label: string;
  value: string;
  protocol: ReceiveProtocol;
  kind: ReceiveMethodKind;
  layer: ReceiveLayer;
  monitor: ReceiveMonitorKind;
  assetId?: string;
  /** Unix timestamp in milliseconds if the adapter returns the invoice deadline. */
  expiresAt?: number;
  /** An RGB invoice's recipient id: its transfer is watched ('rgb-transfer'). */
  recipientId?: string;
}

export class ReceiveOperationTimeoutError extends Error {
  constructor(
    public readonly operation: string,
    public readonly timeoutMs: number,
  ) {
    super(`${operation} timed out after ${timeoutMs}ms`);
    this.name = 'ReceiveOperationTimeoutError';
  }
}

export async function runReceiveOperation<T>(
  operation: string,
  task: (signal: AbortSignal) => Promise<T>,
  timeoutMs = 8_000,
  parentSignal?: AbortSignal,
): Promise<T> {
  const startedAt = globalThis.performance?.now?.() ?? Date.now();
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const abortFromParent = () => controller.abort(parentSignal?.reason);

  try {
    if (parentSignal?.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal?.addEventListener('abort', abortFromParent, { once: true });
    }
    if (controller.signal.aborted) {
      throw controller.signal.reason instanceof Error
        ? controller.signal.reason
        : new Error(`${operation} was cancelled`);
    }
    return await Promise.race([
      task(controller.signal),
      new Promise<T>((_, reject) => {
        timeoutId = setTimeout(() => {
          // Hermes can drop AbortSignal.reason, and the abort listener runs
          // before the timeout rejection. Remember the timeout so it is not
          // reported as a cancellation.
          timedOut = true;
          const error = new ReceiveOperationTimeoutError(operation, timeoutMs);
          controller.abort(error);
          reject(error);
        }, timeoutMs);
      }),
      new Promise<T>((_, reject) => {
        controller.signal.addEventListener('abort', () => {
          if (timedOut) {
            reject(new ReceiveOperationTimeoutError(operation, timeoutMs));
            return;
          }
          reject(
            controller.signal.reason instanceof Error
              ? controller.signal.reason
              : new Error(`${operation} was cancelled`),
          );
        }, { once: true });
      }),
    ]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    parentSignal?.removeEventListener('abort', abortFromParent);
    const durationMs = (globalThis.performance?.now?.() ?? Date.now()) - startedAt;
    if (__DEV__ && process.env.EXPO_PUBLIC_RECEIVE_DEBUG === '1' && durationMs >= 500) {
      console.warn(`[ReceivePerformance] ${operation} took ${Math.round(durationMs)}ms`);
    }
  }
}

export function upsertReceiveMethod(
  methods: ReceiveMethod[],
  method: ReceiveMethod,
): ReceiveMethod[] {
  const index = methods.findIndex((candidate) => candidate.key === method.key);
  if (index < 0) return [...methods, method];
  const next = [...methods];
  next[index] = method;
  return next;
}

export function receiveMethodsSignature(methods: ReceiveMethod[]): string {
  return methods
    .map((method) => [
      method.key,
      method.protocol,
      method.kind,
      method.monitor,
      method.assetId ?? '',
      method.value,
    ].join(':'))
    .sort()
    .join('|');
}

export function callAbortableAdapterMethod<T>(
  adapter: any,
  method: string,
  args: unknown[],
  signal: AbortSignal,
): Promise<T> {
  const abortable = adapter?.[`${method}WithSignal`];
  if (typeof abortable === 'function') {
    return abortable.apply(adapter, [...args, signal]) as Promise<T>;
  }
  const fallback = adapter?.[method];
  if (typeof fallback !== 'function') {
    return Promise.reject(new Error(`Adapter method '${method}' is unavailable`));
  }
  return fallback.apply(adapter, args) as Promise<T>;
}
