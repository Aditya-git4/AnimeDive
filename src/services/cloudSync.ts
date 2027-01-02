import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from '../firebase';
import type {
  AnimeMedia,
  CustomStreamSource,
  SiteMode,
  ThemeMode,
  WatchHistoryEntry,
} from '../types/anime';
import { getDisplayTitle } from '../types/anime';
import type { UserDataBundle } from './storage';

const clampStr = (s: string | null | undefined, max: number) => (s || '').slice(0, max);

// Hindi mode keeps a completely separate cloud namespace so its profile, history,
// watchlist and custom streams never mix with English mode cloud data.
function collectionRoot(mode: SiteMode): 'users' | 'hindiUsers' {
  return mode === 'hi' ? 'hindiUsers' : 'users';
}

export interface CloudUserProfileDoc {
  uid: string;
  displayName: string;
  email: string;
  interests: string[];
  theme: ThemeMode;
  avatarId?: string;
  handle?: string;
}

const RESERVED_HANDLES = new Set([
  'admin',
  'administrator',
  'root',
  'support',
  'animetype',
  'guest',
  'system',
  'mod',
  'moderator',
  'owner',
  'staff',
  'official',
]);

export function normalizeUserHandle(raw: string): string {
  return raw.trim().toLowerCase().replace(/^@+/, '');
}

export function validateUserHandle(raw: string): { ok: true; handle: string } | { ok: false; error: string } {
  const handle = normalizeUserHandle(raw);
  if (!/^[a-z0-9_]{3,20}$/.test(handle)) {
    return { ok: false, error: 'ID must be 3–20 characters (letters, numbers, or _).' };
  }
  if (RESERVED_HANDLES.has(handle)) {
    return { ok: false, error: 'That ID is reserved. Please choose another.' };
  }
  return { ok: true, handle };
}

export async function ensureCloudUserProfile(
  params: {
    uid: string;
    displayName: string;
    email: string;
    interests: string[];
    theme: ThemeMode;
  },
  mode: SiteMode = 'en'
): Promise<CloudUserProfileDoc> {
  const root = collectionRoot(mode);
  const path = `${root}/${params.uid}`;
  const ref = doc(db, root, params.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as CloudUserProfileDoc;
      return {
        uid: data.uid,
        displayName: data.displayName || params.displayName,
        email: data.email || params.email,
        interests: Array.isArray(data.interests) ? data.interests : params.interests,
        theme: data.theme === 'light' ? 'light' : 'dark',
        avatarId: typeof data.avatarId === 'string' ? data.avatarId : undefined,
        handle: typeof data.handle === 'string' ? data.handle : undefined,
      };
    }

    const safeInterests = params.interests.slice(0, 15).map((g) => clampStr(g, 40));
    const payload = {
      uid: params.uid,
      displayName: clampStr(params.displayName, 64) || 'Anime Fan',
      email: clampStr(params.email, 160),
      interests: safeInterests,
      theme: params.theme,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      uid: params.uid,
      displayName: payload.displayName,
      email: payload.email,
      interests: safeInterests,
      theme: params.theme,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateCloudUserPrefs(
  uid: string,
  updates: {
    interests?: string[];
    theme?: ThemeMode;
    displayName?: string;
    avatarId?: string;
  },
  mode: SiteMode = 'en'
): Promise<void> {
  const root = collectionRoot(mode);
  const path = `${root}/${uid}`;
  const ref = doc(db, root, uid);
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.interests) {
    payload.interests = updates.interests.slice(0, 15).map((g) => clampStr(g, 40));
  }
  if (updates.theme) {
    payload.theme = updates.theme;
  }
  if (updates.displayName) {
    payload.displayName = clampStr(updates.displayName, 64);
  }
  if (typeof updates.avatarId === 'string') {
    payload.avatarId = updates.avatarId.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
  }
  try {
    await updateDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function claimUniqueUserHandle(
  uid: string,
  rawHandle: string,
  oldHandle: string | undefined,
  mode: SiteMode = 'en'
): Promise<{ ok: true; handle: string } | { ok: false; error: string }> {
  const check = validateUserHandle(rawHandle);
  if (!check.ok) return check;
  const newHandle = check.handle;
  const prevHandle = oldHandle ? normalizeUserHandle(oldHandle) : '';

  const root = collectionRoot(mode);
  const userRef = doc(db, root, uid);
  const newHandleRef = doc(db, 'usernames', newHandle);
  const prevHandleRef =
    prevHandle && prevHandle !== newHandle ? doc(db, 'usernames', prevHandle) : null;

  try {
    await runTransaction(db, async (tx) => {
      const existingNew = await tx.get(newHandleRef);
      if (existingNew.exists() && existingNew.data().uid !== uid) {
        throw new Error('HANDLE_TAKEN');
      }
      if (prevHandleRef) {
        const existingOld = await tx.get(prevHandleRef);
        if (existingOld.exists() && existingOld.data().uid === uid) {
          tx.delete(prevHandleRef);
        }
      }
      if (!existingNew.exists()) {
        tx.set(newHandleRef, {
          uid,
          handle: newHandle,
          updatedAt: serverTimestamp(),
        });
      }
      tx.update(userRef, {
        handle: newHandle,
        updatedAt: serverTimestamp(),
      });
    });
    return { ok: true, handle: newHandle };
  } catch (error) {
    if (error instanceof Error && error.message === 'HANDLE_TAKEN') {
      return { ok: false, error: `@${newHandle} is already taken. Try another ID.` };
    }
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('permission') || msg.includes('already exists')) {
      return { ok: false, error: `@${newHandle} is already taken or unavailable.` };
    }
    return { ok: false, error: 'Could not update ID right now. Please try again.' };
  }
}

export async function loadCloudUserData(
  uid: string,
  mode: SiteMode = 'en'
): Promise<UserDataBundle> {
  const root = collectionRoot(mode);
  const historyPath = `${root}/${uid}/watchHistory`;
  const watchlistPath = `${root}/${uid}/watchlist`;
  const streamsPath = `${root}/${uid}/customStreams`;

  try {
    const [histSnap, listSnap, streamSnap] = await Promise.all([
      getDocs(query(collection(db, historyPath), where('uid', '==', uid), limit(50))),
      getDocs(query(collection(db, watchlistPath), where('uid', '==', uid), limit(50))),
      getDocs(query(collection(db, streamsPath), where('uid', '==', uid), limit(50))),
    ]);

    const history: WatchHistoryEntry[] = histSnap.docs
      .map((d) => {
        const data = d.data();
        const updatedAt =
          typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : Date.now();
        return {
          animeId: Number(data.animeId),
          title: String(data.title || ''),
          coverImage: String(data.coverImage || ''),
          bannerImage: data.bannerImage ? String(data.bannerImage) : null,
          genres: Array.isArray(data.genres) ? data.genres.map(String) : [],
          episode: Number(data.episode || 1),
          totalEpisodes: data.totalEpisodes ? Number(data.totalEpisodes) : null,
          currentTime: Number(data.currentTime || 0),
          duration: Number(data.duration || 0),
          audio: data.audio === 'dub' ? 'dub' : 'sub',
          completed: Boolean(data.completed),
          updatedAt,
        } as WatchHistoryEntry;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);

    const watchlist: number[] = listSnap.docs
      .map((d) => Number(d.data().animeId))
      .filter((id) => Number.isFinite(id) && id > 0);

    const customStreams: Record<string, CustomStreamSource> = {};
    streamSnap.docs.forEach((d) => {
      const data = d.data();
      const key = `${data.animeId}:${data.episode}`;
      customStreams[key] = {
        url: String(data.url || ''),
        type:
          data.type === 'hls' || data.type === 'mp4' || data.type === 'embed' ? data.type : 'auto',
        label: String(data.label || 'Custom Stream'),
        audio: data.audio === 'dub' ? 'dub' : 'sub',
        updatedAt:
          typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : Date.now(),
      };
    });

    return { history, watchlist, customStreams };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, historyPath);
  }
}

export async function saveCloudWatchHistory(
  uid: string,
  entry: WatchHistoryEntry,
  mode: SiteMode = 'en'
): Promise<void> {
  const root = collectionRoot(mode);
  const animeKey = String(Math.floor(Math.abs(entry.animeId)));
  const path = `${root}/${uid}/watchHistory/${animeKey}`;
  const ref = doc(db, root, uid, 'watchHistory', animeKey);
  try {
    await setDoc(ref, {
      uid,
      animeId: animeKey,
      title: clampStr(entry.title, 200),
      coverImage: clampStr(entry.coverImage, 500),
      bannerImage: clampStr(entry.bannerImage, 500),
      genres: entry.genres.slice(0, 10).map((g) => clampStr(g, 40)),
      episode: Math.max(1, Math.min(5000, Math.floor(entry.episode))),
      totalEpisodes: Math.max(0, Math.min(5000, Math.floor(entry.totalEpisodes || 0))),
      currentTime: Math.max(0, Math.min(86400, entry.currentTime)),
      duration: Math.max(0, Math.min(86400, entry.duration)),
      audio: entry.audio === 'dub' ? 'dub' : 'sub',
      completed: Boolean(entry.completed),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudWatchHistory(
  uid: string,
  animeId: number,
  mode: SiteMode = 'en'
): Promise<void> {
  const root = collectionRoot(mode);
  const animeKey = String(Math.floor(Math.abs(animeId)));
  const path = `${root}/${uid}/watchHistory/${animeKey}`;
  try {
    await deleteDoc(doc(db, root, uid, 'watchHistory', animeKey));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function setCloudWatchlistItem(
  uid: string,
  media: AnimeMedia,
  saved: boolean,
  mode: SiteMode = 'en'
): Promise<void> {
  const root = collectionRoot(mode);
  const animeKey = String(Math.floor(Math.abs(media.id)));
  const path = `${root}/${uid}/watchlist/${animeKey}`;
  const ref = doc(db, root, uid, 'watchlist', animeKey);
  try {
    if (!saved) {
      await deleteDoc(ref);
    } else {
      await setDoc(ref, {
        uid,
        animeId: animeKey,
        title: clampStr(getDisplayTitle(media), 200),
        coverImage: clampStr(media.coverImage.large || media.coverImage.extraLarge, 500),
        format: clampStr(media.format || 'TV', 24),
        addedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveCloudCustomStream(
  uid: string,
  animeId: number,
  episode: number,
  source: CustomStreamSource | null,
  mode: SiteMode = 'en'
): Promise<void> {
  const root = collectionRoot(mode);
  const animeKey = String(Math.floor(Math.abs(animeId)));
  const ep = Math.max(1, Math.min(5000, Math.floor(episode)));
  const streamKey = `${animeKey}_${ep}`;
  const path = `${root}/${uid}/customStreams/${streamKey}`;
  const ref = doc(db, root, uid, 'customStreams', streamKey);
  try {
    if (!source) {
      await deleteDoc(ref);
    } else {
      await setDoc(ref, {
        uid,
        animeId: animeKey,
        episode: ep,
        url: clampStr(source.url, 1000),
        type: source.type,
        label: clampStr(source.label, 60) || 'Custom Stream',
        audio: source.audio === 'dub' ? 'dub' : 'sub',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
