import { useState } from "react";
import { Alert, Button, CodeBlock, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@twodb/blocks";
import { Copy, KeyRound } from "lucide-react";

export function SecretDialog({ title, secret, detail, onClose }: { title: string; secret: string; detail: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="md" scroll="body">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              <KeyRound className="size-5" />
              {title}
            </span>
          </DialogTitle>
          <DialogDescription>{detail}</DialogDescription>
        </DialogHeader>
        <Alert tone="warning" title="Save this secret now">
          Hub stores only a keyed hash. This plaintext cannot be shown again.
        </Alert>
        <CodeBlock code={secret} filename="One-time secret" lang="shell" copyable />
        <DialogFooter>
          <Button
            variant="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(secret);
              setCopied(true);
            }}
          >
            <Copy />
            {copied ? "Copied" : "Copy secret"}
          </Button>
          <Button onClick={onClose}>I have saved it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
