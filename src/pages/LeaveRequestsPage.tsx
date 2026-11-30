import React, { useEffect, useState } from 'react';
import {
  isNonEmptyString,
  isPastDate,
  isValidDateRange,
  isValidPhone,
  parseLocalDate,
  validateFile,
} from '../shared/utils/validation';
import { AppShell } from '../components/AppShell';
import { Plus, CheckCircle2, Clock, AlertCircle, Loader2, Upload, FileText, Download, X } from 'lucide-react';
import { 
  getStudentLeaveRequests, 
  submitLeaveRequest, 
  downloadLeaveDocument, 
  downloadApprovedLeaveNote,
  downloadStudentApplicationPdf,
  downloadLeavePdf,
  isLeaveApproved,
  getStudentLeaveProfileDefaults 
} from '../services/leaveService';
import type { LeaveRequest } from '../data/leaveRequests';

export const LeaveRequestsPage: React.FC = () => {
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedRejectedLeave, setSelectedRejectedLeave] = useState<LeaveRequest | null>(null);
  const [successMsg, setSuccessMsg] = useState('');
  
  // Form state
  const [leaveType, setLeaveType] = useState('');
  const [reason, setReason] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [section, setSection] = useState('');
  const [studentPhone, setStudentPhone] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const loadLeaves = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getStudentLeaveRequests();
      setLeaves(data);
    } catch (err: any) {
      console.error('[LeaveRequestsPage] Load error:', err);
      setLoadError(err.message || 'Unable to load leave requests. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLeaves();
  }, []);

  const handleOpenModal = async () => {
    setLeaveType('');
    setReason('');
    setStartDate('');
    setEndDate('');
    setSection('');
    setSelectedFile(null);
    setErrorMsg('');
    setIsModalOpen(true);

    try {
      const defaults = await getStudentLeaveProfileDefaults();
      if (defaults) {
        if (defaults.studentPhone) setStudentPhone(defaults.studentPhone);
        if (defaults.parentPhone) setParentPhone(defaults.parentPhone);
      }
    } catch (e) {
      console.warn('Failed to fetch profile defaults:', e);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    
    if (!isNonEmptyString(leaveType, 1, 100)) {
      setErrorMsg('Leave type is required.');
      return;
    }
    if (!startDate || !endDate) {
      setErrorMsg('Both start date and end date are required.');
      return;
    }
    if (!parseLocalDate(startDate) || !parseLocalDate(endDate)) {
      setErrorMsg('Please select valid leave dates.');
      return;
    }
    if (isPastDate(startDate)) {
      setErrorMsg('Leave start date cannot be in the past. Please select today or a future date.');
      return;
    }
    if (!isValidDateRange(startDate, endDate)) {
      setErrorMsg('Leave end date cannot be before the start date.');
      return;
    }
    if (!isNonEmptyString(reason, 3, 2000)) {
      setErrorMsg('Reason / purpose must be between 3 and 2000 characters.');
      return;
    }
    if (studentPhone.trim() && !isValidPhone(studentPhone)) {
      setErrorMsg('Please enter a valid student phone number.');
      return;
    }
    if (parentPhone.trim() && !isValidPhone(parentPhone)) {
      setErrorMsg('Please enter a valid parent phone number.');
      return;
    }
    if (selectedFile) {
      const fileErr = validateFile(selectedFile, {
        maxSizeBytes: 5 * 1024 * 1024,
        allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png'],
      });
      if (fileErr) {
        setErrorMsg(fileErr);
        return;
      }
    }

    setSubmitting(true);
    setErrorMsg('');
    try {
      await submitLeaveRequest({
        leaveType: leaveType.trim(),
        reason: reason.trim(),
        startDate,
        endDate,
        section: section.trim() || undefined,
        studentPhone: studentPhone.trim() || undefined,
        parentPhone: parentPhone.trim() || undefined,
        file: selectedFile || undefined
      });
      setIsModalOpen(false);
      setSuccessMsg('Leave request submitted successfully. Academic identity snapshotted. Pending HOD review.');
      setTimeout(() => setSuccessMsg(''), 6000);
      await loadLeaves();
    } catch (err: any) {
      console.error('[LeaveRequestsPage] Submit error:', err);
      setErrorMsg(err.message || 'Failed to submit leave request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadDoc = async (leave: LeaveRequest) => {
    if (!leave.supportingDocPath) {
      alert("No storage document attached to this request.");
      return;
    }
    try {
      await downloadLeaveDocument(leave.supportingDocPath, leave.supportingDocName || 'supporting-document.pdf');
    } catch (err: any) {
      alert(`Download failed: ${err.message}`);
    }
  };

  const handleDownloadLeaveNote = async (leave: LeaveRequest) => {
    try {
      await downloadApprovedLeaveNote(leave);
    } catch (err: any) {
      console.error('Failed to download leave note:', err);
      alert(err.message || 'Unable to generate leave note PDF.');
    }
  };

  return (
    <AppShell>
      <div className="page-header-container" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.5rem' }}>
        <div>
          <div className="breadcrumbs">
            <span>Academics</span>
            <span className="breadcrumbs-separator">/</span>
            <span style={{ fontWeight: 600, color: 'var(--brand-black)' }}>Leave Requests</span>
          </div>
          <h1 style={{ fontSize: '1.75rem', fontWeight: 800, fontFamily: 'var(--font-display)', margin: 0 }}>Leave Requests</h1>
          <p style={{ fontSize: '0.85rem', color: 'var(--brand-dark-grey)', marginTop: '0.125rem' }}>
            Apply for academic duty leaves or medical leaves routed to your Department Head (HOD).
          </p>
        </div>

        <button className="btn btn-primary" style={{ width: 'auto', display: 'flex', alignItems: 'center', gap: '0.4rem' }} onClick={handleOpenModal}>
          <Plus size={16} /> Apply for Leave
        </button>
      </div>

      {successMsg && (
        <div style={{ padding: '0.85rem 1.25rem', backgroundColor: '#D1FAE5', border: '1px solid #6EE7B7', color: '#065F46', borderRadius: 'var(--border-radius)', marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.9rem', fontWeight: 600 }}>
          <CheckCircle2 size={18} />
          <span>{successMsg}</span>
        </div>
      )}

      <div className="card-box" style={{ padding: '0', overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--brand-dark-grey)' }}>
            <Loader2 size={28} className="animate-spin" style={{ margin: '0 auto 0.75rem', color: 'var(--brand-blue)' }} />
            <p>Loading leave requests...</p>
          </div>
        ) : loadError ? (
          <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--brand-dark-grey)' }}>
            <AlertCircle size={36} style={{ margin: '0 auto 0.75rem', color: '#EF4444' }} />
            <p style={{ fontWeight: 600, fontSize: '1rem', color: '#991B1B' }}>{loadError}</p>
            <button className="btn btn-secondary" style={{ marginTop: '0.75rem' }} onClick={loadLeaves}>Try Again</button>
          </div>
        ) : leaves.length === 0 ? (
          <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--brand-dark-grey)' }}>
            <Clock size={36} style={{ margin: '0 auto 0.75rem', color: '#94A3B8' }} />
            <p style={{ fontWeight: 600, fontSize: '1rem', color: 'var(--brand-black)' }}>No leave requests found.</p>
            <p style={{ fontSize: '0.85rem' }}>Click "+ Apply for Leave" above to request an academic or medical leave.</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr style={{ background: 'var(--brand-light-grey)', borderBottom: '1px solid rgba(156,163,175,0.2)', fontSize: '0.75rem', textTransform: 'uppercase', color: 'var(--brand-dark-grey)', fontWeight: 700 }}>
                  <th style={{ padding: '1rem' }}>Ref ID</th>
                  <th style={{ padding: '1rem' }}>Leave Type</th>
                  <th style={{ padding: '1rem' }}>Reason / Purpose</th>
                  <th style={{ padding: '1rem' }}>Dates</th>
                  <th style={{ padding: '1rem' }}>Document</th>
                  <th style={{ padding: '1rem' }}>Status</th>
                  <th style={{ padding: '1rem' }}>Reviewed By</th>
                  <th style={{ padding: '1rem' }}>Action / Note</th>
                </tr>
              </thead>
              <tbody>
                {leaves.map((l) => (
                  <tr key={l.dbId || l.id} style={{ borderBottom: '1px solid rgba(156,163,175,0.15)', fontSize: '0.9rem' }}>
                    <td style={{ padding: '1rem', fontWeight: 700 }} className="font-mono text-blue">{l.id}</td>
                    <td style={{ padding: '1rem', fontWeight: 600 }}>{l.leaveType}</td>
                    <td style={{ padding: '1rem', maxWidth: '250px' }}>
                      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.reason}</div>
                    </td>
                    <td style={{ padding: '1rem' }} className="font-mono">{l.startDate} → {l.endDate} ({l.days} days)</td>
                    <td style={{ padding: '1rem' }}>
                      {l.supportingDocPath || l.supportingDocument ? (
                        <button 
                          onClick={() => handleDownloadDoc(l)}
                          className="btn btn-secondary"
                          style={{ width: 'auto', padding: '0.3rem 0.6rem', fontSize: '0.75rem', gap: '0.3rem' }}
                          title="Download attached certificate from Storage"
                        >
                          <FileText size={12} />
                          <span style={{ maxWidth: '120px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {l.supportingDocName || l.supportingDocument || 'Document'}
                          </span>
                          <Download size={11} />
                        </button>
                      ) : (
                        <span style={{ fontSize: '0.8rem', color: 'var(--brand-dark-grey)' }}>None</span>
                      )}
                    </td>
                    <td style={{ padding: '1rem' }}>
                      <span className={`badge ${l.status === 'Approved' ? 'badge-active' : l.status === 'Pending' ? 'badge-pending' : 'badge-overdue'}`}>
                        {l.status}
                      </span>
                    </td>
                    <td style={{ padding: '1rem', color: 'var(--brand-dark-grey)', fontSize: '0.85rem' }}>
                      {l.reviewedBy || 'Pending Review'}
                    </td>
                    <td style={{ padding: '1rem' }}>
                      {isLeaveApproved(l.status) ? (
                        <button
                          onClick={() => handleDownloadLeaveNote(l)}
                          className="btn font-sans"
                          style={{
                            width: 'auto',
                            padding: '0.35rem 0.65rem',
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            backgroundColor: '#16A34A',
                            borderColor: '#16A34A',
                            color: '#FFFFFF',
                            borderRadius: 'var(--border-radius)',
                            cursor: 'pointer'
                          }}
                          title="Download official single-page approved leave note PDF"
                        >
                          <Download size={13} />
                          <span>Download Note</span>
                        </button>
                      ) : l.status === 'Rejected' ? (
                        <button
                          onClick={() => setSelectedRejectedLeave(l)}
                          className="btn font-sans"
                          style={{
                            width: 'auto',
                            padding: '0.35rem 0.65rem',
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            backgroundColor: '#FEF2F2',
                            borderColor: '#FCA5A5',
                            color: '#DC2626',
                            border: '1px solid #FCA5A5',
                            borderRadius: 'var(--border-radius)',
                            cursor: 'pointer'
                          }}
                          title="View HOD rejection explanation and details"
                        >
                          <AlertCircle size={13} />
                          <span>View Reason</span>
                        </button>
                      ) : (
                        <span style={{ fontSize: '0.8rem', color: 'var(--brand-dark-grey)' }}>—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Leave Application Modal */}
      {isModalOpen && (
        <div className="modal-backdrop" onClick={() => !submitting && setIsModalOpen(false)}>
          <div className="modal-container" style={{ maxWidth: '580px', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <span className="badge badge-active font-mono">LEAVE APPLICATION</span>
                <h2 className="modal-title font-display" style={{ marginTop: '0.25rem' }}>Apply for Leave</h2>
              </div>
              <button className="modal-close-btn" onClick={() => setIsModalOpen(false)} disabled={submitting}>
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                {errorMsg && (
                  <div style={{ padding: '0.75rem 1rem', backgroundColor: '#FEE2E2', border: '1px solid #FCA5A5', color: '#991B1B', borderRadius: 'var(--border-radius)', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem' }}>
                    <AlertCircle size={16} />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div className="form-group">
                  <label className="form-label">Leave Category *</label>
                  <select 
                    className="form-select font-sans"
                    value={leaveType}
                    onChange={(e) => setLeaveType(e.target.value)}
                    disabled={submitting}
                    required
                  >
                    <option value="">Select Category</option>
                    <option value="Medical Leave">Medical Leave (Doctor Certificate Recommended)</option>
                    <option value="Academic Duty / Event">Academic Duty / Hackathon / Symposium</option>
                    <option value="Personal / Family Emergency">Personal / Family Emergency</option>
                    <option value="Internship / Placement Drive">Internship / Placement Drive</option>
                  </select>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                  <div className="form-group">
                    <label className="form-label">Start Date *</label>
                    <input 
                      type="date"
                      className="form-input font-sans"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      disabled={submitting}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label className="form-label">End Date *</label>
                    <input 
                      type="date"
                      className="form-input font-sans"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      disabled={submitting}
                      required
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.75rem' }}>
                  <div className="form-group">
                    <label className="form-label">Section</label>
                    <input 
                      type="text"
                      className="form-input font-sans"
                      placeholder="e.g. A / B / CSE-1"
                      value={section}
                      onChange={(e) => setSection(e.target.value)}
                      disabled={submitting}
                    />
                  </div>

                  <div className="form-group">
                    <label className="form-label">Student Phone</label>
                    <input 
                      type="tel"
                      className="form-input font-sans"
                      placeholder="10-digit number"
                      value={studentPhone}
                      onChange={(e) => setStudentPhone(e.target.value)}
                      disabled={submitting}
                    />
                  </div>

                  <div className="form-group">
                    <label className="form-label">Parent / Guardian Phone</label>
                    <input 
                      type="tel"
                      className="form-input font-sans"
                      placeholder="10-digit number"
                      value={parentPhone}
                      onChange={(e) => setParentPhone(e.target.value)}
                      disabled={submitting}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">Reason / Academic Duty Explanation *</label>
                  <textarea 
                    className="form-input font-sans"
                    rows={3}
                    placeholder="Provide justification and specific context for your department HOD..."
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    disabled={submitting}
                    required
                  />
                </div>

                {/* Supporting Document Upload */}
                <div className="form-group">
                  <label className="form-label">Supporting Document / Certificate (Optional)</label>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    <input 
                      type="file" 
                      id="leave-doc-input"
                      onChange={(e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          setSelectedFile(e.target.files[0]);
                        }
                      }}
                      disabled={submitting}
                      style={{ display: 'none' }}
                    />
                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                      <label 
                        htmlFor="leave-doc-input" 
                        className="btn btn-secondary" 
                        style={{ width: 'auto', padding: '0.45rem 0.85rem', fontSize: '0.8rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.35rem' }}
                      >
                        <Upload size={14} /> Browse Document
                      </label>
                      <span style={{ fontSize: '0.75rem', color: 'var(--brand-dark-grey)' }}>
                        PDF, JPG, PNG up to 20MB (Stored in Supabase Storage)
                      </span>
                    </div>

                    {selectedFile && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'var(--brand-light-grey)', padding: '0.5rem 0.75rem', borderRadius: '4px', fontSize: '0.85rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <FileText size={16} style={{ color: 'var(--brand-blue)' }} />
                          <span style={{ fontWeight: 600 }}>{selectedFile.name}</span>
                          <span style={{ fontSize: '0.75rem', color: 'var(--brand-dark-grey)' }}>({(selectedFile.size / 1024 / 1024).toFixed(2)} MB)</span>
                        </div>
                        <button 
                          type="button" 
                          onClick={() => setSelectedFile(null)} 
                          style={{ border: 'none', background: 'none', color: 'var(--color-error)', cursor: 'pointer', fontWeight: 600, fontSize: '0.8rem' }}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="modal-footer" style={{ justifyContent: 'flex-end', gap: '0.75rem' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setIsModalOpen(false)} disabled={submitting}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      <span>Submitting Request...</span>
                    </>
                  ) : (
                    <>
                      <Plus size={16} />
                      <span>Submit Leave Request</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rejected Leave Detail Modal */}
      {selectedRejectedLeave && (
        <div 
          className="modal-backdrop" 
          onClick={() => setSelectedRejectedLeave(null)}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '1rem'
          }}
        >
          <div 
            className="modal-container" 
            style={{ maxWidth: '560px', width: '100%', backgroundColor: '#FFFFFF', borderRadius: 'var(--border-radius)', overflow: 'hidden', boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)' }} 
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header" style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid rgba(156, 163, 175, 0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
                  <span className="badge badge-active font-mono" style={{ fontSize: '0.75rem' }}>
                    {selectedRejectedLeave.id}
                  </span>
                  <span className="badge badge-overdue" style={{ fontSize: '0.75rem', fontWeight: 700 }}>
                    Rejected
                  </span>
                </div>
                <h2 className="modal-title font-display" style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800, color: 'var(--brand-black)' }}>
                  Leave Request Rejection Details
                </h2>
              </div>
              <button 
                className="modal-close-btn" 
                onClick={() => setSelectedRejectedLeave(null)}
                style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--brand-dark-grey)', padding: '0.25rem' }}
                aria-label="Close dialog"
              >
                <X size={20} />
              </button>
            </div>

            <div className="modal-body" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              {/* Prominent HOD Rejection Reason Callout */}
              <div style={{ 
                backgroundColor: '#FEF2F2', 
                border: '1px solid #FCA5A5', 
                borderRadius: 'var(--border-radius)', 
                padding: '1.15rem 1.25rem' 
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginBottom: '0.5rem', color: '#991B1B' }}>
                  <AlertCircle size={18} />
                  <span style={{ fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    HOD Rejection Reason
                  </span>
                </div>
                <div style={{ 
                  fontSize: '0.95rem', 
                  color: selectedRejectedLeave.remark || selectedRejectedLeave.rejectionReason ? '#7F1D1D' : '#991B1B', 
                  fontWeight: selectedRejectedLeave.remark || selectedRejectedLeave.rejectionReason ? 600 : 500,
                  fontStyle: selectedRejectedLeave.remark || selectedRejectedLeave.rejectionReason ? 'normal' : 'italic',
                  lineHeight: 1.6,
                  whiteSpace: 'pre-wrap'
                }}>
                  {selectedRejectedLeave.remark || selectedRejectedLeave.rejectionReason || 'No rejection reason was recorded for this request.'}
                </div>
              </div>

              {/* Reviewer and Review Date Info */}
              <div style={{ 
                display: 'grid', 
                gridTemplateColumns: '1fr 1fr', 
                gap: '1rem',
                backgroundColor: 'var(--brand-light-grey)',
                padding: '0.85rem 1rem',
                borderRadius: 'var(--border-radius)',
                fontSize: '0.85rem'
              }}>
                <div>
                  <span style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--brand-dark-grey)', textTransform: 'uppercase', display: 'block' }}>
                    REVIEWED BY
                  </span>
                  <div style={{ fontWeight: 700, color: 'var(--brand-black)', marginTop: '0.15rem' }}>
                    {selectedRejectedLeave.reviewedBy || selectedRejectedLeave.reviewerName || 'Department HOD'}
                  </div>
                </div>
                <div>
                  <span style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--brand-dark-grey)', textTransform: 'uppercase', display: 'block' }}>
                    REVIEW DATE
                  </span>
                  <div className="font-mono" style={{ fontWeight: 700, color: 'var(--brand-black)', marginTop: '0.15rem' }}>
                    {selectedRejectedLeave.reviewedAt || 'N/A'}
                  </div>
                </div>
              </div>

              {/* Original Application Context */}
              <div style={{ borderTop: '1px solid rgba(156, 163, 175, 0.2)', paddingTop: '1rem' }}>
                <span style={{ fontSize: '0.75rem', fontWeight: 800, color: 'var(--brand-dark-grey)', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block', marginBottom: '0.75rem' }}>
                  Original Application Summary
                </span>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem', marginBottom: '0.85rem', fontSize: '0.85rem' }}>
                  <div>
                    <span style={{ fontSize: '0.7rem', color: 'var(--brand-dark-grey)', textTransform: 'uppercase', fontWeight: 600 }}>Leave Type</span>
                    <div style={{ fontWeight: 600, color: 'var(--brand-black)', marginTop: '0.1rem' }}>{selectedRejectedLeave.leaveType}</div>
                  </div>
                  <div>
                    <span style={{ fontSize: '0.7rem', color: 'var(--brand-dark-grey)', textTransform: 'uppercase', fontWeight: 600 }}>Requested Dates</span>
                    <div className="font-mono" style={{ fontWeight: 600, color: 'var(--brand-black)', marginTop: '0.1rem' }}>
                      {selectedRejectedLeave.startDate} → {selectedRejectedLeave.endDate} ({selectedRejectedLeave.days} {selectedRejectedLeave.days === 1 ? 'day' : 'days'})
                    </div>
                  </div>
                </div>

                <div>
                  <span style={{ fontSize: '0.7rem', color: 'var(--brand-dark-grey)', textTransform: 'uppercase', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>
                    Student's Submitted Purpose / Reason
                  </span>
                  <div style={{ 
                    padding: '0.75rem 1rem', 
                    backgroundColor: '#F8FAFC', 
                    borderRadius: 'var(--border-radius)', 
                    border: '1px solid #E2E8F0', 
                    fontSize: '0.85rem', 
                    color: 'var(--brand-black)', 
                    lineHeight: 1.5,
                    whiteSpace: 'pre-wrap'
                  }}>
                    {selectedRejectedLeave.reason}
                  </div>
                </div>
              </div>
            </div>

            <div className="modal-footer" style={{ padding: '1rem 1.5rem', borderTop: '1px solid rgba(156, 163, 175, 0.2)', display: 'flex', justifyContent: 'flex-end', backgroundColor: 'var(--brand-light-grey)' }}>
              <button 
                type="button" 
                className="btn btn-secondary" 
                onClick={() => setSelectedRejectedLeave(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
};

export default LeaveRequestsPage;
