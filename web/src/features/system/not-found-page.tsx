/**
 * Unknown route. Deliberately says nothing about what was requested or which
 * routes exist: an operator who mistyped needs a way back, not a route table.
 * Rendered inside the shell, so the nav is there too.
 */

import { RiArrowLeftLine } from "@remixicon/react";
import { Link } from "wouter";

import { ButtonLink } from "@/components/base/buttons/button";
import { PageHeadline } from "@/components/page";
import { routes } from "@/lib/routes";
import { usePageTitle } from "@/lib/use-page-title";

export function NotFoundPage() {
  usePageTitle("Page Not Found");
  return (
    <div className="flex flex-col items-start gap-6">
      <PageHeadline answer="Page not found." />
      <Link href={routes.home} asChild>
        <ButtonLink leadingIcon={RiArrowLeftLine} className="max-md:h-11">
          Go to Home
        </ButtonLink>
      </Link>
    </div>
  );
}
