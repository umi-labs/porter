"use client";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

const ROLES = ["owner", "developer", "viewer", "client"];

/**
 * Every project with a tick and a role. Submits `project` (one per ticked slug) and `role:<slug>`.
 * `picked` maps ticked slugs to their role; the parent owns it so it can enable its submit button.
 */
export function ProjectPicker({
  projects,
  picked,
  onChange,
}: {
  projects: { slug: string; name: string }[];
  picked: Map<string, string>;
  onChange: (next: Map<string, string>) => void;
}) {
  const set = (slug: string, role: string | null) => {
    const n = new Map(picked);
    if (role) n.set(slug, role);
    else n.delete(slug);
    onChange(n);
  };
  return (
    <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
      <legend className="mb-1.5 text-sm font-medium">Projects</legend>
      {projects.length === 0 && <p className="m-0 text-muted-foreground">No projects yet.</p>}
      {projects.map((p) => {
        const role = picked.get(p.slug);
        return (
          <div key={p.slug} className="flex min-h-11 items-center gap-2.5 border-t py-1.5 first:border-t-0">
            <Checkbox
              id={`pick-${p.slug}`}
              name="project"
              value={p.slug}
              checked={!!role}
              onCheckedChange={(c) => set(p.slug, c ? (role ?? "client") : null)}
            />
            <Label htmlFor={`pick-${p.slug}`} className="min-w-0 flex-1 truncate font-normal">
              {p.name}
            </Label>
            <NativeSelect
              name={`role:${p.slug}`}
              value={role ?? "client"}
              onChange={(e) => set(p.slug, e.target.value)}
              disabled={!role}
              aria-label={`Role in ${p.name}`}
            >
              {ROLES.map((r) => (
                <NativeSelectOption key={r}>{r}</NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        );
      })}
    </fieldset>
  );
}
