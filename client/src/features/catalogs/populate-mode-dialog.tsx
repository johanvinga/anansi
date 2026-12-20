import { useTranslation } from "react-i18next";
import { Clock, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const MAX_IMMEDIATE_POPULATE_CATALOGS = 500;

interface PopulateModeDialogProps {
  count: number;
  busy: boolean;
  onConfirm: (mode: "immediate" | "batch") => void;
  onClose: () => void;
}

/**
 * Lets the admin choose between immediate analysis and the cheaper Gemini Batch path when
 * populating five or more catalogs. Batch is the primary (default) action.
 */
export function PopulateModeDialog({ count, busy, onConfirm, onClose }: PopulateModeDialogProps) {
  const { t } = useTranslation();
  const immediateAllowed = count <= MAX_IMMEDIATE_POPULATE_CATALOGS;
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("catalogs.batchDialogTitle", { count })}</DialogTitle>
          <DialogDescription>{t("catalogs.batchDialogDescription")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={busy}>{t("common.cancel")}</Button>
          </DialogClose>
          <Button type="button" variant="outline" disabled={busy || !immediateAllowed} onClick={() => onConfirm("immediate")}>
            <Sparkles />
            {t("catalogs.batchDialogNow")}
          </Button>
          <Button type="button" disabled={busy} onClick={() => onConfirm("batch")}>
            <Clock />
            {t("catalogs.batchDialogBatch")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
