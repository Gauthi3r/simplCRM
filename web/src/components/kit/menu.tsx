import type { ComponentProps, ComponentType, ReactNode } from "react";
import {
  Button as AriaButton,
  Menu as AriaMenu,
  MenuItem as AriaMenuItem,
  MenuSection as AriaMenuSection,
  MenuTrigger as AriaMenuTrigger,
  Popover as AriaPopover,
  Header as AriaHeader,
  Separator as AriaSeparator,
} from "react-aria-components";
import type {
  MenuItemProps as AriaMenuItemProps,
  MenuProps as AriaMenuProps,
  PopoverProps as AriaPopoverProps,
} from "react-aria-components";
import { RiCheckLine } from "@remixicon/react";
import {
  MENU_ITEM,
  MENU_ITEM_ACTIVE,
  MENU_ITEMS_CONTAINER,
  MENU_POPOVER_SURFACE,
  MENU_POPOVER_WIDTH,
} from "@/components/base/dropdown/menu-styles";
import { cx } from "@/utils/cx";

/**
 * An action menu with real menu semantics.
 *
 * BoardUI's free `Dropdown` is a popover *dialog* of free-form rows, which is
 * right for its "add to chat" panels and wrong for a row-actions menu or an
 * account menu: those need `role="menu"` with `menuitem` /
 * `menuitemradio` children, arrow-key movement and typeahead. React Aria's
 * `Menu` provides all of that, and this file dresses it in exactly the panel,
 * motion and row recipe BoardUI's Select and Dropdown share
 * (`components/base/dropdown/menu-styles.ts`), so the two are indistinguishable
 * on screen. No new visual language; only the ARIA pattern differs.
 *
 * Items given an `href` become links and navigate through wouter via the
 * `RouterProvider` in `src/app.tsx`.
 */

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

export const MenuTrigger = AriaMenuTrigger;

export interface MenuPopoverProps extends Omit<AriaPopoverProps, "className" | "children"> {
  className?: string;
  children: ReactNode;
}

export function MenuPopover({ className, offset = 4, children, ...props }: MenuPopoverProps) {
  return (
    <AriaPopover
      offset={offset}
      {...props}
      // z-50: the sidebar's footer and the page header sit in their own
      // stacking contexts; the portalled panel must paint above both.
      className={cx(MENU_POPOVER_WIDTH, MENU_POPOVER_SURFACE, "z-50 p-2", className)}
    >
      {children}
    </AriaPopover>
  );
}

export function Menu<T extends object>({ className, ...props }: AriaMenuProps<T>) {
  return (
    <AriaMenu
      {...props}
      className={cx(MENU_ITEMS_CONTAINER, "max-h-[320px] overflow-auto", className as string)}
    />
  );
}

export interface MenuItemProps extends Omit<AriaMenuItemProps, "className" | "children"> {
  icon?: IconComponent;
  /** Supporting line under the label. */
  description?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function MenuItem({ icon: Icon, description, className, children, ...props }: MenuItemProps) {
  return (
    <AriaMenuItem
      {...props}
      className={(state) =>
        cx(
          MENU_ITEM,
          "text-body-medium",
          (state.isFocused || state.isSelected) && MENU_ITEM_ACTIVE,
          state.isDisabled && "cursor-not-allowed text-text-disabled",
          className,
        )
      }
    >
      {({ selectionMode, isSelected }) => (
        <>
          {Icon ? <Icon className="size-5 shrink-0 text-foreground-icon-secondary" aria-hidden /> : null}
          <span className="flex min-w-0 flex-1 flex-col text-left">
            <span className="truncate">{children}</span>
            {description ? (
              <span className="truncate text-body-regular text-text-secondary">{description}</span>
            ) : null}
          </span>
          {selectionMode !== "none" ? (
            <RiCheckLine
              className={cx("size-4 shrink-0 text-foreground-icon-primary", !isSelected && "invisible")}
              aria-hidden
            />
          ) : null}
        </>
      )}
    </AriaMenuItem>
  );
}

export function MenuSection({
  title,
  children,
  id,
}: {
  title?: string;
  id?: string;
  children: ReactNode;
}) {
  return (
    <AriaMenuSection id={id} className="flex flex-col gap-1">
      {title ? (
        <AriaHeader className="px-2 pt-1 pb-0.5 text-body-medium text-text-secondary">{title}</AriaHeader>
      ) : null}
      {children}
    </AriaMenuSection>
  );
}

export function MenuSeparator() {
  return <AriaSeparator className="-mx-2 my-1.5 h-px bg-border-button-default" />;
}

/**
 * An icon-only menu trigger. `MenuTrigger` hands its press behaviour to a
 * React Aria `Button`, so BoardUI's plain `IconButton` cannot open a menu;
 * this is that button wearing IconButton's secondary recipe (36px / 32px
 * square, radius/2lg, border/button/default, shadow/xs) so the two look alike.
 */
export function MenuIconTrigger({
  icon: Icon,
  size = "medium",
  className,
  ...props
}: Omit<ComponentProps<typeof AriaButton>, "children" | "className"> & {
  icon: IconComponent;
  size?: "medium" | "small";
  "aria-label": string;
  className?: string;
}) {
  return (
    <AriaButton
      {...props}
      className={cx(
        "relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-2lg",
        "border border-border-button-default bg-background-primary-default text-foreground-icon-primary shadow-xs",
        "transition-[background-color,border-color,box-shadow,color] duration-150 ease",
        "outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-border-focus-ring",
        "hover:border-border-button-hover hover:bg-background-primary-hover",
        "active:border-border-button-active active:bg-background-primary-active",
        "disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none",
        size === "medium" ? "size-9" : "size-8",
        className,
      )}
    >
      <Icon className={size === "medium" ? "size-5 shrink-0" : "size-4 shrink-0"} aria-hidden />
    </AriaButton>
  );
}
