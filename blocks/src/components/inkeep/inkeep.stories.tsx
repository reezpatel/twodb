import type { Meta, StoryObj } from "@storybook/react-vite";
import { Plus } from "lucide-react";
import * as React from "react";
import { Button } from "../design-elements/atoms/button/button";
import { DescriptionList } from "../ui/description-list/description-list";
import { FileDropzone } from "../ui/file-dropzone/file-dropzone";
import { FilterChipBar } from "../ui/filter-chips/filter-chips";
import { PageToolbar } from "../ui/page-toolbar/page-toolbar";
import { Sidebar as NavigationSidebar, SidebarRow } from "../compounds/sidebar";
import { TagInput } from "../ui/tag-input/tag-input";
import { BookmarkRow } from "./bookmark-row";
import { FolderTreePanel, type FolderTreeNode } from "./folder-tree";
import { PinGrid, type PinCardData } from "./pin-card";
import { LinkPreview, PinDetail } from "./pin-detail";
import { MediaCarousel, type MediaCarouselItem } from "../ui/media-carousel/media-carousel";
import { FileTile } from "../ui/file-tile/file-tile";

const meta = { title: "Blocks/Business/Inkeep", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const noop = () => {};
const svg = (color: string, label: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="100%" height="100%" fill="${color}"/><text x="50%" y="50%" fill="white" font-family="sans-serif" font-size="48" text-anchor="middle" dominant-baseline="middle">${label}</text></svg>`)}`;
const slides: MediaCarouselItem[] = [
  { id: "s1", kind: "image", src: svg("#4f46e5", "One"), alt: "Slide one" },
  { id: "s2", kind: "video", src: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4", alt: "A flower" },
  { id: "s3", kind: "image", src: svg("#0891b2", "Three"), alt: "Slide three" },
];

const pins: PinCardData[] = [
  {
    id: "1",
    title: "A great article",
    description: "Long-form piece about building tools.",
    tags: ["design", "tools"],
    assets: [],
    href: "https://example.com",
    hostLabel: "example.com",
  },
  {
    id: "2",
    title: "Burst of screenshots",
    tags: ["capture"],
    assets: slides.slice(0, 3),
    hostLabel: "example.com",
    note: "Three shots from one session",
  },
  {
    id: "4",
    title: "Demo reel",
    tags: [],
    assets: [slides[1]!],
    hostLabel: "video.example",
    note: "Watch later",
  },
  { id: "3", title: "Broken link", tags: [], assets: [], hostLabel: "gone.example", failed: true, failedReason: "404" },
];


export const Pins: Story = { render: () => <PinGrid pins={pins} emptyTitle="Nothing pinned" onOpen={noop} onEdit={noop} onDelete={noop} onRefresh={noop} /> };
export const PinsEmpty: Story = {
  render: () => (
    <PinGrid
      pins={[]}
      emptyTitle="Nothing pinned here yet."
      emptyAction={<Button size="sm">Pin your first link</Button>}
      onOpen={noop}
      onEdit={noop}
      onDelete={noop}
    />
  ),
};

export const Bookmark: Story = {
  render: () => (
    <div className="max-w-xl">
      <BookmarkRow bookmark={{ id: "b", title: "Example", url: "https://example.com", hostLabel: "example.com" }} onEdit={noop} onDelete={noop} />
    </div>
  ),
};

export const Detail: Story = {
  render: () => (
    <div className="max-w-lg">
      <PinDetail
        pin={{
          title: "A great article",
          description: "Summary text.",
          note: "remember",
          assets: slides,
          url: "https://example.com",
          site: "Example",
          status: "ready",
          tags: ["a", "b"],
          addedAt: "Jan 1, 2025",
        }}
      />
    </div>
  ),
};

export const Preview: Story = {
  render: () => (
    <div className="grid max-w-md gap-3">
      <LinkPreview status="loading" />
      <LinkPreview status="ok" title="Example domain" description="An illustrative page." siteName="example.com" />
      <LinkPreview status="error" error="timeout" />
    </div>
  ),
};

export const Tags: Story = {
  render: function Render() {
    const [tags, setTags] = React.useState(["one"]);
    const [f, setF] = React.useState<string | undefined>();
    return (
      <div className="grid max-w-md gap-4">
        <TagInput tags={tags} onChange={setTags} suggestions={["two", "three"]} />
        <FilterChipBar
          options={[
            { value: "a", label: "#a", count: 3 },
            { value: "b", label: "#b", count: 1 },
          ]}
          value={f}
          onChange={setF}
        />
      </div>
    );
  },
};

export const Dropzone: Story = {
  render: function Render() {
    const [file, setFile] = React.useState<File | null>(null);
    return (
      <div className="max-w-sm">
        <FileDropzone file={file} onFile={setFile} accept="image/*" prompt="Click to choose an image" />
      </div>
    );
  },
};

export const Description: Story = {
  render: () => (
    <div className="max-w-sm">
      <DescriptionList
        items={[
          { label: "Site", value: "example.com" },
          { label: "Status", value: "ready" },
        ]}
      />
    </div>
  ),
};

export const Toolbar: Story = {
  render: () => (
    <PageToolbar
      sticky={false}
      title="All pins"
      subtitle="12 pins"
      actions={
        <Button size="sm">
          <Plus /> Add pin
        </Button>
      }
    />
  ),
};

const tree: FolderTreeNode[] = [
  { id: "f1", name: "Reading", count: 4, children: [{ id: "f2", name: "Later", count: 2, children: [] }] },
  { id: "f3", name: "Work", count: 1, children: [] },
];
export const Folders: Story = {
  render: () => (
    <div className="flex h-96">
      <FolderTreePanel tree={tree} selection="f1" totalCount={5} onSelect={noop} onCreate={async () => {}} onRename={async () => {}} onDelete={noop} />
    </div>
  ),
};

export const Sidebar: Story = {
  render: () => (
    <div className="flex h-64">
      <NavigationSidebar title="Boards" actions={[{ label: "New", icon: <Plus />, onClick: () => {} }]}>
        <SidebarRow label="Inspiration" badge={4} active onSelect={() => {}} />
        <SidebarRow label="Reading" badge={2} onSelect={() => {}} />
      </NavigationSidebar>
    </div>
  ),
};

export const CarouselSingle: Story = { render: () => <div className="w-64"><MediaCarousel items={slides.slice(0, 1)} size="sm" aspect="portrait" label="One image" /></div> };
export const CarouselCard: Story = { render: () => <div className="w-64"><MediaCarousel items={slides} size="sm" aspect="portrait" label="Card carousel" /></div> };
export const CarouselDetail: Story = { render: () => <div className="w-full max-w-lg"><MediaCarousel items={slides} size="lg" label="Detail carousel" /></div> };

// Any file can be attached: images and video inline, everything else as a file tile.
const files: MediaCarouselItem[] = [
  { id: "f1", kind: "file", src: "/demo.pdf", fileName: "Q4 report — final.pdf", size: 2_483_712, alt: "Q4 report — final.pdf" },
  { id: "f2", kind: "file", src: "/demo.zip", fileName: "photos-archive.zip", size: 483_712_000, alt: "photos-archive.zip" },
  { id: "f3", kind: "file", src: "/demo.mp3", fileName: "interview-recording.mp3", size: 36_700_160, alt: "interview-recording.mp3" },
  { id: "f4", kind: "file", src: "/demo.rs", fileName: "main.rs", size: 4_096, alt: "main.rs" },
];
export const CarouselFilesCard: Story = { render: () => <div className="w-64"><MediaCarousel items={files} size="sm" aspect="portrait" label="Files on a card" /></div> };
export const CarouselFilesDetail: Story = { render: () => <div className="w-full max-w-lg"><MediaCarousel items={[...files, ...slides]} size="lg" label="Files and media in the detail view" /></div> };
export const FileTileStandalone: Story = { render: () => <div className="flex gap-4"><div className="h-48 w-48"><FileTile size="sm" file={{ ext: "pdf", name: "invoice-2026-11.pdf", size: 120_000 }} /></div><div className="w-72"><FileTile size="lg" file={{ ext: "xlsx", name: "budget-2027.xlsx", size: 8_300_000, src: "/demo.xlsx" }} /></div></div> };
