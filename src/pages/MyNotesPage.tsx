import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import * as Y from 'yjs';
import { AppShell } from '../components/AppShell';
import {
  Plus,
  Search,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowLeft,
  Clock,
  Notebook,
  RefreshCw,
  X,
  Share2,
  Users,
  UserMinus,
  Wifi,
  WifiOff,
  PencilLine,
  ShieldCheck
} from 'lucide-react';
import {
  getStudentNotes,
  createStudentNote,
  updateStudentNote,
  deleteStudentNote,
  filterNotes,
  getSharedWithMeNotes,
  getSharedByMeNotes,
  getNoteCollaborators,
  getAccessibleNoteById,
  saveCollaborativeNote,
  revokeNoteShare,
  type Note,
  type SharedWithMeNote,
  type NoteShareRecord,
  type NoteCollaborator
} from '../services/noteService';
import {
  joinCollaborativeNoteChannel,
  broadcastAccessRevoked,
  subscribeToUserNoteShares,
  type CollaboratorPresence,
  type NoteRealtimeSession,
  type RealtimeConnectionStatus
} from '../services/noteRealtimeService';
import {
  createCollaborativeYDoc,
  applyMinimalTextDiff,
  encodeYDocState,
  encodeYDocStateVector,
  encodeYDocDiff,
  applyRemoteYDocUpdate,
  readYDocFields,
  captureRelativeSelection,
  restoreRelativeSelection,
  uint8ToBase64,
  YJS_LOCAL_ORIGIN,
  YJS_REMOTE_ORIGIN,
  YJS_DB_ORIGIN
} from '../utils/collaborativeNoteYjs';
import { useAuth } from '../app/context/AuthContext';
import { ShareNoteModal } from '../components/ShareNoteModal';
import { EmptyState } from '../components/EmptyState';
import { LoadingState } from '../components/LoadingState';

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';
type NotesTab = 'my' | 'shared-with-me' | 'shared-by-me';

export const MyNotesPage: React.FC = () => {
  const { user, profile } = useAuth();

  const [activeTab, setActiveTab] = useState<NotesTab>('my');
  const [notes, setNotes] = useState<Note[]>([]);
  const [sharedWithMeNotes, setSharedWithMeNotes] = useState<SharedWithMeNote[]>([]);
  const [sharedByMeRecords, setSharedByMeRecords] = useState<NoteShareRecord[]>([]);

  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [activeNoteSource, setActiveNoteSource] = useState<'owned' | 'shared'>('owned');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [noticeBanner, setNoticeBanner] = useState<{ type: 'info' | 'error' | 'success'; text: string } | null>(null);

  // Active note editor state
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [saveErrorMsg, setSaveErrorMsg] = useState<string | null>(null);

  // Collaborative Realtime state
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeConnectionStatus>('idle');
  const [onlinePeers, setOnlinePeers] = useState<CollaboratorPresence[]>([]);
  const [collaborators, setCollaborators] = useState<NoteCollaborator[]>([]);

  // Modals
  const [noteToDelete, setNoteToDelete] = useState<Note | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [noteToShare, setNoteToShare] = useState<Note | null>(null);
  const [shareToRevoke, setShareToRevoke] = useState<NoteShareRecord | null>(null);
  const [isRevoking, setIsRevoking] = useState(false);

  // Mobile navigation state
  const [mobileView, setMobileView] = useState<'list' | 'editor'>('list');

  // Refs for debounced save, Yjs document, Realtime session, and cursor preservation
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingPresenceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ydocRef = useRef<Y.Doc | null>(null);
  const realtimeSessionRef = useRef<NoteRealtimeSession | null>(null);
  const activeVersionRef = useRef<number>(1);
  const activeNoteIdRef = useRef<string | null>(null);
  const isCollaborativeRef = useRef<boolean>(false);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const contentTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const latestEditRef = useRef<{ title: string; content: string; noteId: string | null }>({
    title: '',
    content: '',
    noteId: null
  });

  latestEditRef.current = {
    title: editTitle,
    content: editContent,
    noteId: activeNoteId
  };

  // Map of noteId -> active share records owned by current user
  const activeSharesByNoteId = useMemo(() => {
    const map = new Map<string, NoteShareRecord[]>();
    sharedByMeRecords.forEach((share) => {
      if (share.status !== 'ACTIVE') return;
      const list = map.get(share.note_id) || [];
      list.push(share);
      map.set(share.note_id, list);
    });
    return map;
  }, [sharedByMeRecords]);

  // Resolve currently active note object from owned or shared-with-me lists
  const activeOwnedNote = useMemo(
    () => notes.find((n) => n.id === activeNoteId) || null,
    [notes, activeNoteId]
  );
  const activeSharedNote = useMemo(
    () => sharedWithMeNotes.find((n) => n.id === activeNoteId) || null,
    [sharedWithMeNotes, activeNoteId]
  );
  const activeNote: Note | SharedWithMeNote | null =
    activeNoteSource === 'shared' ? activeSharedNote : activeOwnedNote || activeSharedNote;

  const isOwnedActiveNote = Boolean(
    activeNote && user?.id && activeNote.student_id === user.id
  );
  const isCollaborativeNote = Boolean(
    activeNote &&
      (activeNoteSource === 'shared' ||
        (activeSharesByNoteId.get(activeNote.id)?.length ?? 0) > 0)
  );
  const canEditActiveNote = Boolean(
    activeNote &&
      (isOwnedActiveNote ||
        (activeSharedNote && activeSharedNote.permission === 'EDIT'))
  );

  // Load all note lists
  const loadAllNotes = useCallback(async (selectFirst = true) => {
    setLoading(true);
    setLoadError(null);
    try {
      const [ownedData, sharedWithMeData, sharedByMeData] = await Promise.all([
        getStudentNotes(),
        getSharedWithMeNotes().catch((err) => {
          console.warn('[MyNotesPage] Shared-with-me fetch fallback:', err);
          return [] as SharedWithMeNote[];
        }),
        getSharedByMeNotes().catch((err) => {
          console.warn('[MyNotesPage] Shared-by-me fetch fallback:', err);
          return [] as NoteShareRecord[];
        })
      ]);

      setNotes(ownedData);
      setSharedWithMeNotes(sharedWithMeData);
      setSharedByMeRecords(sharedByMeData);

      if (selectFirst) {
        if (ownedData.length > 0) {
          const first = ownedData[0];
          setActiveNoteId(first.id);
          setActiveNoteSource('owned');
          setEditTitle(first.title);
          setEditContent(first.content);
          setSaveStatus('idle');
          setLastSavedAt(new Date(first.updated_at));
        } else if (sharedWithMeData.length > 0) {
          const firstShared = sharedWithMeData[0];
          setActiveTab('shared-with-me');
          setActiveNoteId(firstShared.id);
          setActiveNoteSource('shared');
          setEditTitle(firstShared.title);
          setEditContent(firstShared.content);
          setSaveStatus('idle');
          setLastSavedAt(new Date(firstShared.updated_at));
        } else {
          setActiveNoteId(null);
          setEditTitle('');
          setEditContent('');
        }
      }
    } catch (err: any) {
      console.error('[MyNotesPage] Failed to load notes:', err);
      setLoadError(err.message || 'Unable to load notes. Please check your connection.');
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshShareLists = useCallback(async () => {
    try {
      const [sharedWithMeData, sharedByMeData] = await Promise.all([
        getSharedWithMeNotes(),
        getSharedByMeNotes()
      ]);
      setSharedWithMeNotes(sharedWithMeData);
      setSharedByMeRecords(sharedByMeData);
    } catch (err) {
      console.warn('[MyNotesPage] Refresh share lists failed:', err);
    }
  }, []);

  useEffect(() => {
    loadAllNotes(true);
  }, [loadAllNotes]);

  // Tear down active Realtime + Yjs session
  const teardownCollaborationSession = useCallback(() => {
    if (typingPresenceTimeoutRef.current) {
      clearTimeout(typingPresenceTimeoutRef.current);
      typingPresenceTimeoutRef.current = null;
    }
    if (realtimeSessionRef.current) {
      realtimeSessionRef.current.disconnect();
      realtimeSessionRef.current = null;
    }
    if (ydocRef.current) {
      ydocRef.current.destroy();
      ydocRef.current = null;
    }
    setOnlinePeers([]);
    setCollaborators([]);
    setRealtimeStatus('idle');
  }, []);

  // Handle immediate revocation when recipient loses access
  const handleRevokedAccess = useCallback(
    (revokedNoteId: string) => {
      setSharedWithMeNotes((prev) => prev.filter((n) => n.id !== revokedNoteId));

      if (activeNoteIdRef.current === revokedNoteId) {
        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current);
          saveTimeoutRef.current = null;
        }
        teardownCollaborationSession();
        setActiveNoteId(null);
        setEditTitle('');
        setEditContent('');
        setSaveStatus('idle');
        setMobileView('list');
      }

      setNoticeBanner({
        type: 'error',
        text: 'Your access to a shared note was revoked by its owner.'
      });
    },
    [teardownCollaborationSession]
  );

  // User-level Realtime subscription for incoming shares and immediate revocations
  useEffect(() => {
    if (!user?.id) return;
    const unsubscribe = subscribeToUserNoteShares(user.id, {
      onShareGrantedOrUpdated: () => {
        refreshShareLists();
      },
      onShareRevoked: (revokedNoteId) => {
        handleRevokedAccess(revokedNoteId);
      }
    });
    return () => unsubscribe();
  }, [user?.id, refreshShareLists, handleRevokedAccess]);

  // Persist collaborative note via Yjs + optimistic version conflict recovery
  const persistCollaborativeNote = useCallback(
    async (noteId: string, retryCount = 0): Promise<void> => {
      const ydoc = ydocRef.current;
      if (!ydoc || activeNoteIdRef.current !== noteId) return;

      const { title, content } = readYDocFields(ydoc);
      const yjsState = encodeYDocState(ydoc);

      try {
        setSaveStatus('saving');
        setSaveErrorMsg(null);

        const result = await saveCollaborativeNote(noteId, {
          title,
          content,
          yjs_state: yjsState,
          expected_version: activeVersionRef.current
        });

        if (result.conflict && result.note) {
          // Merge remote DB state into local Y.Doc via CRDT so neither user's edits are lost
          if (result.note.yjs_state) {
            applyRemoteYDocUpdate(ydoc, result.note.yjs_state, YJS_DB_ORIGIN);
          } else {
            const serverSeed = createCollaborativeYDoc(result.note.title, result.note.content, null);
            applyRemoteYDocUpdate(ydoc, encodeYDocState(serverSeed), YJS_DB_ORIGIN);
            serverSeed.destroy();
          }
          activeVersionRef.current = result.note.version ?? activeVersionRef.current + 1;

          if (retryCount < 2) {
            await persistCollaborativeNote(noteId, retryCount + 1);
          }
          return;
        }

        if (result.note) {
          activeVersionRef.current = result.note.version ?? activeVersionRef.current + 1;
          setNotes((prev) =>
            prev.map((n) => (n.id === noteId ? { ...n, ...result.note } : n))
          );
          setSharedWithMeNotes((prev) =>
            prev.map((n) => (n.id === noteId ? { ...n, ...result.note } : n))
          );
          setSharedByMeRecords((prev) =>
            prev.map((s) =>
              s.note_id === noteId
                ? {
                    ...s,
                    note_title: result.note.title,
                    note_content: result.note.content,
                    note_updated_at: result.note.updated_at
                  }
                : s
            )
          );
        }

        setSaveStatus('saved');
        setLastSavedAt(new Date());
      } catch (err: any) {
        const msg = String(err?.message || '');
        if (msg.toLowerCase().includes('access denied') || msg.toLowerCase().includes('permission')) {
          handleRevokedAccess(noteId);
          return;
        }
        console.error('[MyNotesPage] Collaborative save failed:', err);
        setSaveStatus('error');
        setSaveErrorMsg(err.message || 'Save failed. Click retry.');
      }
    },
    [handleRevokedAccess]
  );

  // Sync Y.Doc + Realtime Broadcast + Presence whenever active collaborative note changes
  useEffect(() => {
    activeNoteIdRef.current = activeNoteId;
    isCollaborativeRef.current = isCollaborativeNote;

    if (!activeNoteId || !isCollaborativeNote || !user?.id) {
      teardownCollaborationSession();
      return;
    }

    let isCancelled = false;

    const setupCollaboration = async () => {
      teardownCollaborationSession();

      // Load fresh authoritative note and collaborators from DB
      const [freshNote, collabList] = await Promise.all([
        getAccessibleNoteById(activeNoteId).catch(() => null),
        getNoteCollaborators(activeNoteId).catch(() => [] as NoteCollaborator[])
      ]);

      if (isCancelled) return;

      if (!freshNote) {
        // Note no longer accessible (likely revoked)
        if (activeNoteSource === 'shared') {
          handleRevokedAccess(activeNoteId);
        }
        return;
      }

      setCollaborators(collabList);
      activeVersionRef.current = freshNote.version ?? 1;

      const ydoc = createCollaborativeYDoc(freshNote.title, freshNote.content, freshNote.yjs_state);
      ydocRef.current = ydoc;

      const initialFields = readYDocFields(ydoc);
      setEditTitle(initialFields.title);
      setEditContent(initialFields.content);
      setLastSavedAt(new Date(freshNote.updated_at));

      const yTitle = ydoc.getText('title');
      const yContent = ydoc.getText('content');

      const handleDocUpdate = (update: Uint8Array, origin: unknown) => {
        if (isCancelled) return;

        if (origin === YJS_LOCAL_ORIGIN) {
          // 1. Broadcast binary CRDT delta immediately to peers
          realtimeSessionRef.current?.sendYjsUpdate(uint8ToBase64(update));

          // 2. Schedule debounced DB persistence
          setSaveStatus('saving');
          setSaveErrorMsg(null);
          if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
          saveTimeoutRef.current = setTimeout(() => {
            persistCollaborativeNote(activeNoteId);
          }, 550);
          return;
        }

        if (origin === YJS_REMOTE_ORIGIN || origin === YJS_DB_ORIGIN) {
          // Preserve cursor/selection in active inputs while merging remote edits
          const titleEl = titleInputRef.current;
          const contentEl = contentTextareaRef.current;
          const isTitleFocused = typeof document !== 'undefined' && document.activeElement === titleEl;
          const isContentFocused = typeof document !== 'undefined' && document.activeElement === contentEl;

          const relTitleSel = isTitleFocused && titleEl
            ? captureRelativeSelection(yTitle, titleEl.selectionStart, titleEl.selectionEnd)
            : null;
          const relContentSel = isContentFocused && contentEl
            ? captureRelativeSelection(yContent, contentEl.selectionStart, contentEl.selectionEnd)
            : null;

          const nextFields = readYDocFields(ydoc);
          setEditTitle(nextFields.title);
          setEditContent(nextFields.content);

          setNotes((prev) =>
            prev.map((n) =>
              n.id === activeNoteId
                ? { ...n, title: nextFields.title, content: nextFields.content }
                : n
            )
          );
          setSharedWithMeNotes((prev) =>
            prev.map((n) =>
              n.id === activeNoteId
                ? { ...n, title: nextFields.title, content: nextFields.content }
                : n
            )
          );

          if (typeof requestAnimationFrame !== 'undefined') {
            requestAnimationFrame(() => {
              if (relTitleSel && titleInputRef.current && document.activeElement === titleInputRef.current) {
                const pos = restoreRelativeSelection(ydoc, relTitleSel);
                if (pos) titleInputRef.current.setSelectionRange(pos.start, pos.end);
              }
              if (relContentSel && contentTextareaRef.current && document.activeElement === contentTextareaRef.current) {
                const pos = restoreRelativeSelection(ydoc, relContentSel);
                if (pos) contentTextareaRef.current.setSelectionRange(pos.start, pos.end);
              }
            });
          }
        }
      };

      ydoc.on('update', handleDocUpdate);

      let wasReconnecting = false;
      const session = await joinCollaborativeNoteChannel(
        activeNoteId,
        {
          userId: user.id,
          fullName: profile?.full_name?.trim() || 'Student',
          usn: profile?.usn_or_employee_id?.trim().toUpperCase() || ''
        },
        {
          onYjsUpdate: (updateBase64) => {
            if (!isCancelled) {
              applyRemoteYDocUpdate(ydoc, updateBase64, YJS_REMOTE_ORIGIN);
            }
          },
          onSyncStep1: (remoteSvBase64, senderId) => {
            if (!isCancelled) {
              const diffBase64 = encodeYDocDiff(ydoc, remoteSvBase64);
              realtimeSessionRef.current?.sendSyncStep2(diffBase64, senderId);
            }
          },
          onSyncStep2: (updateBase64) => {
            if (!isCancelled) {
              applyRemoteYDocUpdate(ydoc, updateBase64, YJS_REMOTE_ORIGIN);
            }
          },
          onPresenceChange: (peers) => {
            if (!isCancelled) setOnlinePeers(peers);
          },
          onStatusChange: async (status) => {
            if (isCancelled) return;
            setRealtimeStatus(status);

            if (status === 'reconnecting') {
              wasReconnecting = true;
            } else if (status === 'connected') {
              // Reconcile state with DB & peers on initial join or reconnect
              if (wasReconnecting) {
                wasReconnecting = false;
                const latest = await getAccessibleNoteById(activeNoteId).catch(() => null);
                if (!latest) {
                  handleRevokedAccess(activeNoteId);
                  return;
                }
                if (latest.yjs_state) {
                  applyRemoteYDocUpdate(ydoc, latest.yjs_state, YJS_DB_ORIGIN);
                }
                activeVersionRef.current = latest.version ?? activeVersionRef.current;
              }
              realtimeSessionRef.current?.sendSyncStep1(encodeYDocStateVector(ydoc));
            }
          },
          onAccessRevoked: () => {
            if (!isCancelled) {
              handleRevokedAccess(activeNoteId);
            }
          }
        }
      );

      if (isCancelled) {
        session.disconnect();
        ydoc.off('update', handleDocUpdate);
        ydoc.destroy();
        return;
      }

      realtimeSessionRef.current = session;
    };

    setupCollaboration();

    return () => {
      isCancelled = true;
      teardownCollaborationSession();
    };
  }, [
    activeNoteId,
    isCollaborativeNote,
    activeNoteSource,
    user?.id,
    profile?.full_name,
    profile?.usn_or_employee_id,
    teardownCollaborationSession,
    persistCollaborativeNote,
    handleRevokedAccess
  ]);

  // Synchronous flush of pending changes before switching notes or creating a new one
  const flushPendingSave = async () => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }

    const { noteId, title, content } = latestEditRef.current;
    if (!noteId) return;

    if (isCollaborativeRef.current && ydocRef.current) {
      await persistCollaborativeNote(noteId);
      return;
    }

    const currentNote = notes.find((n) => n.id === noteId);
    if (currentNote && (currentNote.title !== title || currentNote.content !== content)) {
      try {
        setSaveStatus('saving');
        const updated = await updateStudentNote(noteId, { title, content });
        setNotes((prev) =>
          prev.map((n) => (n.id === noteId ? updated : n))
        );
        setSaveStatus('saved');
        setLastSavedAt(new Date());
      } catch (err: any) {
        console.error('[MyNotesPage] Flush save failed:', err);
        setSaveStatus('error');
        setSaveErrorMsg(err.message || 'Failed to save');
      }
    }
  };

  // Switch to another note
  const handleSelectNote = async (note: Note, source: 'owned' | 'shared') => {
    if (note.id === activeNoteId) {
      setMobileView('editor');
      return;
    }

    await flushPendingSave();

    setActiveNoteId(note.id);
    setActiveNoteSource(source);
    setEditTitle(note.title);
    setEditContent(note.content);
    setSaveStatus('idle');
    setSaveErrorMsg(null);
    setLastSavedAt(new Date(note.updated_at));
    setMobileView('editor');
  };

  // Open Share Modal after flushing any pending private edits so collaborator sees latest text
  const handleOpenShareModal = async (note: Note) => {
    if (note.id === activeNoteId) {
      await flushPendingSave();
    }
    setNoteToShare(note);
  };

  // Create a new private note
  const handleCreateNote = async () => {
    await flushPendingSave();

    try {
      setSaveStatus('saving');
      const newNote = await createStudentNote({
        title: 'Untitled Note',
        content: ''
      });

      setActiveTab('my');
      setNotes((prev) => [newNote, ...prev]);
      setActiveNoteId(newNote.id);
      setActiveNoteSource('owned');
      setEditTitle(newNote.title);
      setEditContent(newNote.content);
      setSaveStatus('saved');
      setLastSavedAt(new Date());
      setMobileView('editor');
    } catch (err: any) {
      console.error('[MyNotesPage] Create failed:', err);
      setNoticeBanner({ type: 'error', text: err.message || 'Unable to create note. Please try again.' });
      setSaveStatus('error');
    }
  };

  // Debounced autosave for private personal notes
  const triggerPrivateDebouncedSave = (newTitle: string, newContent: string) => {
    if (!activeNoteId) return;

    setSaveStatus('saving');
    setSaveErrorMsg(null);

    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    const targetId = activeNoteId;
    saveTimeoutRef.current = setTimeout(async () => {
      try {
        const updated = await updateStudentNote(targetId, {
          title: newTitle,
          content: newContent
        });

        setNotes((prev) => {
          const filtered = prev.filter((n) => n.id !== targetId);
          return [updated, ...filtered];
        });

        setSaveStatus('saved');
        setLastSavedAt(new Date());
      } catch (err: any) {
        console.error('[MyNotesPage] Autosave failed:', err);
        setSaveStatus('error');
        setSaveErrorMsg(err.message || 'Save failed. Click retry.');
      }
    }, 600);
  };

  const pulseEditingPresence = () => {
    if (!realtimeSessionRef.current) return;
    realtimeSessionRef.current.updateEditingState(true);
    if (typingPresenceTimeoutRef.current) {
      clearTimeout(typingPresenceTimeoutRef.current);
    }
    typingPresenceTimeoutRef.current = setTimeout(() => {
      realtimeSessionRef.current?.updateEditingState(false);
    }, 1800);
  };

  // Title change handler
  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!canEditActiveNote) return;
    const val = e.target.value;
    setEditTitle(val);

    if (isCollaborativeNote && ydocRef.current) {
      applyMinimalTextDiff(ydocRef.current, ydocRef.current.getText('title'), val, YJS_LOCAL_ORIGIN);
      pulseEditingPresence();
    } else {
      triggerPrivateDebouncedSave(val, editContent);
    }
  };

  // Content change handler
  const handleContentChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    if (!canEditActiveNote) return;
    const val = e.target.value;
    setEditContent(val);

    if (isCollaborativeNote && ydocRef.current) {
      applyMinimalTextDiff(ydocRef.current, ydocRef.current.getText('content'), val, YJS_LOCAL_ORIGIN);
      pulseEditingPresence();
    } else {
      triggerPrivateDebouncedSave(editTitle, val);
    }
  };

  // Delete note confirmation (owner only)
  const handleConfirmDelete = async () => {
    if (!noteToDelete) return;
    setIsDeleting(true);

    try {
      await deleteStudentNote(noteToDelete.id);

      const remaining = notes.filter((n) => n.id !== noteToDelete.id);
      setNotes(remaining);
      setSharedByMeRecords((prev) => prev.filter((s) => s.note_id !== noteToDelete.id));

      if (activeNoteId === noteToDelete.id) {
        teardownCollaborationSession();
        if (remaining.length > 0) {
          const next = remaining[0];
          setActiveNoteId(next.id);
          setActiveNoteSource('owned');
          setEditTitle(next.title);
          setEditContent(next.content);
          setSaveStatus('idle');
          setLastSavedAt(new Date(next.updated_at));
        } else {
          setActiveNoteId(null);
          setEditTitle('');
          setEditContent('');
          setSaveStatus('idle');
          setMobileView('list');
        }
      }

      setNoteToDelete(null);
    } catch (err: any) {
      console.error('[MyNotesPage] Delete failed:', err);
      setNoticeBanner({ type: 'error', text: err.message || 'Failed to delete note.' });
    } finally {
      setIsDeleting(false);
    }
  };

  // Revoke share confirmation (owner only)
  const handleConfirmRevoke = async () => {
    if (!shareToRevoke) return;
    setIsRevoking(true);

    try {
      await revokeNoteShare(shareToRevoke.share_id);
      await broadcastAccessRevoked(shareToRevoke.note_id, shareToRevoke.shared_with_id);

      setSharedByMeRecords((prev) =>
        prev.filter((s) => s.share_id !== shareToRevoke.share_id)
      );
      if (activeNoteId === shareToRevoke.note_id) {
        const updatedCollabs = await getNoteCollaborators(shareToRevoke.note_id).catch(() => []);
        setCollaborators(updatedCollabs);
      }
      setNoticeBanner({
        type: 'success',
        text: `Revoked access for ${shareToRevoke.recipient_name} (${shareToRevoke.recipient_usn}).`
      });
      setShareToRevoke(null);
    } catch (err: any) {
      console.error('[MyNotesPage] Revoke failed:', err);
      setNoticeBanner({ type: 'error', text: err.message || 'Failed to revoke access.' });
    } finally {
      setIsRevoking(false);
    }
  };

  // Manual retry save handler
  const handleRetrySave = () => {
    if (isCollaborativeNote && activeNoteId) {
      persistCollaborativeNote(activeNoteId);
    } else {
      triggerPrivateDebouncedSave(editTitle, editContent);
    }
  };

  // Filtered lists per tab
  const filteredMyNotes = filterNotes(notes, searchQuery);
  const filteredSharedWithMe = filterNotes(sharedWithMeNotes, searchQuery);
  const filteredSharedByMe = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sharedByMeRecords;
    return sharedByMeRecords.filter((s) => {
      return (
        (s.note_title || '').toLowerCase().includes(q) ||
        (s.note_content || '').toLowerCase().includes(q) ||
        (s.recipient_name || '').toLowerCase().includes(q) ||
        (s.recipient_usn || '').toLowerCase().includes(q)
      );
    });
  }, [sharedByMeRecords, searchQuery]);

  // Format relative timestamp
  const formatTime = (dateStr?: string | Date | null) => {
    if (!dateStr) return '';
    const date = typeof dateStr === 'string' ? new Date(dateStr) : dateStr;
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffSec = Math.floor(diffMs / 1000);
    const diffMin = Math.floor(diffSec / 60);
    const diffHour = Math.floor(diffMin / 60);
    const diffDay = Math.floor(diffHour / 24);

    if (diffSec < 30) return 'Just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    if (diffHour < 24) return `${diffHour}h ago`;
    if (diffDay === 1) return 'Yesterday';
    if (diffDay < 7) return `${diffDay}d ago`;
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  };

  const wordCount = editContent.trim() ? editContent.trim().split(/\s+/).length : 0;
  const charCount = editContent.length;

  const remoteOnlinePeers = onlinePeers.filter((p) => p.userId !== user?.id);
  const activeTypingPeers = remoteOnlinePeers.filter((p) => p.isEditing);

  const showTopEmptyState =
    !loading &&
    activeTab === 'my' &&
    notes.length === 0 &&
    sharedWithMeNotes.length === 0 &&
    sharedByMeRecords.length === 0;

  return (
    <AppShell>
      <div className="notes-page-container" style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 120px)', gap: '0.85rem' }}>

        {/* Top Header Bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <h1 className="font-display" style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--brand-black)', margin: 0 }}>
              My Notes
            </h1>
            <p style={{ fontSize: '0.875rem', color: 'var(--brand-dark-grey)', marginTop: '0.2rem', margin: 0 }}>
              Personal study notes and real-time collaborative notes shared by USN.
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <button
              onClick={handleCreateNote}
              className="btn btn-primary"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.5rem',
                padding: '0.5rem 1rem',
                fontSize: '0.875rem',
                fontWeight: 600,
                borderRadius: '8px'
              }}
            >
              <Plus size={16} />
              <span>New Note</span>
            </button>
          </div>
        </div>

        {/* Section Tabs: My Notes | Shared with Me | Shared by Me */}
        <div
          role="tablist"
          aria-label="Notes sections"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            flexWrap: 'wrap',
            borderBottom: '1px solid #e2e8f0',
            paddingBottom: '0.5rem'
          }}
        >
          {[
            { id: 'my' as const, label: 'My Notes', count: notes.length },
            { id: 'shared-with-me' as const, label: 'Shared with Me', count: sharedWithMeNotes.length },
            { id: 'shared-by-me' as const, label: 'Shared by Me', count: sharedByMeRecords.length }
          ].map((tab) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={isSelected}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setMobileView('list');
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  padding: '0.45rem 0.9rem',
                  borderRadius: '8px',
                  border: isSelected ? '1px solid rgba(255, 79, 24, 0.35)' : '1px solid transparent',
                  backgroundColor: isSelected ? 'rgba(255, 79, 24, 0.08)' : '#ffffff',
                  color: isSelected ? 'var(--brand-orange)' : 'var(--brand-dark-grey)',
                  fontWeight: isSelected ? 600 : 500,
                  fontSize: '0.85rem',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease'
                }}
              >
                <span>{tab.label}</span>
                <span
                  style={{
                    fontSize: '0.72rem',
                    fontWeight: 600,
                    padding: '0.1rem 0.45rem',
                    borderRadius: '999px',
                    backgroundColor: isSelected ? 'var(--brand-orange)' : '#e2e8f0',
                    color: isSelected ? '#ffffff' : 'var(--brand-black)'
                  }}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Notice Banner (e.g., revocation / share success / errors) */}
        {noticeBanner && (
          <div
            role="status"
            style={{
              padding: '0.65rem 1rem',
              borderRadius: '8px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.75rem',
              fontSize: '0.85rem',
              backgroundColor:
                noticeBanner.type === 'error'
                  ? 'var(--color-error-bg)'
                  : noticeBanner.type === 'success'
                    ? 'var(--color-success-bg)'
                    : '#eff6ff',
              border:
                noticeBanner.type === 'error'
                  ? '1px solid #fecaca'
                  : noticeBanner.type === 'success'
                    ? '1px solid #a7f3d0'
                    : '1px solid #bfdbfe',
              color:
                noticeBanner.type === 'error'
                  ? '#b91c1c'
                  : noticeBanner.type === 'success'
                    ? '#065f46'
                    : '#1e40af'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              {noticeBanner.type === 'error' ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
              <span>{noticeBanner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setNoticeBanner(null)}
              aria-label="Dismiss message"
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: '0.15rem' }}
            >
              <X size={15} />
            </button>
          </div>
        )}

        {/* Load Error Banner */}
        {loadError && (
          <div style={{ padding: '0.75rem 1rem', backgroundColor: 'var(--color-error-bg)', border: '1px solid #fecaca', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--color-error)', fontSize: '0.875rem' }}>
              <AlertCircle size={18} />
              <span>{loadError}</span>
            </div>
            <button onClick={() => loadAllNotes(true)} className="btn btn-secondary" style={{ padding: '0.25rem 0.75rem', fontSize: '0.8rem' }}>
              <RefreshCw size={14} style={{ marginRight: '0.25rem' }} /> Retry
            </button>
          </div>
        )}

        {/* Main Content Pane */}
        {loading ? (
          <LoadingState message="Loading your personal and shared notes..." />
        ) : showTopEmptyState ? (
          <EmptyState
            icon={Notebook}
            title="No notes yet"
            description="Create your first study note to organize lecture summaries, revisions, and collaborate with classmates."
            actionLabel="Create First Note"
            onAction={handleCreateNote}
          />
        ) : (
          <div
            className="notes-layout"
            style={{
              display: 'grid',
              gridTemplateColumns: '340px 1fr',
              gap: '0',
              flex: 1,
              minHeight: 0,
              backgroundColor: '#ffffff',
              borderRadius: '12px',
              border: '1px solid rgba(226, 232, 240, 0.9)',
              boxShadow: 'var(--box-shadow-sm)',
              overflow: 'hidden'
            }}
          >
            {/* LEFT SIDEBAR: Search + Tabbed List */}
            <div
              className={`notes-sidebar-pane ${mobileView === 'editor' ? 'mobile-hidden' : ''}`}
              style={{
                display: 'flex',
                flexDirection: 'column',
                borderRight: '1px solid #e2e8f0',
                backgroundColor: '#f8fafc',
                overflow: 'hidden'
              }}
            >
              {/* Search Bar */}
              <div style={{ padding: '0.75rem', borderBottom: '1px solid #e2e8f0' }}>
                <div style={{ position: 'relative' }}>
                  <Search
                    size={16}
                    style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--brand-dark-grey)' }}
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      activeTab === 'shared-by-me'
                        ? 'Search shared notes or USN...'
                        : 'Search notes...'
                    }
                    style={{
                      width: '100%',
                      padding: '0.45rem 2rem 0.45rem 2.25rem',
                      fontSize: '0.85rem',
                      border: '1px solid #cbd5e1',
                      borderRadius: '6px',
                      backgroundColor: '#ffffff',
                      outline: 'none'
                    }}
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      style={{
                        position: 'absolute',
                        right: '0.5rem',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'transparent',
                        border: 'none',
                        cursor: 'pointer',
                        color: 'var(--brand-dark-grey)',
                        padding: '0.2rem'
                      }}
                      title="Clear search"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              </div>

              {/* Tab Content List */}
              <div style={{ flex: 1, overflowY: 'auto' }}>
                {/* TAB 1: MY NOTES */}
                {activeTab === 'my' && (
                  filteredMyNotes.length === 0 ? (
                    <div style={{ padding: '2rem 1.25rem', textAlign: 'center', color: 'var(--brand-dark-grey)', fontSize: '0.85rem' }}>
                      <Notebook size={32} style={{ opacity: 0.35, marginBottom: '0.5rem' }} />
                      <p style={{ margin: 0, fontWeight: 500 }}>
                        {searchQuery ? 'No matching notes found' : 'No personal notes yet'}
                      </p>
                      {searchQuery ? (
                        <button
                          onClick={() => setSearchQuery('')}
                          style={{ marginTop: '0.5rem', background: 'none', border: 'none', color: 'var(--brand-blue)', cursor: 'pointer', fontSize: '0.8rem', textDecoration: 'underline' }}
                        >
                          Clear search
                        </button>
                      ) : (
                        <button
                          onClick={handleCreateNote}
                          className="btn btn-secondary"
                          style={{ marginTop: '0.75rem', fontSize: '0.8rem', padding: '0.4rem 0.85rem' }}
                        >
                          Create First Note
                        </button>
                      )}
                    </div>
                  ) : (
                    filteredMyNotes.map((note) => {
                      const isSelected = note.id === activeNoteId;
                      const previewText = note.content.trim() ? note.content.slice(0, 80) : 'No additional text';
                      const noteShares = activeSharesByNoteId.get(note.id) || [];

                      return (
                        <div
                          key={note.id}
                          onClick={() => handleSelectNote(note, 'owned')}
                          style={{
                            padding: '0.85rem 0.9rem',
                            borderBottom: '1px solid #f1f5f9',
                            cursor: 'pointer',
                            backgroundColor: isSelected ? '#ffffff' : 'transparent',
                            borderLeft: isSelected ? '4px solid var(--brand-orange)' : '4px solid transparent',
                            transition: 'background-color 0.15s ease',
                            userSelect: 'none'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                            <span
                              style={{
                                fontWeight: isSelected ? 600 : 500,
                                fontSize: '0.9rem',
                                color: 'var(--brand-black)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              {note.title.trim() || 'Untitled Note'}
                            </span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0 }}>
                              <span style={{ fontSize: '0.72rem', color: 'var(--brand-dark-grey)' }}>
                                {formatTime(note.updated_at)}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenShareModal(note);
                                }}
                                title="Share Note"
                                aria-label={`Share ${note.title.trim() || 'Untitled Note'}`}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.2rem',
                                  padding: '0.2rem 0.45rem',
                                  borderRadius: '6px',
                                  border: '1px solid #e2e8f0',
                                  backgroundColor: noteShares.length > 0 ? '#eff6ff' : '#ffffff',
                                  color: noteShares.length > 0 ? 'var(--brand-blue)' : 'var(--brand-dark-grey)',
                                  fontSize: '0.7rem',
                                  fontWeight: 600,
                                  cursor: 'pointer'
                                }}
                              >
                                <Share2 size={12} />
                                <span>{noteShares.length > 0 ? noteShares.length : 'Share'}</span>
                              </button>
                            </div>
                          </div>

                          <p
                            style={{
                              fontSize: '0.8rem',
                              color: 'var(--brand-dark-grey)',
                              margin: '0.25rem 0 0 0',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {previewText}
                          </p>
                        </div>
                      );
                    })
                  )
                )}

                {/* TAB 2: SHARED WITH ME */}
                {activeTab === 'shared-with-me' && (
                  filteredSharedWithMe.length === 0 ? (
                    <div style={{ padding: '2rem 1.25rem', textAlign: 'center', color: 'var(--brand-dark-grey)', fontSize: '0.85rem' }}>
                      <Users size={32} style={{ opacity: 0.35, marginBottom: '0.5rem' }} />
                      <p style={{ margin: 0, fontWeight: 600, color: 'var(--brand-black)' }}>
                        {searchQuery ? 'No matching shared notes' : 'No notes shared with you yet'}
                      </p>
                      <p style={{ margin: '0.35rem 0 0 0', fontSize: '0.8rem', lineHeight: 1.45 }}>
                        When another student shares a note using your USN, it will appear here in real time.
                      </p>
                    </div>
                  ) : (
                    filteredSharedWithMe.map((note) => {
                      const isSelected = note.id === activeNoteId;
                      return (
                        <div
                          key={note.share_id}
                          onClick={() => handleSelectNote(note, 'shared')}
                          style={{
                            padding: '0.85rem 0.9rem',
                            borderBottom: '1px solid #f1f5f9',
                            cursor: 'pointer',
                            backgroundColor: isSelected ? '#ffffff' : 'transparent',
                            borderLeft: isSelected ? '4px solid var(--brand-blue)' : '4px solid transparent',
                            transition: 'background-color 0.15s ease',
                            userSelect: 'none'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                            <span
                              style={{
                                fontWeight: isSelected ? 600 : 500,
                                fontSize: '0.9rem',
                                color: 'var(--brand-black)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              {note.title.trim() || 'Untitled Note'}
                            </span>
                            <span style={{ fontSize: '0.72rem', color: 'var(--brand-dark-grey)', flexShrink: 0 }}>
                              {formatTime(note.updated_at)}
                            </span>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem', marginTop: '0.35rem', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '0.75rem', color: 'var(--brand-dark-grey)' }}>
                              Owner: <strong>{note.owner_name}</strong> ({note.owner_usn})
                            </span>
                            <span
                              style={{
                                fontSize: '0.68rem',
                                fontWeight: 600,
                                padding: '0.1rem 0.45rem',
                                borderRadius: '999px',
                                backgroundColor: '#ecfdf5',
                                color: '#047857',
                                border: '1px solid #a7f3d0'
                              }}
                            >
                              {note.permission === 'EDIT' ? 'Live Edit' : 'View Only'}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )
                )}

                {/* TAB 3: SHARED BY ME */}
                {activeTab === 'shared-by-me' && (
                  filteredSharedByMe.length === 0 ? (
                    <div style={{ padding: '2rem 1.25rem', textAlign: 'center', color: 'var(--brand-dark-grey)', fontSize: '0.85rem' }}>
                      <Share2 size={32} style={{ opacity: 0.35, marginBottom: '0.5rem' }} />
                      <p style={{ margin: 0, fontWeight: 600, color: 'var(--brand-black)' }}>
                        {searchQuery ? 'No matching shared records' : 'You have not shared any notes'}
                      </p>
                      <p style={{ margin: '0.35rem 0 0 0', fontSize: '0.8rem', lineHeight: 1.45 }}>
                        Open any note in My Notes and click Share Note to collaborate with a classmate.
                      </p>
                    </div>
                  ) : (
                    filteredSharedByMe.map((share) => {
                      const isSelected = share.note_id === activeNoteId;
                      const linkedNote = notes.find((n) => n.id === share.note_id);

                      return (
                        <div
                          key={share.share_id}
                          onClick={() => {
                            if (linkedNote) {
                              handleSelectNote(linkedNote, 'owned');
                            }
                          }}
                          style={{
                            padding: '0.85rem 0.9rem',
                            borderBottom: '1px solid #f1f5f9',
                            cursor: linkedNote ? 'pointer' : 'default',
                            backgroundColor: isSelected ? '#ffffff' : 'transparent',
                            borderLeft: isSelected ? '4px solid var(--brand-orange)' : '4px solid transparent'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                            <span
                              style={{
                                fontWeight: 600,
                                fontSize: '0.9rem',
                                color: 'var(--brand-black)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              {share.note_title?.trim() || linkedNote?.title?.trim() || 'Untitled Note'}
                            </span>
                            <span
                              style={{
                                fontSize: '0.68rem',
                                fontWeight: 600,
                                padding: '0.1rem 0.45rem',
                                borderRadius: '999px',
                                backgroundColor: '#eff6ff',
                                color: 'var(--brand-blue)',
                                border: '1px solid #bfdbfe',
                                flexShrink: 0
                              }}
                            >
                              Active · {share.permission === 'EDIT' ? 'Can Edit' : 'View'}
                            </span>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginTop: '0.4rem' }}>
                            <div style={{ fontSize: '0.76rem', color: 'var(--brand-dark-grey)', minWidth: 0 }}>
                              Shared with <strong>{share.recipient_name}</strong> ({share.recipient_usn})
                            </div>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setShareToRevoke(share);
                              }}
                              className="btn btn-secondary"
                              style={{
                                padding: '0.25rem 0.55rem',
                                fontSize: '0.72rem',
                                color: '#dc2626',
                                borderColor: '#fecaca',
                                backgroundColor: '#fef2f2',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.25rem',
                                flexShrink: 0
                              }}
                            >
                              <UserMinus size={12} />
                              <span>Revoke</span>
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )
                )}
              </div>
            </div>

            {/* RIGHT PANE: Distraction-Free & Collaborative Note Editor */}
            <div
              className={`notes-editor-pane ${mobileView === 'list' ? 'mobile-hidden' : ''}`}
              style={{
                display: 'flex',
                flexDirection: 'column',
                height: '100%',
                overflow: 'hidden',
                backgroundColor: '#ffffff'
              }}
            >
              {activeNote ? (
                <>
                  {/* Editor Header Bar */}
                  <div
                    style={{
                      padding: '0.75rem 1.25rem',
                      borderBottom: '1px solid #f1f5f9',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '0.6rem'
                    }}
                  >
                    {/* Left: Mobile back button + Live Sync / Autosave Status */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                      <button
                        className="mobile-back-btn"
                        onClick={() => {
                          flushPendingSave();
                          setMobileView('list');
                        }}
                        style={{
                          display: 'none',
                          alignItems: 'center',
                          gap: '0.25rem',
                          background: 'none',
                          border: 'none',
                          color: 'var(--brand-dark-grey)',
                          cursor: 'pointer',
                          fontSize: '0.85rem'
                        }}
                      >
                        <ArrowLeft size={16} />
                        <span>Notes</span>
                      </button>

                      {/* Synchronization Status */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.8rem' }}>
                        {isCollaborativeNote && realtimeStatus === 'reconnecting' ? (
                          <span style={{ color: '#b45309', backgroundColor: '#fef3c7', padding: '0.2rem 0.55rem', borderRadius: '999px', display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontWeight: 600 }}>
                            <WifiOff size={13} />
                            <span>Reconnecting...</span>
                          </span>
                        ) : saveStatus === 'saving' ? (
                          <span style={{ color: 'var(--brand-dark-grey)', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                            <Loader2 size={14} className="spinner" style={{ animation: 'spin 1s linear infinite' }} />
                            <span>Saving...</span>
                          </span>
                        ) : saveStatus === 'error' ? (
                          <span style={{ color: 'var(--color-error)', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                            <AlertCircle size={14} />
                            <span>{saveErrorMsg || 'Save error'}</span>
                            <button
                              onClick={handleRetrySave}
                              style={{ background: 'none', border: 'none', color: 'var(--brand-orange)', textDecoration: 'underline', cursor: 'pointer', fontSize: '0.75rem', padding: 0 }}
                            >
                              Retry
                            </button>
                          </span>
                        ) : saveStatus === 'saved' ? (
                          <span style={{ color: 'var(--color-success)', display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontWeight: 500 }}>
                            <CheckCircle2 size={14} />
                            <span>Saved {lastSavedAt ? `at ${lastSavedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
                          </span>
                        ) : isCollaborativeNote && realtimeStatus === 'connected' ? (
                          <span style={{ color: '#047857', backgroundColor: '#ecfdf5', padding: '0.2rem 0.55rem', borderRadius: '999px', display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontWeight: 600 }}>
                            <Wifi size={13} />
                            <span>Saved · Live</span>
                          </span>
                        ) : lastSavedAt ? (
                          <span style={{ color: 'var(--brand-dark-grey)', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                            <Clock size={13} />
                            <span>Saved · Updated {formatTime(lastSavedAt)}</span>
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {/* Right: Share + Delete (Owner Only) */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      {!isOwnedActiveNote && activeSharedNote && (
                        <span
                          style={{
                            fontSize: '0.76rem',
                            color: 'var(--brand-blue)',
                            backgroundColor: '#eff6ff',
                            border: '1px solid #bfdbfe',
                            padding: '0.3rem 0.65rem',
                            borderRadius: '999px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.3rem',
                            fontWeight: 500
                          }}
                        >
                          <ShieldCheck size={13} />
                          <span>Shared by {activeSharedNote.owner_name} ({activeSharedNote.owner_usn})</span>
                        </span>
                      )}

                      {isOwnedActiveNote && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleOpenShareModal(activeNote)}
                            className="btn btn-secondary"
                            style={{
                              padding: '0.4rem 0.75rem',
                              fontSize: '0.8rem',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.35rem',
                              color: 'var(--brand-blue)',
                              borderColor: '#bfdbfe',
                              backgroundColor: '#eff6ff',
                              fontWeight: 600
                            }}
                            title="Share note with another student by USN"
                          >
                            <Share2 size={14} />
                            <span>Share Note</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setNoteToDelete(activeNote)}
                            className="btn btn-secondary"
                            style={{
                              padding: '0.4rem 0.65rem',
                              fontSize: '0.8rem',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.35rem',
                              color: '#dc2626',
                              borderColor: '#fee2e2',
                              backgroundColor: '#fef2f2'
                            }}
                            title="Delete note"
                          >
                            <Trash2 size={14} />
                            <span>Delete</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Live Collaborator Presence Bar (Shown for shared notes) */}
                  {isCollaborativeNote && (
                    <div
                      style={{
                        padding: '0.5rem 1.25rem',
                        backgroundColor: '#f8fafc',
                        borderBottom: '1px solid #f1f5f9',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: '0.5rem',
                        fontSize: '0.78rem'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <span style={{ color: 'var(--brand-dark-grey)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                          <Users size={14} />
                          <span>Collaborators:</span>
                        </span>

                        {remoteOnlinePeers.length === 0 ? (
                          <span style={{ color: 'var(--brand-dark-grey)' }}>
                            Only you online ({Math.max(0, collaborators.length - 1)} collaborator{collaborators.length - 1 === 1 ? '' : 's'} offline)
                          </span>
                        ) : (
                          remoteOnlinePeers.map((peer) => (
                            <span
                              key={peer.userId}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.35rem',
                                padding: '0.18rem 0.55rem',
                                borderRadius: '999px',
                                backgroundColor: peer.isEditing ? '#fff7ed' : '#ecfdf5',
                                border: peer.isEditing ? '1px solid #fed7aa' : '1px solid #a7f3d0',
                                color: peer.isEditing ? '#c2410c' : '#047857',
                                fontWeight: 600
                              }}
                            >
                              <span
                                style={{
                                  width: '7px',
                                  height: '7px',
                                  borderRadius: '50%',
                                  backgroundColor: peer.isEditing ? 'var(--brand-orange)' : '#10b981'
                                }}
                              />
                              <span>{peer.fullName}</span>
                              {peer.usn && <span style={{ opacity: 0.75, fontWeight: 500 }}>({peer.usn})</span>}
                              <span>· {peer.isEditing ? 'Editing' : 'Viewing'}</span>
                            </span>
                          ))
                        )}
                      </div>

                      {activeTypingPeers.length > 0 && (
                        <span style={{ color: 'var(--brand-orange)', display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontWeight: 600 }}>
                          <PencilLine size={13} />
                          <span>
                            {activeTypingPeers.map((p) => p.fullName).join(', ')} {activeTypingPeers.length === 1 ? 'is' : 'are'} typing...
                          </span>
                        </span>
                      )}
                    </div>
                  )}

                  {/* Title Input */}
                  <div style={{ padding: '1rem 1.25rem 0.5rem 1.25rem' }}>
                    <input
                      ref={titleInputRef}
                      type="text"
                      value={editTitle}
                      onChange={handleTitleChange}
                      readOnly={!canEditActiveNote}
                      placeholder="Note Title..."
                      style={{
                        width: '100%',
                        fontSize: '1.4rem',
                        fontWeight: 700,
                        fontFamily: 'var(--font-display)',
                        color: 'var(--brand-black)',
                        border: 'none',
                        outline: 'none',
                        background: 'transparent',
                        padding: '0.25rem 0'
                      }}
                    />
                  </div>

                  {/* Metadata Bar */}
                  <div style={{ padding: '0 1.25rem 0.75rem 1.25rem', display: 'flex', alignItems: 'center', gap: '1rem', fontSize: '0.75rem', color: 'var(--brand-dark-grey)', borderBottom: '1px solid #f8fafc', flexWrap: 'wrap' }}>
                    <span>{wordCount} {wordCount === 1 ? 'word' : 'words'}</span>
                    <span>•</span>
                    <span>{charCount} characters</span>
                    <span>•</span>
                    <span>Created: {new Date(activeNote.created_at).toLocaleDateString()}</span>
                  </div>

                  {/* Content Area */}
                  <div style={{ flex: 1, padding: '1rem 1.25rem', overflow: 'hidden' }}>
                    <textarea
                      ref={contentTextareaRef}
                      value={editContent}
                      onChange={handleContentChange}
                      readOnly={!canEditActiveNote}
                      placeholder="Type your notes here... (Supports lecture notes, study outlines, exam preparation, and real-time collaboration)"
                      style={{
                        width: '100%',
                        height: '100%',
                        resize: 'none',
                        border: 'none',
                        outline: 'none',
                        background: 'transparent',
                        fontSize: '0.95rem',
                        lineHeight: 1.6,
                        fontFamily: 'var(--font-sans)',
                        color: 'var(--brand-black)',
                        padding: 0
                      }}
                    />
                  </div>
                </>
              ) : (
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '2rem', color: 'var(--brand-dark-grey)' }}>
                  <Notebook size={48} style={{ opacity: 0.3, marginBottom: '1rem' }} />
                  <p style={{ fontWeight: 500, margin: 0, textAlign: 'center' }}>
                    {activeTab === 'shared-with-me'
                      ? 'Select a shared note from the left to collaborate in real time'
                      : 'Select a note from the left to view, edit, or share'}
                  </p>
                  <button
                    onClick={handleCreateNote}
                    className="btn btn-secondary"
                    style={{ marginTop: '1rem', fontSize: '0.85rem' }}
                  >
                    <Plus size={14} style={{ marginRight: '0.25rem' }} /> Create New Note
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Share Note Modal */}
        {noteToShare && (
          <ShareNoteModal
            note={noteToShare}
            existingShares={sharedByMeRecords}
            onClose={() => setNoteToShare(null)}
            onShareSuccess={(newShare) => {
              setSharedByMeRecords((prev) => [newShare, ...prev]);
              setNoticeBanner({
                type: 'success',
                text: `Shared "${noteToShare.title.trim() || 'Untitled Note'}" with ${newShare.recipient_name} (${newShare.recipient_usn}).`
              });
              if (activeNoteId === noteToShare.id) {
                getNoteCollaborators(noteToShare.id)
                  .then(setCollaborators)
                  .catch(() => {});
              }
            }}
            onRequestRevoke={(share) => setShareToRevoke(share)}
          />
        )}

        {/* Revoke Access Confirmation Modal */}
        {shareToRevoke && (
          <div
            role="dialog"
            aria-modal="true"
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.55)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1100,
              padding: '1rem'
            }}
          >
            <div
              style={{
                backgroundColor: '#ffffff',
                borderRadius: '12px',
                padding: '1.5rem',
                maxWidth: '420px',
                width: '100%',
                boxShadow: 'var(--box-shadow-lg)'
              }}
            >
              <h3 className="font-display" style={{ fontSize: '1.15rem', fontWeight: 700, margin: '0 0 0.5rem 0', color: 'var(--brand-black)' }}>
                Revoke Shared Access
              </h3>
              <p style={{ fontSize: '0.875rem', color: 'var(--brand-dark-grey)', margin: '0 0 1.25rem 0', lineHeight: 1.5 }}>
                Revoke access for <strong>{shareToRevoke.recipient_name}</strong> ({shareToRevoke.recipient_usn})? They will immediately lose access to view, edit, and collaborate on this note.
              </p>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                <button
                  type="button"
                  onClick={() => setShareToRevoke(null)}
                  disabled={isRevoking}
                  className="btn btn-secondary"
                  style={{ fontSize: '0.85rem', padding: '0.45rem 1rem' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmRevoke}
                  disabled={isRevoking}
                  className="btn btn-primary"
                  style={{
                    backgroundColor: '#dc2626',
                    borderColor: '#dc2626',
                    fontSize: '0.85rem',
                    padding: '0.45rem 1rem',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.35rem'
                  }}
                >
                  {isRevoking && <Loader2 size={14} className="spinner" />}
                  <span>{isRevoking ? 'Revoking...' : 'Revoke Access'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Delete Confirmation Modal */}
        {noteToDelete && (
          <div
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1000,
              padding: '1rem'
            }}
          >
            <div
              style={{
                backgroundColor: '#ffffff',
                borderRadius: '12px',
                padding: '1.5rem',
                maxWidth: '420px',
                width: '100%',
                boxShadow: 'var(--box-shadow-lg)'
              }}
            >
              <h3 className="font-display" style={{ fontSize: '1.15rem', fontWeight: 700, margin: '0 0 0.5rem 0', color: 'var(--brand-black)' }}>
                Delete Note
              </h3>
              <p style={{ fontSize: '0.875rem', color: 'var(--brand-dark-grey)', margin: '0 0 1.25rem 0', lineHeight: 1.5 }}>
                Are you sure you want to delete <strong>"{noteToDelete.title || 'Untitled Note'}"</strong>? This action cannot be undone and removes access for all collaborators.
              </p>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                <button
                  type="button"
                  onClick={() => setNoteToDelete(null)}
                  disabled={isDeleting}
                  className="btn btn-secondary"
                  style={{ fontSize: '0.85rem', padding: '0.45rem 1rem' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  disabled={isDeleting}
                  className="btn btn-primary"
                  style={{
                    backgroundColor: '#dc2626',
                    borderColor: '#dc2626',
                    fontSize: '0.85rem',
                    padding: '0.45rem 1rem',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.35rem'
                  }}
                >
                  {isDeleting && <Loader2 size={14} className="spinner" />}
                  <span>{isDeleting ? 'Deleting...' : 'Delete Note'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

      </div>

      {/* Responsive Style Overrides */}
      <style>{`
        @media (max-width: 768px) {
          .notes-layout {
            grid-template-columns: 1fr !important;
          }
          .notes-sidebar-pane.mobile-hidden {
            display: none !important;
          }
          .notes-editor-pane.mobile-hidden {
            display: none !important;
          }
          .mobile-back-btn {
            display: inline-flex !important;
          }
        }
      `}</style>
    </AppShell>
  );
};

export default MyNotesPage;
