"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@bbspos/ui";
import { ArrowUp, Folder, Loader2, RefreshCw } from "lucide-react";
import { Modal } from "@/components/shared/Modal";
import type { FolderListing } from "@/lib/database-types";
import { listFolderAction } from "@/app/actions/database";

interface Props {
  open: boolean;
  initialPath: string;
  defaultPath: string;
  onClose: () => void;
  onSelect: (path: string) => void;
}

export function FolderBrowser({
  open,
  initialPath,
  defaultPath,
  onClose,
  onSelect,
}: Props) {
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (target?: string) => {
    setLoading(true);
    setError(null);
    const result = await listFolderAction(target);
    if (result.ok) {
      setListing(result.listing);
    } else {
      setError(result.message);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    setListing(null);
    setError(null);
    void load(initialPath || defaultPath);
  }, [open, initialPath, defaultPath, load]);

  if (!open) return null;

  const current = listing?.path ?? initialPath;

  return (
    <Modal className="max-w-xl">
      <div className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Elegir carpeta</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Explorador de carpetas del servidor. Navega y elige dónde guardar
            la copia.
          </p>
        </div>

        <div className="flex flex-wrap gap-1">
          {(listing?.drives ?? []).map((drive) => (
            <Button
              key={drive}
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void load(drive)}
              disabled={loading}
            >
              {drive}
            </Button>
          ))}
        </div>

        <div className="flex items-center gap-2 rounded-md border px-2 py-1.5">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-8 w-8 shrink-0"
            aria-label="Subir un nivel"
            disabled={!listing?.parent || loading}
            onClick={() => {
              if (listing?.parent) void load(listing.parent);
            }}
          >
            <ArrowUp className="h-4 w-4" />
          </Button>
          <span className="min-w-0 flex-1 break-all font-mono text-xs">
            {current}
          </span>
        </div>

        {listing?.warning && (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-muted-foreground">
            {listing.warning}
          </p>
        )}

        {error && (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="max-h-72 overflow-y-auto rounded-md border">
          {loading && !listing ? (
            <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Leyendo carpetas...
            </div>
          ) : listing && listing.directories.length > 0 ? (
            <div className="divide-y">
              {listing.directories.map((directory) => (
                <button
                  key={directory.path}
                  type="button"
                  disabled={loading}
                  onClick={() => void load(directory.path)}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60"
                >
                  <Folder className="h-4 w-4 shrink-0 text-amber-400" />
                  <span className="truncate">{directory.name}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="p-4 text-sm text-muted-foreground">
              No hay subcarpetas.
            </p>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          {error && (
            <Button
              variant="outline"
              onClick={() => void load(defaultPath)}
              disabled={loading}
            >
              <RefreshCw className="h-4 w-4" />
              Ir a la carpeta de backups
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            onClick={() => {
              if (listing) onSelect(listing.path);
            }}
            disabled={!listing || loading}
          >
            Usar esta carpeta
          </Button>
        </div>
      </div>
    </Modal>
  );
}
