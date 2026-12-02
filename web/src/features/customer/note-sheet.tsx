/**
 * Add a note. Trimmed before submit, kept on failure, and the sheet stays open
 * with focus moved to the error so nothing typed is silently lost.
 */

import { useRef, useState } from "react";

import { Button } from "@/components/base/buttons/button";
import { Textarea } from "@/components/base/textarea/textarea";
import { FormSheet } from "@/components/kit/form-sheet";
import { FormError } from "@/features/customer/parts";
import { useCreateNote } from "@/features/customer/use-customer";
import { codePointLength } from "@/lib/format";

/** The server's limit, to the character. */
const NOTE_MAX = 4000;

export function NoteSheet({
  accountId,
  open,
  onOpenChange,
}: {
  accountId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const createNote = useCreateNote(accountId);

  function fail(message: string) {
    setError(message);
    requestAnimationFrame(() => errorRef.current?.focus());
  }

  function submit() {
    const trimmed = body.trim();

    if (trimmed.length === 0) {
      fail("The note cannot be empty.");
      return;
    }

    if (codePointLength(trimmed) > NOTE_MAX) {
      fail(`The note must be ${NOTE_MAX.toLocaleString("en-GB")} characters or fewer.`);
      return;
    }

    setError(null);
    createNote.mutate(
      { accountId, body: trimmed },
      {
        onSuccess: () => {
          setBody("");
          onOpenChange(false);
        },
        onError: (mutationError) => {
          fail(
            mutationError instanceof Error ? mutationError.message : "The note could not be saved.",
          );
        },
      },
    );
  }

  return (
    <FormSheet
      isOpen={open}
      onOpenChange={onOpenChange}
      title="Add a Note"
      description="Notes are permanent. They cannot be edited or removed afterwards."
      busy={createNote.isPending}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => onOpenChange(false)}
            disabled={createNote.isPending}
          >
            Cancel
          </Button>
          <Button onClick={submit} disabled={createNote.isPending}>
            {createNote.isPending ? "Saving…" : "Save note"}
          </Button>
        </>
      }
    >
      <Textarea
        label="Note"
        rows={5}
        value={body}
        onChange={setBody}
        isInvalid={error !== null}
      />
      {error ? <FormError ref={errorRef}>{error}</FormError> : null}
    </FormSheet>
  );
}
