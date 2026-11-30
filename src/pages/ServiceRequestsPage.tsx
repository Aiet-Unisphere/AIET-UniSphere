import React, { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Plus, ArrowLeft } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { LoadingState } from '../components/LoadingState';
import { ErrorState } from '../components/ErrorState';
import { EmptyState } from '../components/EmptyState';
import { RequestCard } from '../components/RequestCard';
import { RequestFormModal } from '../components/RequestFormModal';
import type { ServiceRequestItem, ServiceTypeItem, CreateServiceRequestPayload } from '../data/studentServices';
import {
  getServiceRequests,
  getAvailableServices,
  createServiceRequest,
  withdrawServiceRequest,
  hideWithdrawnServiceRequest,
} from '../services/studentService';

export const ServiceRequestsPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();

  const [requests, setRequests] = useState<ServiceRequestItem[]>([]);
  const [services, setServices] = useState<ServiceTypeItem[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [withdrawTarget, setWithdrawTarget] = useState<ServiceRequestItem | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [removeTarget, setRemoveTarget] = useState<ServiceRequestItem | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState(location.state?.requestSubmitted ? 'Your request was submitted and saved.' : '');

  useEffect(() => {
    const loadData = async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const [reqs, srvs] = await Promise.all([getServiceRequests(), getAvailableServices()]);
        setRequests(reqs);
        setServices(srvs);
      } catch (error) {
        setLoadError(error instanceof Error ? error.message : 'Unable to load service requests.');
      } finally {
        setIsLoading(false);
      }
    };
    loadData();
  }, []);

  const handleFormSubmit = async (payload: CreateServiceRequestPayload) => {
    const newReq = await createServiceRequest(payload);
    setRequests(prev => [newReq, ...prev]);
    setIsModalOpen(false);
    setSuccessMessage('Your request was submitted and saved.');
  };

  const filteredRequests = statusFilter === 'All' 
    ? requests 
    : requests.filter(r => r.status.toLowerCase() === statusFilter.toLowerCase());

  return (
    <AppShell>
      {/* Header */}
      <div className="page-header-container">
        <div>
          <div className="breadcrumbs">
            <span>Student Services</span>
            <span className="breadcrumbs-separator">/</span>
            <span style={{ fontWeight: 600, color: 'var(--brand-black)' }}>My Service Requests</span>
          </div>

          <h1 style={{ fontSize: '1.75rem', fontWeight: 700 }}>Track Submitted Requests</h1>
          <p style={{ fontSize: '0.85rem', color: 'var(--brand-dark-grey)', marginTop: '0.125rem' }}>
            Monitor real-time progress and administrative timelines for your applications and grievances.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button 
            className="btn btn-secondary" 
            onClick={() => navigate('/student/services')}
          >
            <ArrowLeft size={16} />
            <span>Service Catalog</span>
          </button>

          <button 
            className="btn btn-primary" 
            onClick={() => setIsModalOpen(true)}
          >
            <Plus size={16} />
            <span>New Request</span>
          </button>
        </div>
      </div>

      {/* Filter Selector */}
      <div className="filter-search-container" style={{ marginBottom: '1.25rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span className="font-mono text-dark-grey" style={{ fontSize: '0.85rem' }}>Filter by Status:</span>
          <select
            className="form-control filter-select font-sans"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="All">All Statuses</option>
            <option value="Pending">Pending</option>
            <option value="In Review">In Review</option>
            <option value="Withdrawn">Withdrawn</option>
            <option value="Resolved">Resolved</option>
            <option value="Rejected">Rejected</option>
            <option value="pending">Pending</option>
            <option value="in review">In Review</option>
            <option value="resolved">Resolved</option>
          </select>
        </div>
      </div>

      {successMessage && <div className="state-container" role="status">{successMessage}</div>}
      {isLoading ? (
        <LoadingState message="Fetching your submitted service requests..." />
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={() => {
          setIsLoading(true);
          Promise.all([getServiceRequests(), getAvailableServices()]).then(([reqs, srvs]) => {
            setRequests(reqs);
            setServices(srvs);
            setLoadError(null);
          }).catch((error: unknown) => setLoadError(error instanceof Error ? error.message : 'Unable to load service requests.')).finally(() => setIsLoading(false));
        }} />
      ) : filteredRequests.length === 0 ? (
        <EmptyState
          title="No Requests Found"
          message={requests.length === 0 ? 'You have not submitted a service request yet.' : 'No service requests match the selected status filter.'}
        />
      ) : (
        <div className="service-requests-list">
          {filteredRequests.map((req) => (
            <div key={req.id} style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <RequestCard request={req} />
              {(req.status === 'Pending' || req.status === 'In Review') && (
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ width: 'auto', fontSize: '0.8rem', padding: '0.4rem 0.85rem' }}
                    onClick={() => {
                      setActionError(null);
                      setWithdrawReason('');
                      setWithdrawTarget(req);
                    }}
                  >
                    Withdraw Application
                  </button>
                </div>
              )}
              {req.status === 'Withdrawn' && (
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ width: 'auto', fontSize: '0.8rem', padding: '0.4rem 0.85rem', color: 'var(--color-error)' }}
                    onClick={() => {
                      setActionError(null);
                      setRemoveTarget(req);
                    }}
                  >
                    Remove from My Requests
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* New Request Modal */}
      {isModalOpen && (
        <RequestFormModal
          service={null}
          services={services}
          onClose={() => setIsModalOpen(false)}
          onSubmitRequest={handleFormSubmit}
        />
      )}

      {/* Withdraw Confirmation Modal */}
      {withdrawTarget && (
        <div className="modal-backdrop" onClick={() => !actionLoading && setWithdrawTarget(null)}>
          <div className="modal-container" style={{ maxWidth: '460px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title font-display">Withdraw Application</h2>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <p style={{ fontSize: '0.9rem' }}>
                Are you sure you want to withdraw <strong>{withdrawTarget.subject}</strong>? This action cannot be undone.
              </p>
              <div className="form-group">
                <label className="form-label">Withdrawal Reason (Optional)</label>
                <textarea
                  className="form-input"
                  rows={3}
                  placeholder="Optional reason for withdrawing..."
                  value={withdrawReason}
                  onChange={(e) => setWithdrawReason(e.target.value)}
                  disabled={actionLoading}
                />
              </div>
              {actionError && <p style={{ color: 'var(--color-error)', fontSize: '0.85rem' }}>{actionError}</p>}
            </div>
            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setWithdrawTarget(null)} disabled={actionLoading}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={actionLoading}
                onClick={async () => {
                  if (actionLoading) return;
                  setActionLoading(true);
                  setActionError(null);
                  try {
                    const updated = await withdrawServiceRequest(withdrawTarget.id, withdrawReason);
                    setRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
                    setSuccessMessage('Application withdrawn successfully.');
                    setWithdrawTarget(null);
                  } catch (err: unknown) {
                    setActionError(err instanceof Error ? err.message : 'Failed to withdraw application.');
                  } finally {
                    setActionLoading(false);
                  }
                }}
              >
                {actionLoading ? 'Withdrawing...' : 'Confirm Withdraw'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Remove (Soft Delete) Confirmation Modal */}
      {removeTarget && (
        <div className="modal-backdrop" onClick={() => !actionLoading && setRemoveTarget(null)}>
          <div className="modal-container" style={{ maxWidth: '460px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title font-display">Remove from My Requests</h2>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <p style={{ fontSize: '0.9rem' }}>
                Remove <strong>{removeTarget.subject}</strong> from your personal request list? Institutional audit records are preserved.
              </p>
              {actionError && <p style={{ color: 'var(--color-error)', fontSize: '0.85rem' }}>{actionError}</p>}
            </div>
            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setRemoveTarget(null)} disabled={actionLoading}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={actionLoading}
                onClick={async () => {
                  if (actionLoading) return;
                  setActionLoading(true);
                  setActionError(null);
                  try {
                    await hideWithdrawnServiceRequest(removeTarget.id);
                    setRequests((prev) => prev.filter((r) => r.id !== removeTarget.id));
                    setSuccessMessage('Application removed from your list.');
                    setRemoveTarget(null);
                  } catch (err: unknown) {
                    setActionError(err instanceof Error ? err.message : 'Failed to remove application.');
                  } finally {
                    setActionLoading(false);
                  }
                }}
              >
                {actionLoading ? 'Removing...' : 'Confirm Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
};

export default ServiceRequestsPage;
