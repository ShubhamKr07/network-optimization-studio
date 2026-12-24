// SCU-2.P1 (spec B2.2 "Paging") — Prev / "Page X of Y" / Next. Markup and
// classes are DistancesTab's `Pager` (DistancesTab.tsx:203-243) so a migrated
// table looks the same; testids are passed literally per table.

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { PAGE_SIZE } from "./usePagedRows";
import { formatQuantity } from "./formatCell";

export interface TablePagerTestIds {
  pager?: string;
  prev?: string;
  next?: string;
  indicator?: string;
}

export interface TablePagerProps {
  page: number;
  pageCount: number;
  /** Rows after filter/search; feeds the range line. */
  total: number;
  onPageChange: (page: number) => void;
  testIds?: TablePagerTestIds;
  className?: string;
}

export function TablePager({ page, pageCount, total, onPageChange, testIds = {}, className }: TablePagerProps) {
  return (
    <div className={cn("flex items-center justify-end gap-2 mt-1 text-xs", className)} data-testid={testIds.pager}>
      <span className="mr-auto text-xs text-muted-foreground">
        Showing {formatQuantity((page - 1) * PAGE_SIZE + 1)}–{formatQuantity(Math.min(total, page * PAGE_SIZE))} of {formatQuantity(total)}. Search to narrow it down.
      </span>
      <Button
        size="sm"
        variant="outline"
        className="h-6 px-2 text-xs"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
        data-testid={testIds.prev}
      >
        Previous
      </Button>
      <span className="font-mono text-[11px] text-muted-foreground" data-testid={testIds.indicator}>
        Page {page} of {pageCount}
      </span>
      <Button
        size="sm"
        variant="outline"
        className="h-6 px-2 text-xs"
        disabled={page >= pageCount}
        onClick={() => onPageChange(page + 1)}
        data-testid={testIds.next}
      >
        Next
      </Button>
    </div>
  );
}
