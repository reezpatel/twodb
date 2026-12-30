import { useState } from "react";
import { Pagination } from "@twodb/blocks/atoms";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

function Pages({ total, start = 1 }: { total: number; start?: number }) {
  const [page, setPage] = useState(start);
  return (
    <div className="p-4">
      <Pagination page={page} pageSize={10} total={total} onPageChange={setPage} label={`Pages of ${total} rows`} />
    </div>
  );
}

export function PaginationExample() {
  return (
    <AtomShowcase title="Pagination" description="Below a table or a list: what is shown, and the way to the other pages.">
      <AtomSection id="pagination-few" title="A few pages" description="Every page has its number.">
        <Pages total={34} />
      </AtomSection>
      <AtomSection id="pagination-many" title="Many pages" description="Pages far from the open one are left out.">
        <Pages total={240} start={12} />
      </AtomSection>
      <AtomSection id="pagination-one" title="One page" description="Only what is shown, without buttons. With nothing to show there is nothing at all.">
        <Pages total={6} />
      </AtomSection>
      <AtomUsage label="Pagination" code={`<Pagination page={page} pageSize={10} total={boards.length} onPageChange={setPage} />`} />
    </AtomShowcase>
  );
}
