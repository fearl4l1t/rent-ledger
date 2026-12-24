import { useRef, type ReactNode } from "react";
import type { FindingState } from "./data";
import { Badge } from "./components/ui/badge";
import { Card } from "./components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "./components/ui/dialog";
import { cn } from "./lib/utils";

// Blocks repeat activations inside the same tick (double-clicks / repeated
// programmatic clicks) before React state has flushed and cleared the form.
export function useSubmitGuard() {
  const busy = useRef(false);
  return () => {
    if (busy.current) return false;
    busy.current = true;
    queueMicrotask(() => { busy.current = false; });
    return true;
  };
}

export function PageHead({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div className="page-h">
        <h1 className="text-3xl">{title}</h1>
        {sub && <p className="mt-1.5 max-w-3xl text-muted-foreground">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

const STATE_VARIANT: Record<string, "neutral" | "warn" | "ok" | "ember" | "part" | "default" | "destructive"> = {
  Detected: "neutral",
  "In review": "warn",
  Confirmed: "ok",
  Approved: "ember",
  Billed: "ember",
  "Partly received": "part",
  Received: "default",
  Rejected: "destructive",
  Disputed: "destructive",
  "Written off": "neutral",
};
export function StateBadge({ state }: { state: FindingState }) {
  return <Badge variant={STATE_VARIANT[state] ?? "neutral"}>{state}</Badge>;
}

export function Stat({ k, v, d, red }: { k: string; v: string; d?: string; red?: boolean }) {
  return (
    <Card className="p-4 px-5">
      <div className="text-xs text-muted-foreground">{k}</div>
      <div className={cn("mt-1 font-mono text-[28px] font-medium tabular-nums", red && "text-destructive")}>{v}</div>
      {d && <div className="text-xs text-muted-foreground">{d}</div>}
    </Card>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <Card className="p-10 px-6 text-center">
      <h3 className="mb-2 text-xl">{title}</h3>
      <div className="mx-auto max-w-xl text-muted-foreground">{children}</div>
      {action && <div className="mt-5">{action}</div>}
    </Card>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-[680px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function CalcBox({ lines }: { lines: { label: string; value: string }[] }) {
  return (
    <div className="rounded-xl border bg-raise px-4 py-3">
      {lines.map((l, i) => (
        <div
          key={i}
          className={cn(
            "flex justify-between gap-4 border-b border-dashed border-border px-0 py-2 text-sm last:border-b-0 last:font-semibold",
          )}
        >
          <span className="text-muted-foreground">{l.label}</span>
          <span className="text-right font-mono tabular-nums">{l.value}</span>
        </div>
      ))}
    </div>
  );
}

export function Progress({ value }: { value: number }) {
  return (
    <div className="h-2 overflow-hidden rounded-full bg-border">
      <div
        className="h-full w-full origin-left rounded-full bg-ember"
        style={{ transform: `scaleX(${Math.min(1, Math.max(0, value / 100))})`, transition: "transform 200ms cubic-bezier(0.22, 1, 0.36, 1)" }}
      />
    </div>
  );
}

export function initials(name: string) {
  return name.split(" ").filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}

export function ViewerBlock({ what, grantor }: { what: string; grantor: string; onSettings?: () => void }) {
  return (
    <Card className="p-10 px-6 text-center">
      <h3 className="mb-2 text-xl">No access to {what}</h3>
      <p className="mx-auto max-w-xl text-muted-foreground">
        Amounts and documents are hidden for your role.{" "}
        <strong>{grantor}</strong> can change your role in Settings → Team.
      </p>
    </Card>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="mb-3.5 block min-w-0">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      {children}
    </label>
  );
}
