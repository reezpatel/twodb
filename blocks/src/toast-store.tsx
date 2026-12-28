import * as React from "react";
import { ToastViewport, type ToastViewportProps } from "./toast-viewport";

export type ToastTone = "default" | "info" | "success" | "warning" | "error" | "loading";
export interface ToastAction { label: React.ReactNode; onClick?: () => void; /** Existing Blocks alias. */ run?: () => void }
export interface ToastOptions {
  id?: string | number;
  description?: React.ReactNode;
  /** Milliseconds before closing. Infinity keeps the toast. Loading defaults to Infinity. */
  duration?: number;
  action?: ToastAction;
  undo?: () => void;
  icon?: React.ReactNode;
  dismissible?: boolean;
  onDismiss?: (id: string | number) => void;
  onAutoClose?: (id: string | number) => void;
  /** Existing Blocks alias for the toast type. */
  tone?: ToastTone;
}
export interface ToastRecord extends ToastOptions {
  id: string | number;
  title: React.ReactNode;
  type: ToastTone;
  /** Existing Blocks alias for the title. */
  message?: React.ReactNode;
}
interface StoredToast extends ToastRecord { revision: number }

let sequence = 0;
let records: StoredToast[] = [];
const listeners = new Set<() => void>();
const snapshot = () => records;
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
function emit() { listeners.forEach((listener) => listener()); }

function put(type: ToastTone, title: React.ReactNode, options: ToastOptions = {}): string | number {
  const id = options.id ?? `toast-${++sequence}`;
  const known = records.some((toast) => toast.id === id);
  records = known
    ? records.map((record) => record.id === id ? { ...record, ...options, id, title, type, revision: record.revision + 1 } : record)
    : [{ ...options, id, title, type, revision: 0 }, ...records];
  emit();
  return id;
}
function dismissToast(id?: string | number) {
  const removed = id === undefined ? records : records.filter((toast) => toast.id === id);
  records = id === undefined ? [] : records.filter((toast) => toast.id !== id);
  emit();
  removed.forEach((toast) => toast.onDismiss?.(toast.id));
}

type PromiseResult = React.ReactNode | (ToastOptions & { title: React.ReactNode });
function resultObject(result: PromiseResult): result is ToastOptions & { title: React.ReactNode } {
  return typeof result === "object" && result !== null && !React.isValidElement(result) && !Array.isArray(result) && "title" in result;
}
export interface ToastPromiseMessages<T> extends ToastOptions {
  loading: React.ReactNode;
  success: PromiseResult | ((data: T) => PromiseResult);
  error: PromiseResult | ((error: unknown) => PromiseResult);
}
async function toastPromise<T>(input: Promise<T> | (() => Promise<T>), { loading, success, error, ...options }: ToastPromiseMessages<T>): Promise<T> {
  const id = put("loading", loading, { ...options, duration: Infinity });
  const work = typeof input === "function" ? input() : input;
  const settle = (tone: "success" | "error", result: PromiseResult) => {
    const resolved = resultObject(result) ? result : { title: result };
    const { title, ...rest } = resolved;
    put(tone, title, { description: undefined, action: undefined, undo: undefined, ...rest, id, duration: rest.duration ?? options.duration });
  };
  return work.then(
    (data) => { settle("success", typeof success === "function" ? success(data) : success); return data; },
    (cause: unknown) => { settle("error", typeof error === "function" ? error(cause) : error); throw cause; },
  );
}

/** Global toast API. It works before a provider mounts and from outside React. */
export const toast = Object.assign((title: React.ReactNode, options?: ToastOptions) => put(options?.tone ?? "default", title, options), {
  success: (title: React.ReactNode, options?: ToastOptions) => put("success", title, options),
  info: (title: React.ReactNode, options?: ToastOptions) => put("info", title, options),
  warning: (title: React.ReactNode, options?: ToastOptions) => put("warning", title, options),
  error: (title: React.ReactNode, options?: ToastOptions) => put("error", title, options),
  loading: (title: React.ReactNode, options?: ToastOptions) => put("loading", title, { duration: Infinity, ...options }),
  promise: toastPromise,
  dismiss: dismissToast,
});

export function useToast() { return toast; }

/** Renders the shared store. AppShell mounts one automatically. */
export function ToastProvider({ children, ...props }: ToastViewportProps & { children?: React.ReactNode }) {
  const store = React.useSyncExternalStore(subscribe, snapshot, () => []);
  return <>{children}<ToastViewport toasts={store} {...props} /></>;
}

/** Internal shared-store renderer; kept separate so shell.tsx has no circular import. */
