import { useState } from "react";
import { NO_FOLDER, canonicalFolder } from "@/lib/folders";
import { postJson } from "@/lib/net";
import { type Elevator } from "@/lib/data";
import { Button, Chips, Sheet, buzz } from "@/components/ui";

// Pick a folder: tap one that exists (or "No folder"), or type a new name.
// Used on the New elevator form and on the profile's "Move to folder" sheet.
export function FolderPicker({ value, folders, onChange }: { value: string; folders: string[]; onChange: (v: string) => void }) {
  const [typed, setTyped] = useState("");
  return (
    <>
      <Chips
        options={[NO_FOLDER, ...folders, ...(value && !folders.includes(value) ? [value] : [])]}
        value={value || NO_FOLDER}
        onChange={(v) => { setTyped(""); onChange(canonicalFolder(v, folders)); }}
      />
      <input
        className="input mt-3"
        placeholder="Or type a new folder name"
        maxLength={60}
        value={typed}
        onChange={(e) => { setTyped(e.target.value); onChange(canonicalFolder(e.target.value, folders)); }}
      />
    </>
  );
}

// The profile's "Move to folder" sheet: saves the folder right away.
export function FolderSheet({
  elevator: e,
  folders,
  onClose,
  onSaved,
}: {
  elevator: Elevator;
  folders: string[];
  onClose: () => void;
  onSaved: (e: Elevator) => void;
}) {
  const start = (e.folder ?? "").trim();
  const [folder, setFolder] = useState(start);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    if (folder === start) return onClose();
    if (e.row == null) return setErr("This elevator has no saved row yet.");
    setBusy(true);
    setErr("");
    try {
      await postJson("/api/elevators/update", { row: e.row, okla: e.okla, values: { folder } });
      buzz();
      onSaved({ ...e, folder });
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Couldn't save the folder");
      setBusy(false);
    }
  }

  return (
    <Sheet onClose={busy ? () => {} : onClose}>
      <h3 className="text-[21px] font-bold tracking-tight">Move to folder</h3>
      <p className="mb-4 mt-1 text-sm text-ink-3">{e.building}</p>
      <FolderPicker value={folder} folders={folders} onChange={setFolder} />
      {err && <p className="mt-3 text-sm font-semibold text-danger">{err}</p>}
      <div className="mt-6 flex flex-col gap-2.5">
        <Button full onClick={save} disabled={busy}>
          {busy ? "Saving…" : folder ? `Put in ${folder}` : "Take out of folder"}
        </Button>
        <Button variant="secondary" full onClick={onClose} disabled={busy}>
          Cancel
        </Button>
      </div>
    </Sheet>
  );
}
