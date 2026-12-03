import { useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pin, Search, X, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { cn } from "../lib/utils";
import { PageBreadcrumbs, type PageBreadcrumbItem } from "./page-breadcrumbs";

export interface DirectoryTab {
  id: string;
  label: string;
  icon: LucideIcon;
  count?: number;
}

interface DirectoryListLayoutProps {
  eyebrow: string;
  title: string;
  subtitle?: string;
  breadcrumbs?: PageBreadcrumbItem[];
  tabs?: DirectoryTab[];
  activeTab?: string;
  onTabChange?: (tabId: string) => void;
  allTabLabel?: string;
  allTabIcon?: LucideIcon;
  allTotal?: number;
  pinnedTotal?: number;
  pinnedOnly?: boolean;
  onPinnedOnlyChange?: (pinnedOnly: boolean) => void;
  statusLabel?: string;
  actions?: ReactNode;
  searchLabel?: string;
  searchPlaceholder?: string;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  onSearchSubmit?: () => void;
  onSearchClear?: () => void;
  filters?: ReactNode;
  children: ReactNode;
}

export function DirectoryListLayout({
  eyebrow,
  title,
  subtitle,
  breadcrumbs,
  tabs,
  activeTab,
  onTabChange,
  allTabLabel,
  allTabIcon: AllIcon,
  allTotal,
  pinnedTotal,
  pinnedOnly = false,
  onPinnedOnlyChange,
  statusLabel,
  actions,
  searchLabel,
  searchPlaceholder,
  searchValue = "",
  onSearchChange,
  onSearchSubmit,
  onSearchClear,
  filters,
  children,
}: DirectoryListLayoutProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const hasSearch = Boolean(searchLabel && onSearchChange && onSearchSubmit);

  const resolvedTabs: DirectoryTab[] = tabs ?? (
    allTabLabel && AllIcon
      ? [
          { id: "all", label: allTabLabel, icon: AllIcon, count: allTotal },
          ...(onPinnedOnlyChange
            ? [{ id: "pinned", label: t("directory.pinnedTab"), icon: Pin, count: pinnedTotal }]
            : []),
        ]
      : []
  );
  const resolvedActiveTab = tabs ? activeTab : pinnedOnly ? "pinned" : "all";
  const handleTabSelect = (id: string) => {
    if (tabs) onTabChange?.(id);
    else onPinnedOnlyChange?.(id === "pinned");
  };

  useEffect(() => {
    if (!hasSearch) return;
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [hasSearch]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSearchSubmit?.();
  }

  return (
    <div className="flex flex-col gap-6">
      {breadcrumbs && breadcrumbs.length > 1 ? <PageBreadcrumbs items={breadcrumbs} /> : null}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {eyebrow}
          </p>
          <div className="flex items-center gap-3">
            <h1 className="text-3xl font-semibold tracking-tight text-foreground">{title}</h1>
            {allTotal !== undefined ? (
              <Badge
                variant="secondary"
                className="rounded-md px-2 py-0.5 text-xs font-normal tabular-nums text-muted-foreground"
              >
                {allTotal.toLocaleString()}
              </Badge>
            ) : null}
          </div>
          {subtitle ? <p className="text-sm text-muted-foreground">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>

      <Card className="gap-0 overflow-hidden py-0">
        {resolvedTabs.length > 0 || statusLabel ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5">
            <div role="tablist" aria-label={title} className="flex items-center gap-6">
              {resolvedTabs.map((tabItem) => {
                const TabIcon = tabItem.icon;
                const isActive = resolvedActiveTab === tabItem.id;
                return (
                  <button
                    key={tabItem.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => handleTabSelect(tabItem.id)}
                    className={cn(
                      "-mb-px inline-flex items-center gap-2 border-b-2 py-3.5 text-sm transition-colors",
                      isActive
                        ? "border-primary font-medium text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <TabIcon className="size-4" />
                    <span>{tabItem.label}</span>
                    {tabItem.count !== undefined ? (
                      <Badge
                        variant="secondary"
                        className="rounded-md px-1.5 py-0 text-[11px] font-normal tabular-nums text-muted-foreground"
                      >
                        {tabItem.count.toLocaleString()}
                      </Badge>
                    ) : null}
                  </button>
                );
              })}
            </div>
            {statusLabel ? (
              <div className="hidden items-center gap-2 text-xs text-muted-foreground sm:flex">
                <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                <span>{statusLabel}</span>
              </div>
            ) : null}
          </div>
        ) : null}

        {hasSearch || filters ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3.5">
            {hasSearch ? (
              <form role="search" className="w-full max-w-sm" onSubmit={handleSubmit}>
                <InputGroup>
                  <InputGroupAddon>
                    <Search className="size-4 text-muted-foreground" />
                  </InputGroupAddon>
                  <InputGroupInput
                    ref={inputRef}
                    name="q"
                    aria-label={searchLabel}
                    placeholder={searchPlaceholder ?? searchLabel}
                    value={searchValue}
                    onChange={(event) => onSearchChange?.(event.target.value)}
                  />
                  <InputGroupAddon align="inline-end">
                    {searchValue ? (
                      <button
                        type="button"
                        aria-label={t("directory.clearSearch")}
                        onClick={() => {
                          if (onSearchClear) onSearchClear();
                          else onSearchChange?.("");
                          inputRef.current?.focus();
                        }}
                        className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                      >
                        <X className="size-3.5" />
                      </button>
                    ) : (
                      <kbd className="hidden rounded border bg-muted/60 px-1.5 py-0.5 font-sans text-[11px] font-medium text-muted-foreground sm:inline-block">
                        ⌘K
                      </kbd>
                    )}
                  </InputGroupAddon>
                </InputGroup>
              </form>
            ) : <div />}
            {filters ? <div className="flex flex-wrap items-center gap-2">{filters}</div> : null}
          </div>
        ) : null}

        {children}
      </Card>
    </div>
  );
}
