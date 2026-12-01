import React, { useState, useEffect } from 'react';
import {
  X,
  Search,
  Share2,
  UserCheck,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Shield,
  UserMinus
} from 'lucide-react';
import {
  findStudentByUsn,
  shareNoteWithStudent,
  normalizeUsn,
  type Note,
  type NoteShareRecord,
  type StudentLookupResult
} from '../services/noteService';

interface ShareNoteModalProps {
  note: Note;
  existingShares: NoteShareRecord[];
  onClose: () => void;
  onShareSuccess: (share: NoteShareRecord) => void;
  onRequestRevoke: (share: NoteShareRecord) => void;
}

export const ShareNoteModal: React.FC<ShareNoteModalProps> = ({
  note,
  existingShares,
  onClose,
  onShareSuccess,
  onRequestRevoke
}) => {
  const [usnInput, setUsnInput] = useState('');
  const [searching, setSearching] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [matchedStudent, setMatchedStudent] = useState<StudentLookupResult | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const noteShares = existingShares.filter(
    (s) => s.note_id === note.id && s.status === 'ACTIVE'
  );

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [onClose]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeUsn(usnInput);
    setUsnInput(normalized);
    setMatchedStudent(null);
    setSearchError(null);
    setActionError(null);
    setSuccessMsg(null);

    if (!normalized) {
      setSearchError('Enter a student USN to search (e.g., 4AI22CS001).');
      return;
    }

    setSearching(true);
    try {
      const student = await findStudentByUsn(normalized);
      if (!student) {
        setSearchError(`No registered active student found for USN "${normalized}".`);
        return;
      }

      if (student.is_self) {
        setSearchError('You cannot share a note with yourself.');
        return;
      }

      const alreadyShared = noteShares.some(
        (s) => s.shared_with_id === student.id || normalizeUsn(s.recipient_usn) === student.usn
      );
      if (alreadyShared) {
        setMatchedStudent(student);
        setActionError(`This note is already actively shared with ${student.full_name} (${student.usn}).`);
        return;
      }

      setMatchedStudent(student);
    } catch (err: any) {
      setSearchError(err.message || 'Unable to verify student USN.');
    } finally {
      setSearching(false);
    }
  };

  const handleConfirmShare = async () => {
    if (!matchedStudent || matchedStudent.is_self) return;

    setSharing(true);
    setActionError(null);
    setSuccessMsg(null);

    try {
      const createdShare = await shareNoteWithStudent(note.id, matchedStudent.usn, 'EDIT');
      setSuccessMsg(`Shared with ${createdShare.recipient_name} (${createdShare.recipient_usn}) with edit access.`);
      setMatchedStudent(null);
      setUsnInput('');
      onShareSuccess(createdShare);
    } catch (err: any) {
      setActionError(err.message || 'Failed to share note.');
    } finally {
      setSharing(false);
    }
  };

  const isDuplicateMatch =
    matchedStudent !== null &&
    noteShares.some(
      (s) => s.shared_with_id === matchedStudent.id || normalizeUsn(s.recipient_usn) === matchedStudent.usn
    );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-note-modal-title"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '1rem'
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          backgroundColor: '#ffffff',
          borderRadius: '14px',
          width: '100%',
          maxWidth: '500px',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: 'var(--box-shadow-lg)',
          border: '1px solid #e2e8f0'
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '1.15rem 1.35rem',
            borderBottom: '1px solid #f1f5f9',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                backgroundColor: 'rgba(11, 83, 160, 0.1)',
                color: 'var(--brand-blue)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <Share2 size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h3
                id="share-note-modal-title"
                className="font-display"
                style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0, color: 'var(--brand-black)' }}
              >
                Share Note
              </h3>
              <p
                style={{
                  fontSize: '0.8rem',
                  color: 'var(--brand-dark-grey)',
                  margin: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
              >
                {note.title.trim() || 'Untitled Note'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--brand-dark-grey)',
              cursor: 'pointer',
              padding: '0.35rem',
              borderRadius: '6px'
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '1.25rem 1.35rem', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <form onSubmit={handleSearch} style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <label
              htmlFor="share-usn-input"
              style={{ fontSize: '0.825rem', fontWeight: 600, color: 'var(--brand-black)' }}
            >
              Find Student by USN
            </label>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', flex: '1 1 200px' }}>
                <Search
                  size={15}
                  style={{
                    position: 'absolute',
                    left: '0.75rem',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--brand-dark-grey)'
                  }}
                />
                <input
                  id="share-usn-input"
                  type="text"
                  value={usnInput}
                  onChange={(e) => {
                    setUsnInput(e.target.value.toUpperCase());
                    if (searchError) setSearchError(null);
                    if (actionError) setActionError(null);
                  }}
                  placeholder="Enter USN (e.g. 4AI22CS001)"
                  autoComplete="off"
                  style={{
                    width: '100%',
                    padding: '0.55rem 0.75rem 0.55rem 2.2rem',
                    fontSize: '0.875rem',
                    border: '1px solid #cbd5e1',
                    borderRadius: '8px',
                    textTransform: 'uppercase',
                    fontFamily: 'var(--font-sans)',
                    color: 'var(--brand-black)'
                  }}
                />
              </div>
              <button
                type="submit"
                disabled={searching}
                className="btn btn-secondary"
                style={{
                  padding: '0.55rem 1rem',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  borderRadius: '8px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                  flexShrink: 0
                }}
              >
                {searching ? <Loader2 size={15} className="spinner" /> : <Search size={15} />}
                <span>{searching ? 'Checking...' : 'Verify USN'}</span>
              </button>
            </div>
            <span style={{ fontSize: '0.75rem', color: 'var(--brand-dark-grey)' }}>
              USNs are trimmed and uppercased automatically. Exact USN required for privacy.
            </span>
          </form>

          {/* Search Error */}
          {searchError && (
            <div
              role="alert"
              style={{
                padding: '0.7rem 0.9rem',
                borderRadius: '8px',
                backgroundColor: 'var(--color-error-bg)',
                border: '1px solid #fecaca',
                color: '#b91c1c',
                fontSize: '0.825rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem'
              }}
            >
              <AlertCircle size={16} style={{ flexShrink: 0 }} />
              <span>{searchError}</span>
            </div>
          )}

          {/* Action Error */}
          {actionError && (
            <div
              role="alert"
              style={{
                padding: '0.7rem 0.9rem',
                borderRadius: '8px',
                backgroundColor: 'var(--color-error-bg)',
                border: '1px solid #fecaca',
                color: '#b91c1c',
                fontSize: '0.825rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem'
              }}
            >
              <AlertCircle size={16} style={{ flexShrink: 0 }} />
              <span>{actionError}</span>
            </div>
          )}

          {/* Success Banner */}
          {successMsg && (
            <div
              role="status"
              style={{
                padding: '0.7rem 0.9rem',
                borderRadius: '8px',
                backgroundColor: 'var(--color-success-bg)',
                border: '1px solid #a7f3d0',
                color: '#065f46',
                fontSize: '0.825rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem'
              }}
            >
              <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Matched Student Confirmation Card */}
          {matchedStudent && (
            <div
              style={{
                border: '1px solid #bfdbfe',
                backgroundColor: '#eff6ff',
                borderRadius: '10px',
                padding: '0.9rem 1rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.75rem',
                flexWrap: 'wrap'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
                <div
                  style={{
                    width: '38px',
                    height: '38px',
                    borderRadius: '50%',
                    backgroundColor: 'var(--brand-blue)',
                    color: '#ffffff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 700,
                    fontSize: '0.9rem',
                    flexShrink: 0
                  }}
                >
                  {(matchedStudent.full_name || 'S').charAt(0).toUpperCase()}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 600, fontSize: '0.9rem', color: 'var(--brand-black)' }}>
                      {matchedStudent.full_name}
                    </span>
                    <UserCheck size={14} style={{ color: 'var(--brand-blue)' }} />
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--brand-dark-grey)', marginTop: '0.1rem' }}>
                    <span>{matchedStudent.usn}</span>
                    {(matchedStudent.department_code || matchedStudent.department_name) && (
                      <span> • {matchedStudent.department_code || matchedStudent.department_name}</span>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleConfirmShare}
                disabled={sharing || isDuplicateMatch || matchedStudent.is_self}
                className="btn btn-primary"
                style={{
                  padding: '0.5rem 0.95rem',
                  fontSize: '0.825rem',
                  fontWeight: 600,
                  borderRadius: '8px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                  opacity: isDuplicateMatch ? 0.55 : 1
                }}
              >
                {sharing ? <Loader2 size={14} className="spinner" /> : <Share2 size={14} />}
                <span>{sharing ? 'Sharing...' : isDuplicateMatch ? 'Already Shared' : 'Share (Can Edit)'}</span>
              </button>
            </div>
          )}

          {/* Active Collaborators List */}
          <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '0.85rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.6rem' }}>
              <span style={{ fontSize: '0.825rem', fontWeight: 600, color: 'var(--brand-black)', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                <Shield size={14} style={{ color: 'var(--brand-blue)' }} />
                Active Collaborators ({noteShares.length})
              </span>
            </div>

            {noteShares.length === 0 ? (
              <p style={{ fontSize: '0.8rem', color: 'var(--brand-dark-grey)', margin: 0 }}>
                Only you have access to this private note.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {noteShares.map((share) => (
                  <div
                    key={share.share_id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.65rem',
                      padding: '0.6rem 0.75rem',
                      borderRadius: '8px',
                      backgroundColor: '#f8fafc',
                      border: '1px solid #e2e8f0'
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--brand-black)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {share.recipient_name}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--brand-dark-grey)' }}>
                        {share.recipient_usn}
                        {share.recipient_department ? ` • ${share.recipient_department}` : ''}
                        {' • '}
                        <span style={{ color: '#0b53a0', fontWeight: 500 }}>Can Edit</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onRequestRevoke(share)}
                      className="btn btn-secondary"
                      style={{
                        padding: '0.35rem 0.65rem',
                        fontSize: '0.75rem',
                        color: '#dc2626',
                        borderColor: '#fecaca',
                        backgroundColor: '#fef2f2',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.3rem',
                        flexShrink: 0
                      }}
                    >
                      <UserMinus size={13} />
                      <span>Revoke</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

