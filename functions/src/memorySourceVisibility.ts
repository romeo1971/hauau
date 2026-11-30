import {createHash} from 'node:crypto';
import {getFirestore} from 'firebase-admin/firestore';
import {avatarProfileFacts} from './avatarProfileFacts';

export function memorySourceId(path: string) {
  return createHash('sha256').update(path).digest('hex');
}

type Metadata = Record<string, unknown>;

export function rawFileGuards(meta: Metadata) {
  const path = typeof meta.file_path === 'string' ? meta.file_path : '';
  const name = typeof meta.file_name === 'string' ? meta.file_name : '';
  if (path && meta.source_id === memorySourceId(path)) return []; // managed Storage revision
  const keys: string[] = [];
  if (path) keys.push('rawFile-path-' + memorySourceId(path));
  else if (name) keys.push('rawFile-nameOnly-' + memorySourceId(name));
  if (name) keys.push('rawFile-name-' + memorySourceId(name));
  return keys;
}

// Old avatar-details uploads could combine several files under one filename, or none.
// A source-less rolling summary can also contain text from a removed file.
export function legacyFileMemory(meta: Metadata) {
  return meta.type === 'meta_summary' ||
    (meta.source === 'app' && typeof meta.doc_id === 'string') ||
    (meta.type === 'text' && meta.description === 'app');
}

export async function visibleAvatarMemory<T extends {metadata: unknown}>(
  uid: string, avatarId: string, matches: T[],
): Promise<T[]> {
  const avatar = getFirestore().collection('avatars').doc(avatarId);
  const docs = avatar.collection('memorySources');
  const ids = new Set<string>();
  let hasProfileHit = false;
  for (const item of matches) {
    const meta = (item.metadata || {}) as Metadata;
    if (meta.source === 'avatar_profile') hasProfileHit = true;
    if (typeof meta.source_id === 'string' && /^[0-9a-f]{64}$/.test(meta.source_id)) ids.add(meta.source_id);
    if ((!meta.source_id || meta.legacy_mixed === true) && legacyFileMemory(meta)) ids.add('legacy');
    if (typeof meta.file_path === 'string') ids.add(memorySourceId(meta.file_path));
    for (const key of rawFileGuards(meta)) ids.add(key);
  }
  const [states, profile] = await Promise.all([
    ids.size ? docs.firestore.getAll(...Array.from(ids, key => docs.doc(key))) : [],
    hasProfileHit ? avatar.get() : undefined,
  ]);
  const profileText = profile?.get('userId') === uid ? avatarProfileFacts(profile.data()) : '';
  const byId = new Map(states.map(s => [s.id, s.data()]));
  return matches.filter(item => {
    const meta = (item.metadata || {}) as Metadata;
    if (meta.source === 'avatar_profile') {
      return !!profileText && meta.avatar_id === avatarId && meta.user_id === uid && meta.text === profileText;
    }
    if (meta.source_id !== undefined) {
      const state = byId.get(String(meta.source_id));
      if (typeof meta.revision !== 'string' || state?.uid !== uid || state.revision !== meta.revision || state.revoked) return false;
    }
    const pathId = typeof meta.file_path === 'string' ? memorySourceId(meta.file_path) : undefined;
    const state = pathId && pathId !== meta.source_id ? byId.get(pathId) : undefined;
    if (state?.uid === uid && (state.revision || state.revoked)) return false;
    const generation = typeof meta.raw_generation === 'number' ? meta.raw_generation : 0;
    if (rawFileGuards(meta).some(key => {
      const guard = byId.get(key);
      return guard?.uid === uid && guard.epoch > generation;
    })) return false;
    if (meta.source_id && meta.legacy_mixed !== true) return true;
    return !legacyFileMemory(meta) || !byId.get('legacy')?.suppressMixed;
  });
}
