import { supabase } from '../lib/supabase';
import type { DBStudentNote } from '../types/database.types';

export type Note = DBStudentNote;

export interface CreateNotePayload {
  title?: string;
  content?: string;
}

export interface UpdateNotePayload {
  title?: string;
  content?: string;
}

/**
 * Fetch all notes belonging to the currently authenticated student.
 * Notes are ordered with the most recently updated notes first.
 */
export async function getStudentNotes(): Promise<Note[]> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error('Authentication required to view notes.');
  }

  const { data, error } = await (supabase as any)
    .from('student_notes')
    .select('*')
    .eq('student_id', user.id)
    .order('updated_at', { ascending: false });

  if (error) {
    console.error('[noteService] Error fetching student notes:', error);
    throw new Error(error.message || 'Failed to fetch notes.');
  }

  return (data as Note[]) || [];
}

/**
 * Fetch a single note by ID, verifying ownership for the authenticated student.
 */
export async function getStudentNote(id: string): Promise<Note | null> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error('Authentication required to view this note.');
  }

  const { data, error } = await (supabase as any)
    .from('student_notes')
    .select('*')
    .eq('id', id)
    .eq('student_id', user.id)
    .maybeSingle();

  if (error) {
    console.error(`[noteService] Error fetching note ${id}:`, error);
    throw new Error(error.message || 'Failed to load note.');
  }

  if (!data) return null;
  return data as Note;
}

/**
 * Create a new personal note for the authenticated student.
 */
export async function createStudentNote(payload: CreateNotePayload = {}): Promise<Note> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error('Authentication required to create a note.');
  }

  const title = payload.title !== undefined ? payload.title.trim() : 'Untitled Note';
  const content = payload.content !== undefined ? payload.content : '';

  const { data, error } = await (supabase as any)
    .from('student_notes')
    .insert({
      student_id: user.id,
      title: title || 'Untitled Note',
      content
    })
    .select()
    .single();

  if (error) {
    console.error('[noteService] Error creating note:', error);
    throw new Error(error.message || 'Failed to create note.');
  }

  return data as Note;
}

/**
 * Update an existing note's title and/or content with ownership verification.
 */
export async function updateStudentNote(id: string, payload: UpdateNotePayload): Promise<Note> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error('Authentication required to update note.');
  }

  const updateFields: { title?: string; content?: string; updated_at?: string } = {
    updated_at: new Date().toISOString()
  };

  if (payload.title !== undefined) {
    updateFields.title = payload.title;
  }
  if (payload.content !== undefined) {
    updateFields.content = payload.content;
  }

  const { data, error } = await (supabase as any)
    .from('student_notes')
    .update(updateFields)
    .eq('id', id)
    .eq('student_id', user.id)
    .select()
    .single();

  if (error) {
    console.error(`[noteService] Error updating note ${id}:`, error);
    throw new Error(error.message || 'Failed to update note.');
  }

  return data as Note;
}

/**
 * Permanently delete a note with ownership verification.
 */
export async function deleteStudentNote(id: string): Promise<boolean> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error('Authentication required to delete note.');
  }

  const { error } = await (supabase as any)
    .from('student_notes')
    .delete()
    .eq('id', id)
    .eq('student_id', user.id);

  if (error) {
    console.error(`[noteService] Error deleting note ${id}:`, error);
    throw new Error(error.message || 'Failed to delete note.');
  }

  return true;
}

/**
 * Filter notes in-memory by query string against title and content.
 */
export function filterNotes<T extends Pick<Note, 'title' | 'content'>>(notes: T[], query: string): T[] {
  const cleanQuery = query.trim().toLowerCase();
  if (!cleanQuery) return notes;

  return notes.filter((n) => {
    const titleMatch = (n.title || '').toLowerCase().includes(cleanQuery);
    const contentMatch = (n.content || '').toLowerCase().includes(cleanQuery);
    return titleMatch || contentMatch;
  });
}

// ============================================================
// COLLABORATIVE NOTE SHARING & REALTIME PERSISTENCE
// ============================================================

export interface StudentLookupResult {
  id: string;
  full_name: string;
  usn: string;
  department_name: string | null;
  department_code: string | null;
  is_self: boolean;
}

export interface SharedWithMeNote extends Note {
  share_id: string;
  permission: 'VIEW' | 'EDIT';
  shared_at: string;
  owner_name: string;
  owner_usn: string;
  owner_department: string | null;
}

export interface NoteShareRecord {
  share_id: string;
  note_id: string;
  owner_id: string;
  shared_with_id: string;
  permission: 'VIEW' | 'EDIT';
  status: 'ACTIVE' | 'REVOKED';
  created_at: string;
  revoked_at: string | null;
  note_title?: string;
  note_content?: string;
  note_updated_at?: string;
  recipient_name: string;
  recipient_usn: string;
  recipient_department: string | null;
}

export interface NoteCollaborator {
  user_id: string;
  full_name: string;
  usn: string;
  collaborator_role: 'OWNER' | 'COLLABORATOR';
  permission: 'VIEW' | 'EDIT';
  share_id: string | null;
  is_self: boolean;
}

export interface SaveCollaborativeNoteResult {
  conflict: boolean;
  note: Note;
}

/**
 * Normalize a student USN before searching or sharing.
 */
export function normalizeUsn(usn: string): string {
  return (usn || '').trim().toUpperCase();
}

/**
 * Look up a registered active student by exact normalized USN.
 * Uses a privacy-preserving RPC that never exposes the full student directory.
 */
export async function findStudentByUsn(usn: string): Promise<StudentLookupResult | null> {
  const normalized = normalizeUsn(usn);
  if (!normalized) return null;

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error('Authentication required to search students.');
  }

  const { data, error } = await (supabase as any).rpc('find_student_by_usn', {
    p_usn: normalized
  });

  if (error) {
    console.error('[noteService] Error looking up student by USN:', error);
    throw new Error(error.message || 'Unable to verify student USN.');
  }

  const rows = Array.isArray(data) ? data : data ? [data] : [];
  if (rows.length === 0) return null;
  return rows[0] as StudentLookupResult;
}

/**
 * Share an owned note with another student identified by their normalized USN.
 */
export async function shareNoteWithStudent(
  noteId: string,
  recipientUsn: string,
  permission: 'EDIT' | 'VIEW' = 'EDIT'
): Promise<NoteShareRecord> {
  const normalized = normalizeUsn(recipientUsn);
  if (!normalized) {
    throw new Error('Please enter a valid student USN.');
  }

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error('Authentication required to share notes.');
  }

  const { data, error } = await (supabase as any).rpc('share_note_with_student', {
    p_note_id: noteId,
    p_recipient_usn: normalized,
    p_permission: permission
  });

  if (error) {
    console.error('[noteService] Error sharing note:', error);
    throw new Error(error.message || 'Failed to share note.');
  }

  return data as NoteShareRecord;
}

/**
 * Revoke a collaborator's access to a shared note (owner only).
 */
export async function revokeNoteShare(shareId: string): Promise<{
  share_id: string;
  note_id: string;
  shared_with_id: string;
  status: string;
  revoked_at: string;
}> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error('Authentication required to revoke access.');
  }

  const { data, error } = await (supabase as any).rpc('revoke_note_share', {
    p_share_id: shareId
  });

  if (error) {
    console.error('[noteService] Error revoking share:', error);
    throw new Error(error.message || 'Failed to revoke access.');
  }

  return data;
}

/**
 * Fetch all active notes shared WITH the currently authenticated student.
 */
export async function getSharedWithMeNotes(): Promise<SharedWithMeNote[]> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error('Authentication required to view shared notes.');
  }

  const { data, error } = await (supabase as any).rpc('get_shared_with_me_notes');

  if (error) {
    console.error('[noteService] Error fetching Shared with Me notes:', error);
    throw new Error(error.message || 'Failed to load shared notes.');
  }

  return (data as SharedWithMeNote[]) || [];
}

/**
 * Fetch all active share records created BY the currently authenticated student.
 */
export async function getSharedByMeNotes(): Promise<NoteShareRecord[]> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error('Authentication required to view shared notes.');
  }

  const { data, error } = await (supabase as any).rpc('get_shared_by_me_notes');

  if (error) {
    console.error('[noteService] Error fetching Shared by Me notes:', error);
    throw new Error(error.message || 'Failed to load shared notes.');
  }

  return (data as NoteShareRecord[]) || [];
}

/**
 * Fetch authorized collaborators (owner + active recipients) for a specific note.
 */
export async function getNoteCollaborators(noteId: string): Promise<NoteCollaborator[]> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error('Authentication required to view collaborators.');
  }

  const { data, error } = await (supabase as any).rpc('get_note_collaborators', {
    p_note_id: noteId
  });

  if (error) {
    console.error('[noteService] Error fetching collaborators:', error);
    throw new Error(error.message || 'Failed to load collaborators.');
  }

  return (data as NoteCollaborator[]) || [];
}

/**
 * Fetch a single accessible note (either owned or actively shared with the user).
 */
export async function getAccessibleNoteById(noteId: string): Promise<Note | null> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error('Authentication required to view this note.');
  }

  const { data, error } = await (supabase as any)
    .from('student_notes')
    .select('*')
    .eq('id', noteId)
    .maybeSingle();

  if (error) {
    console.error(`[noteService] Error fetching accessible note ${noteId}:`, error);
    throw new Error(error.message || 'Failed to load note.');
  }

  return (data as Note) || null;
}

/**
 * Persist a collaborative note update (title, content, and Yjs CRDT state)
 * with optimistic version conflict detection so concurrent offline saves never silently overwrite.
 */
export async function saveCollaborativeNote(
  noteId: string,
  payload: {
    title: string;
    content: string;
    yjs_state: string;
    expected_version?: number | null;
  }
): Promise<SaveCollaborativeNoteResult> {
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error('Authentication required to save note.');
  }

  const { data, error } = await (supabase as any).rpc('save_collaborative_note', {
    p_note_id: noteId,
    p_title: payload.title,
    p_content: payload.content,
    p_yjs_state: payload.yjs_state,
    p_expected_version: payload.expected_version ?? null
  });

  if (error) {
    console.error(`[noteService] Error saving collaborative note ${noteId}:`, error);
    throw new Error(error.message || 'Failed to save collaborative note.');
  }

  return data as SaveCollaborativeNoteResult;
}
