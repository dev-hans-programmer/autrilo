import type { Run } from "@flits/contracts";

export function StatusBadge({ status }: { status: Run["status"] | "draft" | "published" }) {
  return (
    <span className={`status-pill status-pill--${status}`}>
      <i />
      {status}
    </span>
  );
}
