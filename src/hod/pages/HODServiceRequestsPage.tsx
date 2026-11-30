import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardList, Search, Eye, X, CheckCircle2, AlertCircle } from 'lucide-react';
import { HODAppShell } from '../components/HODAppShell';
import { LoadingState } from '../../components/LoadingState';
import { ErrorState } from '../../components/ErrorState';
import { EmptyState } from '../../components/EmptyState';
import {
  getDepartmentServiceRequests,
  updateDepartmentServiceRequestStatus,
  SUPPORTED_STUDENT_SERVICES,
  type HODServiceRequestItem,
} from '../../services/studentService';

export const HODServiceRequestsPage: React.FC = () => {
  const [requests, setRequests] = useState<HODServiceRequestItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [serviceFilter, setServiceFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');

  const [selectedRequest, setSelectedRequest] = useState<HODServiceRequestItem | null>(null);
  const [adminNotes, setAdminNotes] = useState('');
  const [nextStatus, setNextStatus] = useState<'In Review' | 'Resolved' | 'Rejected'>('In Review');
  const [updating, setUpdating] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const loadRequests = async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const data = await getDepartmentServiceRequests();
      setRequests(data);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load department service requests.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadRequests();
  }, []);

  const counts = useMemo(() => {
    return {
      total: requests.length,
      pending: requests.filter((r) => r.status === 'Pending').length,
      inReview: requests.filter((r) => r.status === 'In Review').length,
      withdrawn: requests.filter((r) => r.status === 'Withdrawn').length,
      resolved: requests.filter((r) => r.status === 'Resolved').length,
      rejected: requests.filter((r) => r.status === 'Rejected').length,
    };
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((req) => {
      if (serviceFilter !== 'All' && req.requestType !== serviceFilter) return false;
      if (statusFilter !== 'All' && req.status !== statusFilter) return false;
      if (q) {
        const matchName = req.studentName.toLowerCase().includes(q);
        const matchUsn = req.studentUsn.toLowerCase().includes(q);
        const matchId = req.id.toLowerCase().includes(q);
        if (!matchName && !matchUsn && !matchId) return false;
      }
      return true;
    });
  }, [requests, searchQuery, serviceFilter, statusFilter]);

  const handleOpenDetail = (req: HODServiceRequestItem) => {
    setSelectedRequest(req);
    setAdminNotes(req.adminNotes || '');
    setNextStatus(req.status === 'Resolved' || req.status === 'Rejected' ? req.status : 'In Review');
  };

  const handleUpdateStatus = async () => {
    if (!selectedRequest || updating) return;
    setUpdating(true);
    try {
      await updateDepartmentServiceRequestStatus(selectedRequest.id, nextStatus, adminNotes);
      setToast({ type: 'success', message: `Request marked as ${nextStatus}.` });
      setSelectedRequest(null);
      await loadRequests();
    } catch (err: unknown) {
      setToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to update service request.',
      });
    } finally {
      setUpdating(false);
      setTimeout(() => setToast(null), 5000);
    }
  };

  const getStatusBadgeStyle = (status: string): React.CSSProperties => {
    switch (status) {
      case 'Pending':
        return { backgroundColor: '#FEF3C7', color: '#92400E' };
      case 'In Review':
        return { backgroundColor: '#DBEAFE', color: '#1E40AF' };
      case 'Withdrawn':
        return { backgroundColor: '#F3F4F6', color: '#4B5563' };
      case 'Resolved':
        return { backgroundColor: '#D1FAE5', color: '#065F46' };
      case 'Rejected':
        return { backgroundColor: '#FEE2E2', color: '#991B1B' };
      default:
        return { backgroundColor: '#F3F4F6', color: '#374151' };
    }
  };

  return (
    <HODAppShell>
      <div style={{ marginBottom: '1.5rem' }}>
        <span className="badge badge-active font-mono" style={{ marginBottom: '0.4rem', display: 'inline-block' }}>
          STUDENT SERVICES
        </span>
        <h1 className="font-display" style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0 }}>
          Department Service Requests
        </h1>
        <p style={{ color: 'var(--brand-dark-grey)', fontSize: '0.9rem', marginTop: '0.25rem' }}>
          Review and process department student applications for Grade Card Copy, Transcript Request, NOC Letter, and Lab Access Request.
        </p>
      </div>

      {toast && (
        <div
          role="alert"
          style={{
            padding: '0.75rem 1rem',
            marginBottom: '1rem',
            borderRadius: 'var(--border-radius)',
            backgroundColor: toast.type === 'success' ? '#D1FAE5' : '#FEE2E2',
            color: toast.type === 'success' ? '#065F46' : '#991B1B',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            fontSize: '0.9rem',
            fontWeight: 600,
          }}
        >
          {toast.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Summary Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: '0.85rem',
          marginBottom: '1.5rem',
        }}
      >
        {[
          { label: 'Total Requests', value: counts.total },
          { label: 'Pending', value: counts.pending },
          { label: 'In Review', value: counts.inReview },
          { label: 'Withdrawn', value: counts.withdrawn },
          { label: 'Resolved', value: counts.resolved },
          { label: 'Rejected', value: counts.rejected },
        ].map((card) => (
          <div
            key={card.label}
            className="card"
            style={{ padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}
          >
            <span className="font-mono" style={{ fontSize: '0.72rem', color: 'var(--brand-dark-grey)' }}>
              {card.label.toUpperCase()}
            </span>
            <span className="font-display" style={{ fontSize: '1.5rem', fontWeight: 700 }}>
              {card.value}
            </span>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div
        className="card"
        style={{
          padding: '1rem',
          marginBottom: '1.25rem',
          display: 'flex',
          flexWrap: 'wrap',
          gap: '0.75rem',
          alignItems: 'center',
        }}
      >
        <div style={{ position: 'relative', flex: '1 1 240px' }}>
          <Search
            size={16}
            style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }}
          />
          <input
            type="text"
            className="form-input"
            style={{ paddingLeft: '2.25rem' }}
            placeholder="Search by student name, USN, or request ID..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <select
          className="form-input"
          style={{ width: 'auto', minWidth: '180px' }}
          value={serviceFilter}
          onChange={(e) => setServiceFilter(e.target.value)}
        >
          <option value="All">All Services</option>
          {SUPPORTED_STUDENT_SERVICES.map((srv) => (
            <option key={srv} value={srv}>
              {srv}
            </option>
          ))}
        </select>

        <select
          className="form-input"
          style={{ width: 'auto', minWidth: '160px' }}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="All">All Statuses</option>
          <option value="Pending">Pending</option>
          <option value="In Review">In Review</option>
          <option value="Withdrawn">Withdrawn</option>
          <option value="Resolved">Resolved</option>
          <option value="Rejected">Rejected</option>
        </select>
      </div>

      {/* Table */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        {isLoading ? (
          <LoadingState message="Loading department service requests..." />
        ) : loadError ? (
          <ErrorState message={loadError} onRetry={loadRequests} />
        ) : filteredRequests.length === 0 ? (
          <EmptyState
            title="No Service Requests Found"
            message="No department student service requests match the current filters."
          />
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.875rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--brand-border)', backgroundColor: '#F8FAFC' }}>
                  <th style={{ padding: '0.85rem 1rem' }}>Student</th>
                  <th style={{ padding: '0.85rem 1rem' }}>USN</th>
                  <th style={{ padding: '0.85rem 1rem' }}>Service Type</th>
                  <th style={{ padding: '0.85rem 1rem' }}>Request ID</th>
                  <th style={{ padding: '0.85rem 1rem' }}>Submitted</th>
                  <th style={{ padding: '0.85rem 1rem' }}>Status</th>
                  <th style={{ padding: '0.85rem 1rem' }}>Last Updated</th>
                  <th style={{ padding: '0.85rem 1rem', textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredRequests.map((req) => (
                  <tr key={req.id} style={{ borderBottom: '1px solid var(--brand-border)' }}>
                    <td style={{ padding: '0.85rem 1rem', fontWeight: 600 }}>{req.studentName}</td>
                    <td style={{ padding: '0.85rem 1rem' }} className="font-mono">
                      {req.studentUsn}
                    </td>
                    <td style={{ padding: '0.85rem 1rem' }}>{req.requestType}</td>
                    <td style={{ padding: '0.85rem 1rem', fontSize: '0.78rem' }} className="font-mono">
                      {req.id.slice(0, 8)}...
                    </td>
                    <td style={{ padding: '0.85rem 1rem' }}>{req.submittedDate}</td>
                    <td style={{ padding: '0.85rem 1rem' }}>
                      <span
                        className="badge"
                        style={{
                          ...getStatusBadgeStyle(req.status),
                          fontSize: '0.75rem',
                          fontWeight: 600,
                          padding: '0.2rem 0.6rem',
                          borderRadius: '999px',
                        }}
                      >
                        {req.status}
                      </span>
                    </td>
                    <td style={{ padding: '0.85rem 1rem' }}>{req.lastUpdatedDate}</td>
                    <td style={{ padding: '0.85rem 1rem', textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ width: 'auto', padding: '0.35rem 0.75rem', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                        onClick={() => handleOpenDetail(req)}
                      >
                        <Eye size={14} /> View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Detail Modal */}
      {selectedRequest && (
        <div className="modal-backdrop" onClick={() => !updating && setSelectedRequest(null)}>
          <div
            className="modal-container"
            style={{ maxWidth: '600px', maxHeight: '90vh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span className="badge badge-active font-mono">{selectedRequest.requestType}</span>
                <h2 className="modal-title font-display" style={{ marginTop: '0.25rem' }}>
                  {selectedRequest.subject}
                </h2>
              </div>
              <button className="modal-close-btn" onClick={() => setSelectedRequest(null)} disabled={updating}>
                <X size={20} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', fontSize: '0.9rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <span className="font-mono" style={{ fontSize: '0.72rem', color: 'var(--brand-dark-grey)' }}>STUDENT</span>
                  <div style={{ fontWeight: 600 }}>{selectedRequest.studentName}</div>
                </div>
                <div>
                  <span className="font-mono" style={{ fontSize: '0.72rem', color: 'var(--brand-dark-grey)' }}>USN</span>
                  <div className="font-mono">{selectedRequest.studentUsn}</div>
                </div>
                <div>
                  <span className="font-mono" style={{ fontSize: '0.72rem', color: 'var(--brand-dark-grey)' }}>SUBMITTED</span>
                  <div>{selectedRequest.submittedDate}</div>
                </div>
                <div>
                  <span className="font-mono" style={{ fontSize: '0.72rem', color: 'var(--brand-dark-grey)' }}>STATUS</span>
                  <div>{selectedRequest.status}</div>
                </div>
              </div>

              <div>
                <span className="font-mono" style={{ fontSize: '0.72rem', color: 'var(--brand-dark-grey)' }}>DESCRIPTION</span>
                <p style={{ marginTop: '0.25rem', whiteSpace: 'pre-wrap' }}>{selectedRequest.description}</p>
              </div>

              {selectedRequest.status === 'Withdrawn' && (
                <div style={{ padding: '0.75rem', backgroundColor: '#F3F4F6', borderRadius: 'var(--border-radius)' }}>
                  <div style={{ fontWeight: 600, marginBottom: '0.25rem' }}>
                    <ClipboardList size={14} style={{ display: 'inline', marginRight: '0.35rem' }} />
                    Application Withdrawn by Student
                  </div>
                  {selectedRequest.withdrawnAt && (
                    <div style={{ fontSize: '0.82rem', color: 'var(--brand-dark-grey)' }}>
                      Withdrawn at: {new Date(selectedRequest.withdrawnAt).toLocaleString()}
                    </div>
                  )}
                  <div style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>
                    Reason: {selectedRequest.withdrawalReason || 'No reason provided.'}
                  </div>
                </div>
              )}

              {selectedRequest.status !== 'Withdrawn' && (
                <>
                  <div className="form-group">
                    <label className="form-label">Update Status</label>
                    <select
                      className="form-input"
                      value={nextStatus}
                      onChange={(e) => setNextStatus(e.target.value as 'In Review' | 'Resolved' | 'Rejected')}
                      disabled={updating}
                    >
                      <option value="In Review">In Review</option>
                      <option value="Resolved">Resolved</option>
                      <option value="Rejected">Rejected</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Administrative Notes</label>
                    <textarea
                      className="form-input"
                      rows={3}
                      value={adminNotes}
                      onChange={(e) => setAdminNotes(e.target.value)}
                      placeholder="Add remarks or processing notes..."
                      disabled={updating}
                    />
                  </div>
                </>
              )}
            </div>

            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setSelectedRequest(null)} disabled={updating}>
                Close
              </button>
              {selectedRequest.status !== 'Withdrawn' && (
                <button type="button" className="btn btn-primary" onClick={handleUpdateStatus} disabled={updating}>
                  {updating ? 'Saving...' : 'Save Update'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </HODAppShell>
  );
};

