"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

interface UndoToastProps {
  /** Message to display in the toast */
  message: string;
  /** Label for the undo/action button (default: "Undo") */
  actionLabel?: string;
  /** Called when the action button is clicked */
  onAction: () => void;
  /** Called when the toast is dismissed or times out */
  onDismiss: () => void;
  /** Auto-dismiss timeout in ms (default: 5000) */
  timeout?: number;
}

/**
 * A temporary floating notification with an optional undo/action button.
 * Renders as a fixed overlay at the bottom-right of the viewport.
 * Auto-dismisses after `timeout` ms.
 */
export function UndoToast({
  message,
  actionLabel = "Undo",
  onAction,
  onDismiss,
  timeout = 5000,
}: UndoToastProps) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    timerRef.current = setTimeout(onDismiss, timeout);
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, [onDismiss, timeout]);

  const handleAction = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    onAction();
    onDismiss();
  };

  const handleDismiss = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    onDismiss();
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex items-center gap-3 rounded-lg border bg-popover px-4 py-3 text-sm shadow-lg"
    >
      <span className="text-foreground">{message}</span>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs font-medium hover:text-foreground"
          onClick={handleAction}
        >
          {actionLabel}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
          onClick={handleDismiss}
          aria-label="Dismiss"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}
