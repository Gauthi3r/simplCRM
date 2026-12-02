/**
 * The portal's one content width: 1120px of content, 16px gutters on a phone
 * and 24px from 768px up. The shell already wraps every screen in
 * it, so a screen only reaches for this to put something full-bleed back on
 * the grid.
 *
 *   <PageContainer as="section">…</PageContainer>
 */

import type { HTMLAttributes, ReactNode, Ref } from "react";

import { cx } from "@/utils/cx";

/** 1120px of content plus a 24px gutter either side. */
export const PAGE_CONTAINER_CLASS =
  "mx-auto w-full max-w-[calc(70rem+3rem)] px-4 md:px-6";

export function PageContainer({
  as: Element = "div",
  className,
  children,
  ref,
  ...props
}: HTMLAttributes<HTMLElement> & {
  as?: "div" | "header" | "main" | "section" | "footer";
  children?: ReactNode;
  ref?: Ref<HTMLElement>;
}) {
  return (
    <Element
      ref={ref as Ref<HTMLDivElement>}
      className={cx(PAGE_CONTAINER_CLASS, className)}
      {...props}
    >
      {children}
    </Element>
  );
}
