import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

export type RealtimeConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'revoked';

export interface CollaboratorPresence {
  userId: string;
  fullName: string;
  usn: string;
  isEditing: boolean;
  joinedAt: string;
  lastActiveAt: string;
}

export interface NoteRealtimeCallbacks {
  onYjsUpdate: (updateBase64: string, senderId: string) => void;
  onSyncStep1: (stateVectorBase64: string, senderId: string) => void;
  onSyncStep2: (updateBase64: string, senderId: string, targetId?: string) => void;
  onPresenceChange: (peers: CollaboratorPresence[]) => void;
  onStatusChange: (status: RealtimeConnectionStatus) => void;
  onAccessRevoked: () => void;
}

export interface NoteRealtimeSession {
  sendYjsUpdate: (updateBase64: string) => void;
  sendSyncStep1: (stateVectorBase64: string) => void;
  sendSyncStep2: (updateBase64: string, targetId: string) => void;
  updateEditingState: (isEditing: boolean) => void;
  disconnect: () => void;
}

/**
 * Subscribe to a note-scoped private Supabase Realtime Broadcast + Presence channel.
 * Channel topic: `note:<noteId>` (authorized via `realtime.messages` RLS).
 */
export async function joinCollaborativeNoteChannel(
  noteId: string,
  currentUser: { userId: string; fullName: string; usn: string },
  callbacks: NoteRealtimeCallbacks
): Promise<NoteRealtimeSession> {
  let isDisposed = false;
  let currentIsEditing = false;
  const joinedAt = new Date().toISOString();

  callbacks.onStatusChange('connecting');

  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) {
      await supabase.realtime.setAuth(session.access_token);
    } else {
      await supabase.realtime.setAuth();
    }
  } catch (err) {
    console.warn('[noteRealtimeService] Failed to refresh realtime auth token:', err);
  }

  const channelTopic = `note:${noteId}`;
  // Remove stale duplicate channel if any exists for the same topic
  const existingChannel = supabase
    .getChannels()
    .find((ch) => ch.topic === `realtime:${channelTopic}` || ch.topic === channelTopic);
  if (existingChannel) {
    try {
      await supabase.removeChannel(existingChannel);
    } catch {
      // ignore cleanup error
    }
  }

  const channel: RealtimeChannel = supabase.channel(channelTopic, {
    config: {
      private: true,
      broadcast: { self: false },
      presence: { key: currentUser.userId }
    }
  });

  const buildPresenceList = (): CollaboratorPresence[] => {
    const state = channel.presenceState<CollaboratorPresence>();
    const map = new Map<string, CollaboratorPresence>();

    Object.entries(state).forEach(([key, entries]) => {
      if (!Array.isArray(entries) || entries.length === 0) return;
      // Pick the most recent presence entry per user
      const latest = entries[entries.length - 1];
      const uid = latest?.userId || key;
      const existing = map.get(uid);
      if (!existing || (latest.lastActiveAt || '') > (existing.lastActiveAt || '')) {
        map.set(uid, {
          userId: uid,
          fullName: latest.fullName || 'Student',
          usn: latest.usn || '',
          isEditing: Boolean(latest.isEditing),
          joinedAt: latest.joinedAt || joinedAt,
          lastActiveAt: latest.lastActiveAt || joinedAt
        });
      }
    });

    return Array.from(map.values());
  };

  const trackCurrentPresence = (isEditing: boolean) => {
    if (isDisposed) return;
    currentIsEditing = isEditing;
    const payload: CollaboratorPresence = {
      userId: currentUser.userId,
      fullName: currentUser.fullName,
      usn: currentUser.usn,
      isEditing,
      joinedAt,
      lastActiveAt: new Date().toISOString()
    };
    channel.track(payload).catch((err) => {
      console.warn('[noteRealtimeService] Presence track failed:', err);
    });
  };

  channel
    .on('broadcast', { event: 'yjs-update' }, ({ payload }) => {
      if (isDisposed || !payload?.update || payload.senderId === currentUser.userId) return;
      callbacks.onYjsUpdate(payload.update, payload.senderId);
    })
    .on('broadcast', { event: 'sync-step-1' }, ({ payload }) => {
      if (isDisposed || !payload?.stateVector || payload.senderId === currentUser.userId) return;
      callbacks.onSyncStep1(payload.stateVector, payload.senderId);
    })
    .on('broadcast', { event: 'sync-step-2' }, ({ payload }) => {
      if (isDisposed || !payload?.update || payload.senderId === currentUser.userId) return;
      if (payload.targetId && payload.targetId !== currentUser.userId) return;
      callbacks.onSyncStep2(payload.update, payload.senderId, payload.targetId);
    })
    .on('broadcast', { event: 'access-revoked' }, ({ payload }) => {
      if (isDisposed) return;
      if (payload?.targetUserId === currentUser.userId && payload?.noteId === noteId) {
        isDisposed = true;
        callbacks.onStatusChange('revoked');
        callbacks.onAccessRevoked();
        supabase.removeChannel(channel).catch(() => {});
      }
    })
    .on('presence', { event: 'sync' }, () => {
      if (isDisposed) return;
      callbacks.onPresenceChange(buildPresenceList());
    })
    .on('presence', { event: 'join' }, () => {
      if (isDisposed) return;
      callbacks.onPresenceChange(buildPresenceList());
    })
    .on('presence', { event: 'leave' }, () => {
      if (isDisposed) return;
      callbacks.onPresenceChange(buildPresenceList());
    })
    .subscribe((status, err) => {
      if (isDisposed) return;

      if (status === 'SUBSCRIBED') {
        callbacks.onStatusChange('connected');
        trackCurrentPresence(currentIsEditing);
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        console.warn(`[noteRealtimeService] Channel ${channelTopic} status: ${status}`, err);
        callbacks.onStatusChange('reconnecting');
      } else if (status === 'CLOSED') {
        callbacks.onStatusChange('reconnecting');
      }
    });

  return {
    sendYjsUpdate: (updateBase64: string) => {
      if (isDisposed) return;
      channel.send({
        type: 'broadcast',
        event: 'yjs-update',
        payload: {
          update: updateBase64,
          senderId: currentUser.userId
        }
      }).catch((err) => {
        console.warn('[noteRealtimeService] Failed to send yjs-update:', err);
      });
    },
    sendSyncStep1: (stateVectorBase64: string) => {
      if (isDisposed) return;
      channel.send({
        type: 'broadcast',
        event: 'sync-step-1',
        payload: {
          stateVector: stateVectorBase64,
          senderId: currentUser.userId
        }
      }).catch((err) => {
        console.warn('[noteRealtimeService] Failed to send sync-step-1:', err);
      });
    },
    sendSyncStep2: (updateBase64: string, targetId: string) => {
      if (isDisposed) return;
      channel.send({
        type: 'broadcast',
        event: 'sync-step-2',
        payload: {
          update: updateBase64,
          senderId: currentUser.userId,
          targetId
        }
      }).catch((err) => {
        console.warn('[noteRealtimeService] Failed to send sync-step-2:', err);
      });
    },
    updateEditingState: (isEditing: boolean) => {
      if (isDisposed || currentIsEditing === isEditing) return;
      trackCurrentPresence(isEditing);
    },
    disconnect: () => {
      if (isDisposed) return;
      isDisposed = true;
      channel.untrack().catch(() => {});
      supabase.removeChannel(channel).catch(() => {});
    }
  };
}

/**
 * Notify an active collaborative channel that a specific recipient's access was revoked.
 * Server-side DB revocation + RLS already blocks all DB reads/writes and future channel joins;
 * this provides instant client disconnect in <100ms.
 */
export async function broadcastAccessRevoked(noteId: string, targetUserId: string): Promise<void> {
  const channelTopic = `note:${noteId}`;
  const existingChannel = supabase
    .getChannels()
    .find((ch) => ch.topic === `realtime:${channelTopic}` || ch.topic === channelTopic);

  if (existingChannel) {
    try {
      await existingChannel.send({
        type: 'broadcast',
        event: 'access-revoked',
        payload: { noteId, targetUserId }
      });
      return;
    } catch {
      // fall through
    }
  }

  try {
    const tempChannel = supabase.channel(channelTopic, {
      config: { private: true, broadcast: { self: false } }
    });
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => resolve(), 1500);
      tempChannel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          clearTimeout(timeout);
          try {
            await tempChannel.send({
              type: 'broadcast',
              event: 'access-revoked',
              payload: { noteId, targetUserId }
            });
          } finally {
            await supabase.removeChannel(tempChannel);
            resolve();
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          clearTimeout(timeout);
          await supabase.removeChannel(tempChannel);
          resolve();
        }
      });
    });
  } catch {
    // Non-fatal: postgres_changes + RLS still enforces revocation immediately on DB
  }
}

/**
 * Subscribe to real-time share table events scoped to the authenticated user.
 * Triggers immediate updates when a note is shared with the user or revoked by an owner.
 */
export function subscribeToUserNoteShares(
  userId: string,
  callbacks: {
    onShareGrantedOrUpdated: () => void;
    onShareRevoked: (noteId: string, shareId: string) => void;
  }
): () => void {
  if (!userId) return () => {};

  const channel = supabase
    .channel(`user_note_shares:${userId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'student_note_shares',
        filter: `shared_with_id=eq.${userId}`
      },
      (payload: any) => {
        if (
          (payload?.eventType === 'UPDATE' && payload?.new?.status === 'REVOKED') ||
          payload?.eventType === 'DELETE'
        ) {
          const noteId = payload?.new?.note_id || payload?.old?.note_id;
          const shareId = payload?.new?.id || payload?.old?.id;
          if (noteId) {
            callbacks.onShareRevoked(noteId, shareId || '');
          }
        } else {
          callbacks.onShareGrantedOrUpdated();
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'student_note_shares',
        filter: `owner_id=eq.${userId}`
      },
      () => {
        callbacks.onShareGrantedOrUpdated();
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel).catch(() => {});
  };
}

