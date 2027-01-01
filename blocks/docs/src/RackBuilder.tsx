import { useState } from "react";
import { Badge, Button, Input, Stack } from "@twodb/blocks/atoms";
import {
  createRackSpec,
  extractRackPartitions,
  formatRackId,
  RackBuilder,
  type RackBuilderResult,
  type RackSpec,
} from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

function createDemoRack(idPrefix: string): RackSpec {
  const base = createRackSpec({ idPrefix, width: 150, height: 190, depth: 40, columns: 3, rowsPerColumn: 4 });
  const c1 = base.columns[0]!;
  const c2 = base.columns[1]!;
  const c3 = base.columns[2]!;
  c1.rows[3] = {
    id: c1.rows[3]!.id,
    drawer: true,
    partitions: [{ id: formatRackId("D", idPrefix, 4), drawer: true }],
  };
  c2.rows[1] = {
    id: c2.rows[1]!.id,
    partitions: [
      { id: c2.rows[1]!.partitions[0]!.id },
      { id: formatRackId("D", idPrefix, 13), drawer: true },
      { id: formatRackId("P", idPrefix, 14) },
    ],
  };
  c2.rows[3] = {
    id: c2.rows[3]!.id,
    drawer: true,
    partitions: [{ id: formatRackId("D", idPrefix, 8), drawer: true }],
  };
  c3.rows[2] = {
    id: c3.rows[2]!.id,
    partitions: [
      { id: formatRackId("D", idPrefix, 11), drawer: true },
      { id: formatRackId("P", idPrefix, 15) },
    ],
  };
  base.nextId.partition = 16;
  return base;
}

export function RackBuilderExample() {
  const [prefix, setPrefix] = useState("LFRG");
  const [saved, setSaved] = useState<RackBuilderResult>(() => {
    const spec = createDemoRack("LFRG");
    return { spec, partitions: extractRackPartitions(spec) };
  });
  const [saveCount, setSaveCount] = useState(0);
  const [viewport, setViewport] = useState<"responsive" | "mobile">("responsive");

  const applyPrefix = (nextPrefix: string) => {
    setPrefix(nextPrefix);
    const spec = createDemoRack(nextPrefix);
    setSaved({ spec, partitions: extractRackPartitions(spec) });
    setSaveCount(0);
  };

  return (
    <AtomShowcase
      category="compound"
      title="Rack builder"
      description="Mobile-first, canvas-driven isometric hairline rack builder. Drag height, width, depth, and column sliders directly on the rack, drill into any column to slide shelf rows, drill into any row to slide partitions and toggle drawers, and export JSON with persistent prefixed IDs (<C|R|P|D><prefix><id>)."
    >
      <AtomSection
        id="rack-builder-interactive"
        title="Interactive builder"
        description="Switch to mobile width to preview thumb-first layout, or change the ID prefix to see generated C/R/P/D IDs."
      >
        <Stack direction="row" align="center" justify="between" gap="xs" wrap className="border-b border-outline px-4 py-3">
          <Stack direction="row" align="center" gap="xs" wrap>
            <Button size="sm" variant={viewport === "responsive" ? "selected" : "ghost"} onClick={() => setViewport("responsive")}>
              Responsive
            </Button>
            <Button size="sm" variant={viewport === "mobile" ? "selected" : "ghost"} onClick={() => setViewport("mobile")}>
              Mobile (390px)
            </Button>
            <div className="flex items-center gap-1.5 pl-1">
              <span className="typ-caption">Prefix</span>
              <Input
                size="sm"
                aria-label="Rack ID prefix"
                className="w-24"
                value={prefix}
                placeholder="LFRG"
                onChange={(event) => applyPrefix(event.target.value)}
              />
            </div>
          </Stack>
          <Stack direction="row" align="center" gap="xs">
            <Badge size="sm" tone="info">
              {saved.partitions.length} partitions
            </Badge>
            {saveCount > 0 ? (
              <Badge size="sm" tone="success">
                Saved ×{saveCount}
              </Badge>
            ) : null}
          </Stack>
        </Stack>

        <div className="bg-stone p-3 sm:p-5">
          <div className={viewport === "mobile" ? "mx-auto w-full max-w-[390px]" : "w-full"}>
            <RackBuilder
              key={prefix}
              title="Workshop rack"
              idPrefix={prefix}
              defaultValue={saved.spec}
              onSave={(result) => {
                setSaved(result);
                setSaveCount((n) => n + 1);
              }}
            />
          </div>
        </div>
      </AtomSection>

      <AtomUsage
        label="RackBuilder"
        code={`import { RackBuilder, type RackBuilderResult } from "@twodb/blocks/compound";

// Generates CLFRG01 (column), RLFRG01 (row), PLFRG01 (partition), DLFRG04 (drawer)
<RackBuilder
  title="Garage shelving"
  idPrefix="LFRG"
  defaultValue={savedRackSpec}
  onSave={({ spec, partitions }: RackBuilderResult) => {
    saveRack(spec, partitions);
  }}
/>`}
      />
    </AtomShowcase>
  );
}
