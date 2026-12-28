import * as React from "react";
import { ToastViewport } from "./toast-viewport";
import type { ToastRecord as StoreToastRecord } from "./toast-store";

export type { ToastOptions, ToastAction, ToastPromiseMessages } from "./toast-store";
export { toast, useToast, ToastProvider } from "./toast-store";
export type { ToastPosition, ToastViewportProps } from "./toast-viewport";

export type ToastTone = "info" | "success" | "error";
export type ToastData = Omit<StoreToastRecord, "title" | "tone" | "type"> & {
  message: React.ReactNode;
  tone: ToastTone;
};
export interface ToasterProps {
  toasts: ToastData[];
  onDismiss: (id: ToastData["id"]) => void;
  duration?: number;
  position?: import("./toast-viewport").ToastPosition;
  closeButton?: boolean;
  label?: string;
  className?: string;
}

/** Existing controlled Toaster. For the global API, use `toast()` and AppShell or ToastProvider. */
function Toaster({ toasts, onDismiss, ...props }: ToasterProps) {
  return <ToastViewport toasts={toasts.map((item) => ({ ...item, title: item.message, type: item.tone }))} onDismiss={onDismiss} {...props} />;
}

export { Toaster };

