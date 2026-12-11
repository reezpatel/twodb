import { useEffect, useState } from "react";
import { Link, useNavigate } from "../../lib/host-router";
import { Plus, Wallet } from "lucide-react";
import { Button, EmptyState, FincalLoading, FincalPageBody, FincalPageHeader, Input } from "@twodb/blocks";
import { useCreateSpace, useSpaces } from "../../lib/queries";
import { errMsg } from "../../lib/errMsg";

/** Each space is an isolated finance book (e.g. "Personal", "Family", "Business"). Spaces are shared by the whole organisation. */
export function SpacesPage() {
  const { data: spaces, isLoading } = useSpaces();
  const nav = useNavigate();
  const createSpace = useCreateSpace();
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!spaces?.length) return;
    const last = localStorage.getItem("fincal.space");
    const target = spaces.find((s) => s.id === last) ?? (spaces.length === 1 ? spaces[0] : null);
    if (target) nav(`/s/${target.id}/overview`);
  }, [spaces, nav]);

  /** Spaces are created through the console (it owns the registry); the hook refreshes the list. */
  async function create() {
    setError("");
    try {
      const space = await createSpace.mutateAsync(name.trim());
      setName("");
      localStorage.setItem("fincal.space", space.id);
      nav(`/s/${space.id}/overview`);
    } catch (e) {
      setError(errMsg(e));
    }
  }

  if (isLoading) return <FincalLoading />;
  return (
    <FincalPageBody>
      <FincalPageHeader
        title="Spaces"
        subtitle="Every space is its own isolated set of accounts, budgets, investments and goals. Everyone in the organisation can open every space."
      />
      <form
        className="mb-6 flex max-w-md gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void create();
        }}
      >
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={spaces?.length ? "New space, e.g. Family" : "Create your first space, e.g. Personal"}
        />
        <Button type="submit" disabled={!name.trim() || createSpace.isPending}>
          <Plus />
          Create
        </Button>
      </form>
      {error ? <p className="mb-4 text-sm text-destructive">{error}</p> : null}
      {!spaces?.length ? (
        <EmptyState title="No spaces yet" description="Create a space to start tracking accounts, expenses, budgets and investments." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {spaces.map((s) => (
            <Link
              key={s.id}
              to={`/s/${s.id}/overview`}
              onClick={() => localStorage.setItem("fincal.space", s.id)}
              className="flex items-center gap-3 rounded-md border border-outline bg-card p-4 transition-colors hover:border-ion-deep"
            >
              <Wallet className="size-5 text-ink-muted" />
              <span className="font-medium">{s.name}</span>
            </Link>
          ))}
        </div>
      )}
    </FincalPageBody>
  );
}
