/**
 * A short form or a short list of choices over the page: a bottom sheet on a
 * phone, a centred dialog from 640px up. The customer screen's two sheets
 * (note, follow-up) and the demo controls use it.
 *
 * BoardUI Free ships no generic dialog (its one modal is a finished settings
 * screen), so this is a shell built from that screen's source: React Aria's
 * ModalOverlay, Modal and Dialog own the focus trap, Escape, scroll lock and
 * handing focus back to the control that opened it; `data-entering` /
 * `data-exiting` drive the motion. On a phone it rises from the bottom edge,
 * full width, so the thumb reaches the actions; above that it condenses in
 * place.
 *
 *   <FormSheet
 *     isOpen={open}
 *     onOpenChange={setOpen}
 *     title="Add a note"
 *     description="Notes are permanent."
 *     busy={save.isPending}
 *     footer={<><Button variant="secondary">Cancel</Button><Button>Save</Button></>}
 *   >
 *     <Textarea label="Note" … />
 *   </FormSheet>
 *
 * Only a tap on the backdrop dismisses it, never a tap inside something the
 * sheet opened (a select's list lives outside the sheet in the page).
 *
 * The content mounts only while open; keep form state in the component that
 * renders the sheet, so a failed save keeps what was typed.
 */

import { useId, useRef, type ReactNode } from "react";
import {
  Dialog as AriaDialog,
  Heading as AriaHeading,
  Modal as AriaModal,
  ModalOverlay as AriaModalOverlay,
} from "react-aria-components";

import { CloseButton } from "@/components/base/buttons/close-button";
import { cx } from "@/utils/cx";

export function FormSheet({
  isOpen,
  onOpenChange,
  title,
  description,
  children,
  footer,
  busy = false,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  /** The action row. Primary action last, so it sits at the right (and on top on a phone). */
  footer?: ReactNode;
  /** A request is running: the sheet cannot be dismissed until it settles. */
  busy?: boolean;
}) {
  const descriptionId = useId();
  const overlayRef = useRef<HTMLDivElement>(null);

  return (
    <AriaModalOverlay
      ref={overlayRef}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable={!busy}
      // Only a tap on the dimmed backdrop closes the sheet. A select's list is
      // drawn outside the sheet, so picking an option counted as a tap
      // outside and closed the form (with whatever was typed in it).
      shouldCloseOnInteractOutside={(element) => element === overlayRef.current}
      isKeyboardDismissDisabled={busy}
      className={cx(
        "fixed inset-0 z-100 flex items-end justify-center bg-black/50 sm:items-center sm:p-4",
        "transition-opacity duration-300 ease-out",
        "data-[entering]:opacity-0 data-[exiting]:opacity-0",
      )}
    >
      <AriaModal
        data-slot="form-sheet"
        className={cx(
          "w-full bg-background-primary-default shadow-xs outline-none",
          "rounded-t-3xl sm:max-w-md sm:rounded-3xl",
          "transform-gpu transition-[opacity,transform,filter] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]",
          "max-sm:data-[entering]:translate-y-full max-sm:data-[exiting]:translate-y-full",
          "sm:data-[entering]:scale-[0.85] sm:data-[entering]:opacity-0 sm:data-[entering]:blur-[4px]",
          "sm:data-[exiting]:scale-[0.85] sm:data-[exiting]:opacity-0 sm:data-[exiting]:blur-[4px]",
        )}
      >
        <AriaDialog
          aria-describedby={description ? descriptionId : undefined}
          aria-busy={busy || undefined}
          className={cx(
            "flex max-h-[calc(100svh-2rem)] flex-col gap-5 overflow-y-auto p-5 outline-none sm:p-6",
            // Clear the home indicator on a phone.
            "pb-[calc(env(safe-area-inset-bottom)+1.25rem)] sm:pb-6",
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <AriaHeading slot="title" className="text-crm-section text-text-primary">
                {title}
              </AriaHeading>
              {description ? (
                <p id={descriptionId} className="text-body-regular text-text-secondary">
                  {description}
                </p>
              ) : null}
            </div>
            <CloseButton
              size="md"
              aria-label="Close"
              onClick={() => onOpenChange(false)}
              disabled={busy}
              className="shrink-0"
            />
          </div>

          {children ? <div className="flex flex-col gap-4">{children}</div> : null}

          {footer ? (
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end [&>*]:max-sm:h-11">
              {footer}
            </div>
          ) : null}
        </AriaDialog>
      </AriaModal>
    </AriaModalOverlay>
  );
}
