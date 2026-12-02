/**
 * The operator's avatar and the menu behind it: Settings, Connected agents,
 * Sign out. Settings and Connect left the nav for this menu.
 *
 * Real menu semantics (React Aria `Menu` dressed in BoardUI's menu recipe,
 * `components/kit/menu.tsx`): arrow keys, typeahead, Escape returns focus to
 * the avatar. The two links are `href` items, so they are real links that
 * navigate through wouter via the `RouterProvider` in `app.tsx`.
 *
 * The trigger is 44px square on every width, because on a phone it is the
 * only way to Settings.
 */

import {
  RiLogoutBoxRLine,
  RiPlugLine,
  RiSettings3Line,
} from "@remixicon/react";
import { Button as AriaButton } from "react-aria-components";

import { Avatar } from "@/components/base/avatar/avatar";
import {
  Menu,
  MenuItem,
  MenuPopover,
  MenuSeparator,
  MenuTrigger,
} from "@/components/kit/menu";
import { useSession } from "@/lib/use-session";
import { routes } from "@/lib/routes";
import { useSignOut } from "@/lib/use-sign-out";
import { cx } from "@/utils/cx";

/** "Sam Rivera" to "SR"; "sam@..." to "S"; nothing to "". */
export function initialsFor(
  displayName: string | null | undefined,
  email: string | null | undefined,
): string {
  const words = (displayName ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length > 0) {
    const first = words[0]?.[0] ?? "";
    const last = words.length > 1 ? (words.at(-1)?.[0] ?? "") : "";
    return `${first}${last}`.toUpperCase();
  }
  return (email ?? "").trim().slice(0, 1).toUpperCase();
}

export function AvatarMenu({ className }: { className?: string }) {
  const session = useSession();
  const signOut = useSignOut();
  const initials = initialsFor(
    session.data?.displayName,
    session.data?.email,
  );

  return (
    <MenuTrigger>
      <AriaButton
        aria-label="Account menu"
        className={cx(
          "inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none",
          "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
          className,
        )}
      >
        <Avatar
          size="xl"
          color="tray"
          initials={initials}
          className="border border-hairline"
        />
      </AriaButton>
      <MenuPopover placement="bottom end" className="w-56">
        <Menu
          aria-label="Account"
          onAction={(key) => {
            if (key === "sign-out") signOut.mutate();
          }}
        >
          <MenuItem id="settings" href={routes.settings} icon={RiSettings3Line}>
            Settings
          </MenuItem>
          <MenuItem id="connect" href={routes.connect} icon={RiPlugLine}>
            Connected Agents
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            id="sign-out"
            icon={RiLogoutBoxRLine}
            isDisabled={signOut.isPending}
          >
            {signOut.isPending ? "Signing Out…" : "Sign Out"}
          </MenuItem>
        </Menu>
      </MenuPopover>
    </MenuTrigger>
  );
}
