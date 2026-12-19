import type { Meta, StoryObj } from "@storybook/react-vite";
import { Plus } from "lucide-react";
import { StorySection } from "../design-elements/story-section";
import * as React from "react";
import { Button } from "../design-elements/atoms/button/button";
import { FileDropzone } from "../ui/file-dropzone/file-dropzone";
import { Sidebar as NavigationSidebar, SidebarRow } from "../compounds/sidebar";
import { TagInput } from "../ui/tag-input/tag-input";
import { BookmarkRow } from "./bookmark-row";
import { FolderTreePanel } from "./folder-tree";
import { PinGrid, type PinCardData } from "./pin-card";
import { LinkPreview, PinDetail } from "./pin-detail";
import { MediaCarousel, type MediaCarouselItem } from "../ui/media-carousel/media-carousel";

const meta = { title: "Blocks/Inkeep/Shared/Primitives", parameters: { layout: "padded" } } satisfies Meta;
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

const tree = [
  { id: "f1", name: "Reading", count: 4, children: [{ id: "f2", name: "Later", count: 2, children: [] }] },
  { id: "f3", name: "Work", count: 1, children: [] },
];
const files: MediaCarouselItem[] = [
  { id: "f1", kind: "file", src: "#", fileName: "Q4 report.pdf", size: 2483712 },
  { id: "f2", kind: "file", src: "#", fileName: "interview.mp3", size: 36700160 },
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

/** One shared-component gallery; generic controls remain in their atom stories. */
export const Primitives: Story = {
  render: function Render() {
    const [tags, setTags] = React.useState(["design", "tools"]);
    const [file, setFile] = React.useState<File | null>(null);
    return (
      <div className="grid gap-10">
        <StorySection title="Pins" code={false}>
          <div className="grid w-full gap-8">
            <PinGrid pins={pins} emptyTitle="Nothing pinned" onOpen={noop} onEdit={noop} onDelete={noop} onRefresh={noop} />
            <PinGrid
              pins={[]}
              emptyTitle="Nothing pinned yet"
              emptyAction={
                <Button size="sm">
                  <Plus /> Add a pin
                </Button>
              }
              onOpen={noop}
              onEdit={noop}
              onDelete={noop}
            />
          </div>
        </StorySection>
        <div className="grid gap-10 xl:grid-cols-2">
          <StorySection title="Bookmark" code={false}>
            <BookmarkRow bookmark={{ id: "b", title: "Example", url: "https://example.com", hostLabel: "example.com" }} onEdit={noop} onDelete={noop} />
          </StorySection>
          <StorySection title="Pin detail" code={false}>
            <PinDetail
              pin={{
                title: "A great article",
                description: "Summary text.",
                note: "remember",
                assets: slides,
                url: "https://example.com",
                site: "Example",
                status: "ready",
                tags: ["design", "tools"],
                addedAt: "Jan 1, 2025",
              }}
            />
          </StorySection>
          <StorySection title="Link preview" code={false}>
            <div className="grid w-full max-w-md gap-3">
              <LinkPreview status="loading" />
              <LinkPreview status="ok" title="Example domain" description="An illustrative page." siteName="example.com" />
              <LinkPreview status="error" error="timeout" />
            </div>
          </StorySection>
          <StorySection title="Tags and upload" code={false}>
            <div className="grid w-full max-w-md gap-4">
              <TagInput tags={tags} onChange={setTags} suggestions={["reading", "reference"]} />
              <FileDropzone file={file} onFile={setFile} accept="image/*" prompt="Click to choose an image" />
            </div>
          </StorySection>
        </div>
        <StorySection title="Folders and navigation" code={false}>
          <div className="flex h-96 w-full">
            <FolderTreePanel tree={tree} selection="f1" totalCount={5} onSelect={noop} onCreate={async () => {}} onRename={async () => {}} onDelete={noop} />
            <NavigationSidebar title="Boards" actions={[{ label: "New", icon: <Plus />, onClick: noop }]}>
              <SidebarRow label="Inspiration" badge={4} active onSelect={noop} />
              <SidebarRow label="Reading" badge={2} onSelect={noop} />
            </NavigationSidebar>
          </div>
        </StorySection>
        <StorySection title="Media and files" code={false}>
          <div className="flex w-full flex-wrap gap-6">
            <div className="w-64">
              <MediaCarousel items={slides} size="sm" aspect="portrait" label="Card carousel" />
            </div>
            <div className="w-full max-w-lg">
              <MediaCarousel items={[...files, ...slides]} size="lg" label="Detail carousel" />
            </div>
          </div>
        </StorySection>
      </div>
    );
  },
};
