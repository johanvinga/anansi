import { useId, useState } from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface MultiSelectOption {
  value: string;
  label: string;
}

interface MultiSelectProps {
  label: string;
  options: MultiSelectOption[];
  /** Selected option values. */
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  /** Shown when nothing is selected and no placeholder is given. */
  searchPlaceholder?: string;
  emptyMessage?: string;
  removeLabel?: (label: string) => string;
  disabled?: boolean;
  className?: string;
}

function normalizeForSearch(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** Multi-select built from shadcn's Popover and Command, with a search filter and removable chips. */
export function MultiSelect({
  label,
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder,
  emptyMessage = "No results found.",
  removeLabel = (label) => `Remove ${label}`,
  disabled,
  className,
}: MultiSelectProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const selectedOptions = value
    .map((v) => options.find((option) => option.value === v))
    .filter((option): option is MultiSelectOption => Boolean(option));
  const normalizedSearch = search ? normalizeForSearch(search) : "";
  const filtered = normalizedSearch
    ? options.filter((option) => normalizeForSearch(option.label).includes(normalizedSearch))
    : options;

  function toggle(optionValue: string) {
    onChange(value.includes(optionValue) ? value.filter((v) => v !== optionValue) : [...value, optionValue]);
  }

  return (
    <div className={className}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            size="lg"
            role="combobox"
            aria-expanded={open}
            aria-haspopup="listbox"
            disabled={disabled}
            className="max-w-72 justify-start font-normal"
          >
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-left">
              {selectedOptions.length === 0 ? (
                <span className="text-muted-foreground">{placeholder ?? label}</span>
              ) : (
                selectedOptions.map((option) => (
                  <Badge
                    key={option.value}
                    variant="secondary"
                    className="max-w-40"
                  >
                    <span className="truncate">{option.label}</span>
                    <span
                      role="button"
                      tabIndex={0}
                      aria-label={removeLabel(option.label)}
                      className="cursor-pointer rounded-sm opacity-70 hover:opacity-100"
                      onClick={(event) => {
                        event.stopPropagation();
                        onChange(value.filter((v) => v !== option.value));
                      }}
                    >
                      <X className="size-3" />
                    </span>
                  </Badge>
                ))
              )}
            </span>
            <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72 p-0" align="start">
          <Command shouldFilter={false}>
            <div className="border-b p-1">
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={searchPlaceholder ?? "Search…"}
                className="h-8 w-full rounded-lg bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
            <CommandList>
              <CommandEmpty>{emptyMessage}</CommandEmpty>
              <CommandGroup>
                {filtered.map((option) => {
                  const active = value.includes(option.value);
                  return (
                    <CommandItem
                      key={option.value}
                      value={option.value}
                      onSelect={() => toggle(option.value)}
                      data-checked={active}
                    >
                      <Check className={cn(active ? "opacity-100" : "opacity-0")} />
                      {option.label}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
