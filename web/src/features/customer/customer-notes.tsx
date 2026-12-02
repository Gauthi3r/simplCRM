/**
 * The note list. Newest first, and read-only.
 *
 * Notes are immutable by design: they are the operator's own record of what was
 * said, and an editable one is worth less than none because you can no longer
 * trust what you read. So there is no edit, no delete, and no reordering
 * control: only Add note, which lives in the header beside the account it is
 * about.
 */

import { EmptyState } from "@/components/page";
import { DetailSection, RecordItem, RecordList, RecordMeta } from "@/features/customer/parts";
import { formatDayAndTime } from "@/lib/format";
import { useTimeZone } from "@/lib/use-session";
import type { NoteView } from "@/lib/types";

export function CustomerNotes({ notes }: { notes: NoteView[] }) {
  const timeZone = useTimeZone();
  return (
    <DetailSection label="Notes" title="Notes" count={notes.length}>
      {notes.length === 0 ? (
        <EmptyState
          title="No notes yet"
        />
      ) : (
        <RecordList>
          {notes.map((note) => (
            <RecordItem key={note.noteId}>
              <RecordMeta>{formatDayAndTime(note.createdAt, timeZone)}</RecordMeta>
              <p className="text-body-regular whitespace-pre-line text-text-primary">
                {note.body}
              </p>
            </RecordItem>
          ))}
        </RecordList>
      )}
    </DetailSection>
  );
}
