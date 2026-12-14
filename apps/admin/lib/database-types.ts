export interface BackupRow {
  name: string;
  sizeBytes: number;
  modifiedAt: string;
  displayModifiedAt: string;
}

export interface PendingRestore {
  name: string;
  requestedBy: string;
  requestedAt: string;
  displayRequestedAt: string;
  exists: boolean;
}

export interface FolderEntry {
  name: string;
  path: string;
}

export interface FolderListing {
  path: string;
  parent: string | null;
  directories: FolderEntry[];
  drives: string[];
  warning?: string;
}
