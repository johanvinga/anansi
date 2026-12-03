import type { ReactNode } from "react";
import { PageBreadcrumbs, type PageBreadcrumbItem } from "./page-breadcrumbs";

interface PageHeaderProps {
  title: string;
  breadcrumbs: PageBreadcrumbItem[];
  actions?: ReactNode;
}

/** Title bar shown at the top of detail and utility pages, with breadcrumbs and optional actions. */
export function PageHeader({ title, breadcrumbs, actions }: PageHeaderProps) {
  return (
    <div className="flex flex-col gap-3">
      <PageBreadcrumbs items={breadcrumbs} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}
