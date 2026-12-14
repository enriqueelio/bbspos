"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  cn,
} from "@bbspos/ui";
import {
  AlertTriangle,
  Clock,
  Database,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { Modal } from "@/components/shared/Modal";
import { FolderBrowser } from "./folder-browser";
import type { BackupRow, PendingRestore } from "@/lib/database-types";
import {
  cancelRestoreAction,
  createBackupAction,
  restartAndApplyAction,
  scheduleRestoreAction,
} from "@/app/actions/database";

interface Props {
  backups: BackupRow[];
  pending: PendingRestore | null;
  canRestore: boolean;
  defaultBackupDir: string;
  suggestions: string[];
}

interface Message {
  ok: boolean;
  text: string;
}

function formatSize(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function DatabaseClient({
  backups,
  pending,
  canRestore,
  defaultBackupDir,
  suggestions,
}: Props) {
  const router = useRouter();
  const [message, setMessage] = useState<Message | null>(null);
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<BackupRow | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [saving, setSaving] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [destination, setDestination] = useState(defaultBackupDir);

  function show(result: { ok: boolean; message: string }) {
    setMessage({ ok: result.ok, text: result.message });
  }

  function closeModal() {
    if (saving) return;
    setSelected(null);
    setConfirmText("");
  }

  function openCreate() {
    setDestination(defaultBackupDir);
    setBrowseOpen(false);
    setCreateOpen(true);
    setMessage(null);
  }

  function closeCreate() {
    if (creating) return;
    setBrowseOpen(false);
    setCreateOpen(false);
  }

  async function handleCreate() {
    const folder = destination.trim();
    if (!folder) {
      setMessage({ ok: false, text: "Indica una carpeta de destino." });
      return;
    }
    setCreating(true);
    setMessage(null);
    const result = await createBackupAction(folder);
    show(result);
    if (result.ok) {
      setBrowseOpen(false);
      setCreateOpen(false);
      router.refresh();
    }
    setCreating(false);
  }

  async function handleSchedule() {
    if (!selected) return;
    setSaving(true);
    setMessage(null);
    const result = await scheduleRestoreAction(selected.name);
    show(result);
    if (result.ok) {
      setSelected(null);
      setConfirmText("");
      router.refresh();
    }
    setSaving(false);
  }

  async function handleCancel() {
    setCanceling(true);
    setMessage(null);
    const result = await cancelRestoreAction();
    show(result);
    if (result.ok) router.refresh();
    setCanceling(false);
  }

  async function handleRestart() {
    const confirmed = window.confirm(
      "Se detendrán todos los servidores, se aplicará la restauración y se volverán a iniciar. La página se desconectará. ¿Continuar?",
    );
    if (!confirmed) return;

    setRestarting(true);
    setMessage(null);
    const result = await restartAndApplyAction();
    show(result);
    if (!result.ok) setRestarting(false);
  }

  return (
    <div className="space-y-6">
      <div className="mb-6 border-b border-slate-800 pb-4">
        <h1 className="text-xl font-bold text-white">Base de datos</h1>
        <p className="text-sm text-muted-foreground">
          Copias de seguridad y restauración de la base de producción. La
          restauración solo puede aplicarse con los servidores detenidos.
        </p>
      </div>

      {message && (
        <div
          role="status"
          className={cn(
            "break-words rounded-md border px-3 py-2 text-sm font-medium",
            message.ok
              ? "border-success/40 bg-success/10 text-success"
              : "border-destructive/40 bg-destructive/10 text-destructive",
          )}
        >
          {message.text}
        </div>
      )}

      {pending && (
        <Card
          className={cn(
            "border-amber-500/40",
            !pending.exists && "border-destructive/60",
          )}
        >
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-amber-400" />
              Restauración pendiente
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm">
              Se aplicará el backup{" "}
              <span className="font-mono text-xs">{pending.name}</span> al
              reiniciar los servidores.
            </p>
            <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Clock className="h-3.5 w-3.5" />
              Solicitada por {pending.requestedBy} el{" "}
              {pending.displayRequestedAt}
            </p>
            {!pending.exists && (
              <p className="flex items-center gap-2 text-sm font-medium text-destructive">
                <AlertTriangle className="h-4 w-4" />
                El archivo de ese backup ya no existe. Cancela esta solicitud.
              </p>
            )}
            {!canRestore && (
              <p className="text-sm text-muted-foreground">
                Solo el Super Admin puede aplicar una restauración.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="destructive"
                onClick={handleRestart}
                disabled={
                  !canRestore || !pending.exists || restarting
                }
              >
                {restarting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                Reiniciar y aplicar ahora
              </Button>
              <Button
                variant="outline"
                onClick={handleCancel}
                disabled={canceling}
              >
                {canceling && <Loader2 className="h-4 w-4 animate-spin" />}
                Cancelar solicitud
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <HardDrive className="h-5 w-5" />
            Copias disponibles
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {backups.length === 0 ? (
            <p className="py-6 text-sm text-muted-foreground">
              Todavía no hay copias. Crea la primera con el botón de abajo.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Archivo</th>
                    <th className="px-3 py-2 font-medium">Tamaño</th>
                    <th className="px-3 py-2 font-medium">Fecha</th>
                    <th className="px-3 py-2 text-right font-medium">
                      Acción
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {backups.map((backup, index) => (
                    <tr key={backup.name}>
                      <td className="px-3 py-2">
                        <span className="font-mono text-xs">{backup.name}</span>
                        {index === 0 && (
                          <Badge variant="secondary" className="ml-2">
                            Más reciente
                          </Badge>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                        {formatSize(backup.sizeBytes)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                        {backup.displayModifiedAt}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!canRestore}
                          onClick={() => {
                            setSelected(backup);
                            setConfirmText("");
                            setMessage(null);
                          }}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Restaurar
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!canRestore && (
            <p className="text-xs text-muted-foreground">
              Tu usuario puede crear copias, pero solo el Super Admin puede
              restaurarlas.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Database className="h-5 w-5" />
            Crear copia ahora
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Genera una copia consistente de la base actual sin detener las
            aplicaciones. También se ejecuta automáticamente todos los días a
            las 02:00 y se conservan 14 días.
          </p>
          <Button onClick={openCreate}>
            <FolderOpen className="h-4 w-4" />
            Elegir carpeta y crear copia
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Antes de restaurar</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>
            La restauración reemplaza toda la base. La base actual se respalda
            automáticamente antes de reemplazarla.
          </p>
          <p>
            Todo lo registrado después de la fecha del backup se pierde: pedidos,
            cobros, cierres de caja y movimientos de cuenta.
          </p>
          <p>
            Al programar una restauración, se aplica en el siguiente arranque de
            los servidores. El botón &quot;Reiniciar y aplicar ahora&quot;
            detiene y vuelve a iniciar todo el sistema.
          </p>
        </CardContent>
      </Card>

      {createOpen && (
        <Modal className="max-w-lg">
          <div className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold">
                Crear copia de seguridad
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Se generará un archivo con fecha y hora. La copia para
                restaurar desde esta página queda siempre en la carpeta de
                backups del admin.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="backup-destination">Carpeta de destino</Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="backup-destination"
                  value={destination}
                  onChange={(event) => setDestination(event.target.value)}
                  list="backup-destinations"
                  spellCheck={false}
                  autoComplete="off"
                  className="flex-1"
                  autoFocus
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setBrowseOpen(true)}
                >
                  <FolderOpen className="h-4 w-4" />
                  Buscar...
                </Button>
              </div>
              <datalist id="backup-destinations">
                {suggestions.map((suggestion) => (
                  <option key={suggestion} value={suggestion} />
                ))}
              </datalist>
              <div className="flex flex-wrap gap-1">
                {suggestions.map((suggestion) => (
                  <Button
                    key={suggestion}
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-auto max-w-full whitespace-normal break-all px-2 py-1 text-left text-xs"
                    onClick={() => setDestination(suggestion)}
                  >
                    {suggestion}
                  </Button>
                ))}
              </div>
              <p className="break-all text-xs text-muted-foreground">
                Se creará:{" "}
                <span className="font-mono">
                  {(destination.trim() || defaultBackupDir) +
                    "\\bbspos-AAAAMMDD-HHMMSS.db"}
                </span>
              </p>
            </div>

            {Boolean(destination.trim()) &&
              destination.trim().toLowerCase() !==
                defaultBackupDir.toLowerCase() && (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-muted-foreground">
                  También se guardará una copia en{" "}
                  <span className="font-mono">{defaultBackupDir}</span> para
                  poder restaurarla desde esta página.
                </p>
              )}

            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                onClick={closeCreate}
                disabled={creating}
              >
                Cancelar
              </Button>
              <Button
                onClick={handleCreate}
                disabled={creating || !destination.trim()}
              >
                {creating && <Loader2 className="h-4 w-4 animate-spin" />}
                Crear copia
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {selected && (
        <Modal className="max-w-lg">
          <div className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold">Restaurar backup</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Se reemplazará la base actual por{" "}
                <span className="font-mono text-xs">{selected.name}</span>.
              </p>
            </div>

            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              <p className="flex items-center gap-2 font-medium">
                <AlertTriangle className="h-4 w-4" />
                Esta acción borra los datos registrados después del backup.
              </p>
              <p className="mt-1 text-muted-foreground">
                Antes de reemplazar, el sistema guarda una copia de la base
                actual.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="confirm-restore">
                Escribe RESTAURAR para confirmar
              </Label>
              <Input
                id="confirm-restore"
                value={confirmText}
                onChange={(event) => setConfirmText(event.target.value)}
                autoComplete="off"
                autoFocus
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={closeModal} disabled={saving}>
                Cancelar
              </Button>
              <Button
                onClick={handleSchedule}
                disabled={confirmText !== "RESTAURAR" || saving}
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                Programar restauración
              </Button>
            </div>

            <p className="text-xs text-muted-foreground">
              Programar no reinicia nada. Después usa &quot;Reiniciar y aplicar
              ahora&quot; o reinicia los servidores manualmente.
            </p>
          </div>
        </Modal>
      )}

      <FolderBrowser
        open={browseOpen}
        initialPath={destination || defaultBackupDir}
        defaultPath={defaultBackupDir}
        onClose={() => setBrowseOpen(false)}
        onSelect={(path) => {
          setDestination(path);
          setBrowseOpen(false);
        }}
      />
    </div>
  );
}
