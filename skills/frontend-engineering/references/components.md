# Component Recipes

## Recipe 1: Building a Standard Dashboard Section with Header & Cards

File: `src/components/dashboard/OverviewSection.tsx`

```tsx
"use client";

import React from "react";
import { TrendingUp, Users, DollarSign, Activity } from "lucide-react";
import { formatCurrency, formatCompactNumber } from "@/lib/utils";

interface MetricCardProps {
  label: string;
  value: string;
  change: string;
  icon: React.ComponentType<{ className?: string }>;
}

function MetricCard({ label, value, change, icon: Icon }: MetricCardProps) {
  return (
    <div className="rounded-2xl border border-card-border bg-card p-5 shadow-xs transition-all duration-200 hover:border-border">
      <div className="flex items-center justify-between text-muted-foreground">
        <span className="text-xs font-medium">{label}</span>
        <Icon className="h-4 w-4 text-primary" />
      </div>
      <div className="mt-3 text-2xl font-bold font-mono text-foreground">{value}</div>
      <div className="mt-1 flex items-center gap-1 text-xs text-primary">
        <TrendingUp className="h-3 w-3" />
        <span>{change} vs last month</span>
      </div>
    </div>
  );
}

export function OverviewSection() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          System Overview
        </h1>
        <p className="text-xs text-muted-foreground sm:text-sm">
          Real-time metrics, operational performance, and resource throughput.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard label="Total Revenue" value={formatCurrency(24580.50)} change="+14.2%" icon={DollarSign} />
        <MetricCard label="Active Users" value={formatCompactNumber(12540)} change="+8.1%" icon={Users} />
        <MetricCard label="Throughput" value="99.98%" change="+0.02%" icon={Activity} />
      </div>
    </div>
  );
}
```

---

## Recipe 3: Accessible Modal Dialog Component (WCAG 2.2 AA)

File: `src/components/shared/AccessibleModal.tsx`

```tsx
"use client";

import React, { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";

interface AccessibleModalProps {
  isOpen: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
}

// showModal() provides the dialog role, aria-modal, focus containment, focus return, and an inert background
export function AccessibleModal({
  isOpen,
  title,
  description,
  onClose,
  children,
}: AccessibleModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [isOpen]);

  // Keep <dialog> mounted: the browser cannot return focus if the element is removed before close()
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className="m-auto w-full max-w-lg rounded-2xl border border-card-border bg-card p-0 shadow-2xl backdrop:bg-black/60"
      onCancel={(e) => {
        e.preventDefault(); // Escape: let the parent state close the dialog
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // Click on the backdrop
      }}
    >
      {isOpen && (
        <div className="p-6">
          <div className="flex items-center justify-between">
            <h2 id={titleId} className="text-base font-bold text-foreground">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-muted-foreground hover:bg-surface hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              aria-label="Close dialog"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {description && (
            <p id={descriptionId} className="mt-2 text-xs text-muted-foreground sm:text-sm">
              {description}
            </p>
          )}

          <div className="mt-4">{children}</div>
        </div>
      )}
    </dialog>
  );
}
```
