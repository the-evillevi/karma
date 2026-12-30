import * as React from "react";
import { cva } from "class-variance-authority";
import { CircleAlert, CircleCheck, XIcon } from "lucide-react";
import { Toast as ToastPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";

export type ToastVariant = "success" | "error";

const ToastProvider = ToastPrimitive.Provider;

function ToastViewport({
  className,
  ...props
}: React.ComponentProps<typeof ToastPrimitive.Viewport>) {
  return (
    <ToastPrimitive.Viewport
      data-slot="toast-viewport"
      className={cn(
        "pointer-events-none fixed inset-x-0 top-[calc(var(--preview-notice-offset,0px)+var(--app-header-height)+var(--charge-notices-offset,0px)+var(--account-bar-offset,0px)+0.5rem)] z-[60] mx-auto my-0 flex w-full max-w-[30rem] list-none flex-col items-center gap-2 px-4 outline-none lg:top-auto lg:bottom-6",
        className,
      )}
      {...props}
    />
  );
}

const toastVariants = cva(
  "pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-[var(--radius-card)] py-1 pr-1 pl-4 text-sm font-medium shadow-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[swipe=cancel]:translate-x-0 data-[swipe=end]:translate-x-[var(--radix-toast-swipe-end-x)] data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)] [&>svg]:size-5 [&>svg]:shrink-0",
  {
    variants: {
      variant: {
        success: "bg-success text-success-foreground",
        error: "order-first bg-danger text-danger-foreground",
      },
    },
  },
);

const ICONS = { success: CircleCheck, error: CircleAlert } as const;

function Toast({
  className,
  variant,
  children,
  ...props
}: React.ComponentProps<typeof ToastPrimitive.Root> & {
  variant: ToastVariant;
}) {
  const Icon = ICONS[variant];
  return (
    <ToastPrimitive.Root
      data-slot="toast"
      data-variant={variant}
      type={variant === "error" ? "foreground" : "background"}
      role={variant === "error" ? "alert" : "status"}
      className={cn(toastVariants({ variant }), className)}
      {...props}
    >
      <Icon aria-hidden="true" />
      {children}
    </ToastPrimitive.Root>
  );
}

function ToastDescription({
  className,
  ...props
}: React.ComponentProps<typeof ToastPrimitive.Description>) {
  return (
    <ToastPrimitive.Description
      data-slot="toast-description"
      className={cn("min-w-0 flex-1 py-2", className)}
      {...props}
    />
  );
}

function ToastClose({
  className,
  ...props
}: React.ComponentProps<typeof ToastPrimitive.Close>) {
  return (
    <ToastPrimitive.Close
      data-slot="toast-close"
      className={cn(
        "inline-flex size-11 shrink-0 items-center justify-center rounded-[var(--radius-button)] outline-none hover:bg-background/15 focus-visible:ring-2 focus-visible:ring-current [&>svg]:size-5",
        className,
      )}
      {...props}
    >
      <XIcon aria-hidden="true" />
    </ToastPrimitive.Close>
  );
}

export { Toast, ToastClose, ToastDescription, ToastProvider, ToastViewport };
