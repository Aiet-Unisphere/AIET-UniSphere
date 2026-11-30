import React, { useState, useEffect, useCallback } from 'react';
import { 
  FolderGit2, 
  GitBranch, 
  GitCommit, 
  GitPullRequest, 
  RefreshCw,
  AlertTriangle,
  FolderSync,
  CheckCircle2,
  X,
  Gauge,
  ExternalLink,
  Globe,
  Lock,
  Code
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { LoadingState } from '../components/LoadingState';
import { RepositoryCard } from '../components/RepositoryCard';
import { BranchList } from '../components/BranchList';
import { CommitList } from '../components/CommitList';
import { ChangeList } from '../components/ChangeList';
import { CommitDetailModal } from '../components/CommitDetailModal';
import type { 
  RepositoryInfo, 
  GitBranchItem, 
  GitCommitItem, 
  GitFileChange,
  GitHubRepositoryItem,
  GitHubConnection
} from '../data/repositories';
import { 
  getGitHubConnection,
  getRepositoryInfo, 
  getBranches, 
  getCommits, 
  getCommitDetails,
  getGitChanges, 
  addCommit, 
  switchBranch, 
  disconnectGitHub,
  getUserRepositories,
  saveSelectedRepository,
  getSelectedRepository,
  syncRepository,
  clearWorkspaceChanges,
  getRateLimitDiagnostics,
  initiateGitHubOAuth,
  getGitHubRedirectUri,
  getGitHubClientId,
  type RateLimitDiagnostics
} from '../services/githubService';
import { useAuth } from '../app/context/AuthContext';

type GitTab = 'overview' | 'branches' | 'commits' | 'changes';

export const GitGithubPage: React.FC = () => {
  const { user } = useAuth();

  const [connection, setConnection] = useState<GitHubConnection | null>(null);
  const [repo, setRepo] = useState<RepositoryInfo | null>(null);
  const [branches, setBranches] = useState<GitBranchItem[]>([]);
  const [commits, setCommits] = useState<GitCommitItem[]>([]);
  const [changes, setChanges] = useState<GitFileChange | null>(null);
  const [rateLimit, setRateLimit] = useState<RateLimitDiagnostics | null>(null);
  
  const [activeTab, setActiveTab] = useState<GitTab>('overview');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Modals & Conflict state
  const [selectedCommitDetail, setSelectedCommitDetail] = useState<GitCommitItem | null>(null);
  const [showRepoModal, setShowRepoModal] = useState(false);
  const [userRepos, setUserRepos] = useState<GitHubRepositoryItem[]>([]);
  const [conflictState, setConflictState] = useState<{ remoteMsg?: string } | null>(null);

  const fetchGitData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const conn = await getGitHubConnection();
      setConnection(conn);

      if (!conn) {
        setRepo(null);
        setBranches([]);
        setCommits([]);
        setChanges({ modified: [], added: [], deleted: [] });
        return;
      }

      if (conn.connectionStatus === 'EXPIRED') {
        setRepo(null);
        setBranches([]);
        setCommits([]);
        setChanges({ modified: [], added: [], deleted: [] });
        return;
      }

      // Check selected repository
      let selected = await getSelectedRepository();
      if (!selected) {
        const repos = await getUserRepositories();
        setUserRepos(repos);
        if (repos.length > 0) {
          selected = repos[0];
          await saveSelectedRepository(selected);
        } else {
          setRepo({
            id: 'no-repos',
            name: 'No Repositories Found',
            owner: conn.githubUsername,
            visibility: 'Public',
            defaultBranch: 'main',
            currentBranch: 'main',
            lastCommit: 'None',
            status: 'Connected',
            githubConnected: true,
            githubUsername: conn.githubUsername,
            starsCount: 0,
            forksCount: 0,
            cloneUrl: ''
          });
          setBranches([]);
          setCommits([]);
          setChanges({ modified: [], added: [], deleted: [] });
          return;
        }
      }

      if (selected) {
        const repoData = await getRepositoryInfo();
        setRepo(repoData);

        const [branchData, commitData, changeData, limitData] = await Promise.all([
          getBranches(),
          getCommits(),
          getGitChanges(),
          getRateLimitDiagnostics()
        ]);
        setBranches(branchData);
        setCommits(commitData);
        setChanges(changeData);
        setRateLimit(limitData);
      }
    } catch (err: any) {
      console.error('[GitGithubPage] Load error:', err);
      setError(err.message || "Unable to load Git repository data from GitHub.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchGitData();
  }, [fetchGitData]);

  // Connect GitHub Handler with Backend-Managed One-Time CSRF State
  const handleConnectGitHub = async () => {
    try {
      setError(null);
      const clientId = getGitHubClientId();
      const redirectUri = getGitHubRedirectUri();
      const { state, clientId: resolvedClientId, redirectUri: resolvedRedirectUri } = await initiateGitHubOAuth(redirectUri, clientId || undefined);
      const authUrl = `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(resolvedClientId)}&redirect_uri=${encodeURIComponent(resolvedRedirectUri)}&scope=read:user%20repo&state=${encodeURIComponent(state)}`;
      window.location.href = authUrl;
    } catch (e: any) {
      setError(e?.message || 'Unable to initiate GitHub authorization. Please try again.');
    }
  };

  const handleDisconnect = async () => {
    if (confirm("Disconnect GitHub account from UniSphere?")) {
      await disconnectGitHub();
      await fetchGitData();
    }
  };

  // Open repository picker
  const handleOpenRepoSelector = async () => {
    try {
      setIsLoading(true);
      const repos = await getUserRepositories();
      setUserRepos(repos);
      setShowRepoModal(true);
    } catch (e: any) {
      alert("Unable to fetch repository list from GitHub.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectRepository = async (repoItem: GitHubRepositoryItem) => {
    await saveSelectedRepository(repoItem);
    setShowRepoModal(false);
    setStatusMessage(`Switched active repository to ${repoItem.fullName}`);
    setTimeout(() => setStatusMessage(null), 3000);
    await fetchGitData();
  };

  const handleSelectBranch = async (branchName: string) => {
    try {
      setIsLoading(true);
      const updatedRepo = await switchBranch(branchName);
      setRepo(updatedRepo);
      const [branchData, commitData] = await Promise.all([
        getBranches(),
        getCommits()
      ]);
      setBranches(branchData);
      setCommits(commitData);
    } catch (e: any) {
      alert("Failed to switch branch: " + e.message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCommit = async (message: string) => {
    try {
      await addCommit(message);
      setStatusMessage("Changes committed successfully to GitHub!");
      setTimeout(() => setStatusMessage(null), 4000);
      await fetchGitData();
    } catch (err: any) {
      alert(`GitHub Commit Error: ${err.message}`);
    }
  };

  const handleFetchSync = async () => {
    setIsLoading(true);
    setError(null);
    setConflictState(null);
    try {
      const syncRes = await syncRepository();
      if (syncRes.conflict) {
        setConflictState({ remoteMsg: syncRes.remoteCommitMessage });
      } else {
        setStatusMessage("Repository fetched & synchronized with GitHub.");
        setTimeout(() => setStatusMessage(null), 3000);
      }
      await fetchGitData();
    } catch (err: any) {
      setError(err.message || "Fetch / Sync failed.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleInspectCommit = async (commitItem: GitCommitItem) => {
    try {
      const detailed = await getCommitDetails(commitItem.hash);
      setSelectedCommitDetail(detailed || commitItem);
    } catch (e) {
      setSelectedCommitDetail(commitItem);
    }
  };

  if (isLoading && !repo) {
    return (
      <AppShell>
        <LoadingState message="Connecting to GitHub repository API..." />
      </AppShell>
    );
  }

  return (
    <AppShell>
      {/* Header */}
      <div className="page-header-container">
        <div>
          <div className="breadcrumbs">
            <span>Development</span>
            <span className="breadcrumbs-separator">/</span>
            <span style={{ fontWeight: 600, color: 'var(--brand-black)' }}>Git / GitHub</span>
          </div>
          <h1 style={{ fontSize: '1.75rem', fontWeight: 700 }}>Git & GitHub Integration</h1>
          <p style={{ fontSize: '0.85rem', color: 'var(--brand-dark-grey)', marginTop: '0.125rem' }}>
            Version control, branches, commit history, file diffs, and live GitHub synchronization
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          {rateLimit && (
            <div className="font-mono" style={{ fontSize: '0.75rem', padding: '0.4rem 0.75rem', border: '1px solid var(--border-color)', borderRadius: '6px', backgroundColor: 'var(--bg-subtle)', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <Gauge size={14} className="text-orange-icon" />
              <span>Rate Limit: <strong>{rateLimit.remaining}</strong> / {rateLimit.limit}</span>
            </div>
          )}

          <button 
            className="btn btn-secondary"
            style={{ width: 'auto' }}
            onClick={handleFetchSync}
            disabled={!connection}
          >
            <RefreshCw size={15} />
            Fetch / Sync
          </button>
        </div>
      </div>

      {/* Status or Error Banner */}
      {statusMessage && (
        <div style={{ padding: '0.75rem 1rem', backgroundColor: '#F0FDF4', border: '1px solid #86EFAC', borderRadius: '8px', color: '#166534', marginBottom: '1rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <CheckCircle2 size={16} />
          {statusMessage}
        </div>
      )}

      {error && (
        <div style={{ padding: '0.75rem 1rem', backgroundColor: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: '8px', color: '#991B1B', marginBottom: '1rem', fontSize: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
          <div>
            <strong>Error:</strong> {error}
          </div>
          {(error.includes('401') || error.toLowerCase().includes('expired') || error.toLowerCase().includes('reconnect')) && (
            <button
              className="btn btn-primary"
              style={{ width: 'auto', fontSize: '0.75rem', padding: '0.3rem 0.75rem' }}
              onClick={handleConnectGitHub}
            >
              Reconnect GitHub
            </button>
          )}
        </div>
      )}

      {/* Remote Conflict Banner */}
      {conflictState && (
        <div style={{ padding: '1rem', backgroundColor: '#FFFBEB', border: '1px solid #FCD34D', borderRadius: '8px', marginBottom: '1.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#92400E', fontWeight: 700, marginBottom: '0.5rem' }}>
            <AlertTriangle size={18} />
            Remote changes detected on GitHub
          </div>
          <p style={{ fontSize: '0.85rem', color: '#B45309', marginBottom: '0.75rem' }}>
            The remote repository branch has updated commits. You have local uncommitted changes in your workspace.
          </p>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button className="btn btn-secondary" style={{ width: 'auto', fontSize: '0.8rem' }} onClick={() => setActiveTab('commits')}>
              View remote changes
            </button>
            <button className="btn btn-secondary" style={{ width: 'auto', fontSize: '0.8rem' }} onClick={() => setConflictState(null)}>
              Keep local changes
            </button>
            <button className="btn" style={{ width: 'auto', fontSize: '0.8rem', backgroundColor: '#DC2626', color: '#FFF' }} onClick={async () => {
              await clearWorkspaceChanges();
              setConflictState(null);
              await fetchGitData();
            }}>
              Reload from GitHub (Overwrite local)
            </button>
          </div>
        </div>
      )}

      {/* State 1: Not Connected */}
      {!connection && (
        <div className="card" style={{ padding: '2.5rem 2rem', textAlign: 'center', maxWidth: '640px', margin: '1.5rem auto' }}>
          <div style={{ display: 'inline-flex', padding: '0.9rem', borderRadius: '9999px', backgroundColor: '#F3F4F6', marginBottom: '1rem' }}>
            <FolderGit2 size={32} color="#1F2937" />
          </div>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 700, marginBottom: '0.75rem' }}>
            Git &amp; GitHub Integration
          </h2>
          <p style={{ color: '#4B5563', fontSize: '0.95rem', lineHeight: 1.6, marginBottom: '0.75rem' }}>
            Connect your personal GitHub account to access your repositories, branches, commit history and development activity.
          </p>
          <p style={{ color: '#6B7280', fontSize: '0.82rem', marginBottom: '1.5rem' }}>
            You will be redirected to GitHub to authorize access to your personal account.
          </p>
          <button
            className="btn btn-primary"
            style={{ width: 'auto', padding: '0.65rem 1.5rem', fontSize: '0.95rem' }}
            onClick={handleConnectGitHub}
          >
            Connect GitHub
          </button>
        </div>
      )}

      {/* State 3: Expired or Revoked Connection */}
      {connection && connection.connectionStatus === 'EXPIRED' && (
        <div className="card" style={{ padding: '2rem', border: '1px solid #FCA5A5', backgroundColor: '#FEF2F2', maxWidth: '640px', margin: '1.5rem auto', textAlign: 'center' }}>
          <div style={{ display: 'inline-flex', padding: '0.75rem', borderRadius: '9999px', backgroundColor: '#FEE2E2', marginBottom: '0.75rem' }}>
            <AlertTriangle size={28} color="#DC2626" />
          </div>
          <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: '#991B1B', marginBottom: '0.5rem' }}>
            GitHub Connection Expired
          </h3>
          <p style={{ color: '#7F1D1D', fontSize: '0.92rem', marginBottom: '1.25rem' }}>
            Your GitHub connection has expired or been revoked. Reconnect your account to continue.
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <button
              className="btn btn-primary"
              style={{ width: 'auto', padding: '0.6rem 1.4rem' }}
              onClick={handleConnectGitHub}
            >
              Reconnect GitHub
            </button>
            <button
              className="btn btn-secondary"
              style={{ width: 'auto', padding: '0.6rem 1.2rem' }}
              onClick={handleDisconnect}
            >
              Disconnect
            </button>
          </div>
        </div>
      )}

      {/* State 2: Connected — Repository Main Info Card & Tabs */}
      {connection && connection.connectionStatus !== 'EXPIRED' && (
        <>
          {repo && (
            <RepositoryCard 
              repository={repo}
              onToggleConnect={handleDisconnect}
              onChangeRepository={handleOpenRepoSelector}
            />
          )}

          {/* Tabs */}
          <div className="tab-filters-container" style={{ margin: '1.5rem 0' }}>
        <button
          className={`tab-filter-btn ${activeTab === 'overview' ? 'active' : ''}`}
          onClick={() => setActiveTab('overview')}
        >
          <FolderGit2 size={15} /> Overview
        </button>
        
        <button
          className={`tab-filter-btn ${activeTab === 'branches' ? 'active' : ''}`}
          onClick={() => setActiveTab('branches')}
        >
          <GitBranch size={15} /> Branches ({branches.length})
        </button>

        <button
          className={`tab-filter-btn ${activeTab === 'commits' ? 'active' : ''}`}
          onClick={() => setActiveTab('commits')}
        >
          <GitCommit size={15} /> Commits ({commits.length})
        </button>

        <button
          className={`tab-filter-btn ${activeTab === 'changes' ? 'active' : ''}`}
          onClick={() => setActiveTab('changes')}
        >
          <GitPullRequest size={15} /> Uncommitted Changes
        </button>
      </div>

      {/* Tab Contents */}
      {changes && (
        <>
          {activeTab === 'overview' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
              <ChangeList changes={changes} onCommit={handleCommit} />
              <CommitList commits={commits.slice(0, 3)} />
              <BranchList 
                branches={branches} 
                currentBranch={repo?.currentBranch || 'main'} 
                onSelectBranch={handleSelectBranch} 
              />
            </div>
          )}

          {activeTab === 'branches' && (
            <BranchList 
              branches={branches} 
              currentBranch={repo?.currentBranch || 'main'} 
              onSelectBranch={handleSelectBranch} 
            />
          )}

          {activeTab === 'commits' && (
            <div onClick={(e: any) => {
              const row = e.target.closest('.commit-row-card');
              if (row) {
                const commitHash = row.querySelector('.commit-hash-chip')?.textContent;
                const match = commits.find(c => c.shortHash === commitHash || c.hash === commitHash);
                if (match) handleInspectCommit(match);
              }
            }}>
              <CommitList commits={commits} />
            </div>
          )}

          {activeTab === 'changes' && (
            <ChangeList changes={changes} onCommit={handleCommit} />
          )}
        </>
      )}

      {/* Commit Details Modal */}
      <CommitDetailModal
        commit={selectedCommitDetail}
        onClose={() => setSelectedCommitDetail(null)}
      />

      {/* Repository Selection Modal */}
      {showRepoModal && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999, padding: '1rem' }}>
          <div className="dashboard-panel" style={{ width: '100%', maxWidth: '550px', padding: '1.5rem', maxHeight: '80vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>
              <h3 className="font-display" style={{ fontSize: '1.15rem', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <FolderSync size={18} /> Select GitHub Repository ({userRepos.length})
              </h3>
              <button className="ide-btn-icon" onClick={() => setShowRepoModal(false)}>
                <X size={18} />
              </button>
            </div>

            {userRepos.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '2rem 1rem' }}>
                <FolderGit2 size={36} style={{ color: 'var(--brand-dark-grey)', margin: '0 auto 0.75rem auto' }} />
                <p style={{ fontSize: '0.95rem', fontWeight: 600, color: 'var(--brand-black)', margin: '0 0 0.25rem 0' }}>
                  No repositories found
                </p>
                <p style={{ fontSize: '0.85rem', color: 'var(--brand-dark-grey)', margin: 0 }}>
                  No accessible repositories were found for your connected GitHub account. Create a repository on GitHub or grant repository permissions to UniSphere.
                </p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                {userRepos.map((r) => (
                  <div
                    key={r.id}
                    style={{
                      padding: '0.85rem 1rem',
                      border: '1px solid var(--border-color)',
                      borderRadius: '8px',
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      gap: '0.75rem',
                      backgroundColor: r.name === repo?.name ? 'var(--bg-subtle)' : '#FFF'
                    }}
                    onClick={() => handleSelectRepository(r)}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <h4 style={{ fontSize: '0.95rem', fontWeight: 700, margin: 0, color: 'var(--brand-black)' }}>
                          {r.fullName}
                        </h4>
                        <span className="badge badge-secondary" style={{ fontSize: '0.65rem', display: 'flex', alignItems: 'center', gap: '0.2rem' }}>
                          {r.visibility === 'Public' ? <Globe size={10} /> : <Lock size={10} />}
                          {r.visibility}
                        </span>
                        {r.language && (
                          <span className="badge badge-secondary" style={{ fontSize: '0.65rem', display: 'flex', alignItems: 'center', gap: '0.2rem' }}>
                            <Code size={10} />
                            {r.language}
                          </span>
                        )}
                        <a
                          href={r.htmlUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title="Open repository on GitHub"
                          style={{ color: 'var(--brand-orange)', display: 'inline-flex', alignItems: 'center', marginLeft: '0.25rem' }}
                        >
                          <ExternalLink size={13} />
                        </a>
                      </div>

                      {r.description && (
                        <p style={{ fontSize: '0.8rem', color: 'var(--brand-dark-grey)', margin: '0.35rem 0 0.25rem 0' }}>
                          {r.description}
                        </p>
                      )}

                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.75rem', color: 'var(--brand-dark-grey)', marginTop: '0.35rem', flexWrap: 'wrap' }}>
                        <span>Branch: <strong>{r.defaultBranch}</strong></span>
                        {r.updatedAt && (
                          <span>Updated: {new Date(r.updatedAt).toLocaleDateString()}</span>
                        )}
                      </div>
                    </div>

                    <button className="btn btn-secondary font-mono" style={{ width: 'auto', fontSize: '0.75rem', alignSelf: 'center', whiteSpace: 'nowrap' }}>
                      {r.name === repo?.name ? 'Active' : 'Select'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
        </>
      )}

    </AppShell>
  );
};

export default GitGithubPage;
