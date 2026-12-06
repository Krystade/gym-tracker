import { useCallback, useEffect, useState } from 'react';
import { useDb } from './profileDb';
import type { Align, PhotoMeta } from '../domain/photos';

export function usePhotos() {
  const db = useDb();
  const [metas, setMetas] = useState<PhotoMeta[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Bumped on every write so image views re-read a retaken photo under the same id.
  const [version, setVersion] = useState(0);
  useEffect(() => { void db.getPhotoMetas().then(setMetas).catch((e) => setError(`Could not load photos: ${String(e)}`)); }, []);
  /** Read again after a restore brought photos in (state/useBackup). */
  const reload = useCallback(async () => {
    try { setMetas(await db.getPhotoMetas()); setVersion((v) => v + 1); } catch (e) { setError(`Could not load photos: ${String(e)}`); }
  }, []);
  const add = useCallback(async (meta: PhotoMeta, full: Blob, thumb: Blob): Promise<boolean> => {
    try { await db.putPhoto(meta, full, thumb); setMetas((xs) => [...xs.filter((x) => x.id !== meta.id), meta]); setVersion((v) => v + 1); setError(null); return true; }
    catch (e) { setError(`Saving the photo failed: ${String(e)}`); return false; }
  }, []);
  const remove = useCallback(async (id: string): Promise<boolean> => {
    try { await db.deletePhoto(id); setMetas((xs) => xs.filter((x) => x.id !== id)); setVersion((v) => v + 1); setError(null); return true; }
    catch (e) { setError(`Deleting the photo failed: ${String(e)}`); return false; }
  }, []);
  /** Each of `ids` aligned by `a` (none: as taken). The images aren't touched, so views keep them and only move them. */
  const align = useCallback(async (ids: readonly string[], a: Align | undefined): Promise<boolean> => {
    try {
      const all = await db.getPhotoMetas(), next = all.filter((m) => ids.includes(m.id)).map(({ align: _, ...m }) => (a ? { ...m, align: a } : m));
      await db.putPhotoMetas(next);
      setMetas((xs) => xs.map((x) => next.find((n) => n.id === x.id) ?? x)); setError(null); return true;
    } catch (e) { setError(`Saving the alignment failed: ${String(e)}`); return false; }
  }, []);
  return { metas, error, version, add, remove, reload, align };
}
export type PhotosStore = ReturnType<typeof usePhotos>;
