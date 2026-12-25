import * as React from "react";
import { MentionArea, type MentionAreaProps } from "./mention-area";

export interface MessageInputProps extends Pick<MentionAreaProps, "label" | "placeholder" | "value" | "onChange" | "names" | "onBlur" | "autoFocus" | "disabled"> {
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  /** Enter, or the button. */
  onSend: () => void;
  /** Arrow up while it is empty. */
  onEditLast?: () => void;
  /** False if there was nothing to leave. */
  onEscape?: () => boolean;
  /** Files from the clipboard. */
  onFiles?: (files: File[]) => void;
  /** What is answered, changed or attached. */
  above?: React.ReactNode;
  /** Buttons before and after the text. */
  start?: React.ReactNode;
  end?: React.ReactNode;
  /** Below everything, such as "also send to the chat". */
  below?: React.ReactNode;
}

/** Enter begins a line on a phone, as there is no other key for it. */
const noKeyboard = () => typeof window !== "undefined" && window.matchMedia("(pointer: coarse) and (hover: none)").matches;

const Frame = ({ children }: { children: React.ReactNode }) => (
  <div data-slot="message-input" className="shrink-0 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] font-sans sm:px-4">
    <div className="rounded-[14px] border border-outline bg-elevation-4 focus-within:border-ion-deep">{children}</div>
  </div>
);

/** Where a message is written. It grows with its text, up to a third of the window. With `bare`, only the frame is there. */
export function MessageInput(props: MessageInputProps | { bare: React.ReactNode }) {
  return "bare" in props ? <Frame>{props.bare}</Frame> : <Written {...props} />;
}
function Written({ inputRef, onSend, onEditLast, onEscape, onFiles, above, start, end, below, value, ...area }: MessageInputProps) {
  return (
    <Frame>
      {above ? <div className="flex flex-col gap-2 border-b border-outline p-2">{above}</div> : null}
      <div className="flex items-end gap-1 p-1">
        {start ? <div className="flex shrink-0 items-center">{start}</div> : null}
        <div className="min-w-0 flex-1 self-center">
          <MentionArea
            {...area}
            inputRef={inputRef}
            side="top"
            value={value}
            rows={1}
            enterKeyHint={noKeyboard() ? "enter" : "send"}
            appearance="message"
            height="auto"
            resize="none"
            onPaste={(e) => {
              const files = [...e.clipboardData.files];
              if (!files.length || !onFiles) return;
              e.preventDefault();
              onFiles(files);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.altKey && !noKeyboard()) {
                e.preventDefault();
                onSend();
              } else if (e.key === "ArrowUp" && !value && onEditLast) {
                e.preventDefault();
                onEditLast();
              } else if (e.key === "Escape" && onEscape?.()) {
                e.preventDefault();
                e.stopPropagation();
              }
            }}
          />
        </div>
        {end ? <div className="flex shrink-0 items-center">{end}</div> : null}
      </div>
      {below ? <div className="border-t border-outline px-3 py-2">{below}</div> : null}
    </Frame>
  );
}
