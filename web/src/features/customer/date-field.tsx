/**
 * A day picker in BoardUI's field shell: Input's TextField, Label and
 * InputBase around the browser's own date input.
 *
 * BoardUI Free installs no date picker here, and the native control is the
 * right one for this job: on a phone it opens the system wheel or calendar,
 * which is faster than any custom grid, and `max` is enforced by the browser.
 * The value is the input's own `YYYY-MM-DD`, which is what the sheets turn
 * into a day boundary in the CRM's time zone.
 */

import { InputBase, TextField } from "@/components/base/input/input";
import { Label } from "@/components/base/input/label";

export function DateField({
  label,
  value,
  max,
  onChange,
}: {
  label: string;
  value: string;
  max: string;
  onChange: (value: string) => void;
}) {
  return (
    <TextField type="date" value={value} onChange={onChange}>
      <Label>{label}</Label>
      <InputBase max={max} />
    </TextField>
  );
}
