import React, { useEffect, useState } from 'react';
import {
  getPasswordChecklist,
  INSTITUTIONAL_EMAIL_ERROR,
  isValidInstitutionalEmail,
  isValidPersonName,
  normalizeEmail,
  normalizeUSN,
  USN_DUPLICATE_ERROR,
  validatePassword,
} from '../../shared/utils/validation';
import { validateIdentifierForUserMutation } from '../../shared/utils/userAccountHelpers';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Save, AlertCircle, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { AdminAppShell } from '../components/AdminAppShell';
import { createUser, updateUser, getUserById } from '../../services/userService';
import { getActiveDepartments } from '../../services/departmentService';
import type { AccountStatus, UserRole } from '../../shared/types/user';
import type { Department } from '../../types/database.types';

export const UserForm: React.FC = () => {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const isEditMode = Boolean(id);

  // Form Field States
  const [role, setRole] = useState<UserRole>('STUDENT');
  const [name, setName] = useState('');
  const [userId, setUserId] = useState('');
  const [email, setEmail] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [designation, setDesignation] = useState('');
  const [existingStatus, setExistingStatus] = useState<AccountStatus>('Active');

  // Dynamic Departments State
  const [departments, setDepartments] = useState<Department[]>([]);
  const [departmentsLoading, setDepartmentsLoading] = useState(true);

  // Password fields with visibility toggles
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Error & Submission State
  const [errors, setErrors] = useState<{ [key: string]: string }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(isEditMode);

  useEffect(() => {
    const fetchDepts = async () => {
      setDepartmentsLoading(true);
      const depts = await getActiveDepartments();
      setDepartments(depts);
      setDepartmentsLoading(false);
    };
    fetchDepts();

    if (isEditMode && id) {
      const loadUser = async () => {
        const u = await getUserById(id);
        if (u) {
          setRole(u.role === 'ADMIN' ? 'STUDENT' : u.role);
          setName(u.name);
          setUserId(u.userId || '');
          setEmail(u.email);
          setDepartmentId(u.departmentId || '');
          setDesignation(u.designation || '');
          setExistingStatus(u.status);
        }
        setLoading(false);
      };
      loadUser();
    }
  }, [id, isEditMode]);

  const validate = (): boolean => {
    const errs: { [key: string]: string } = {};

    if (!isValidPersonName(name)) {
      errs.name = 'Please enter a valid name using letters only.';
    }
    const idCheck = validateIdentifierForUserMutation({
      isEditMode,
      role,
      userId,
      accountStatus: isEditMode ? existingStatus : 'Active',
    });
    if (!idCheck.valid && idCheck.error) {
      errs.userId = idCheck.error;
    }

    if (!email.trim()) {
      errs.email = 'Email address is required.';
    } else if (!isValidInstitutionalEmail(email)) {
      errs.email = INSTITUTIONAL_EMAIL_ERROR;
    }

    if (!departmentId || !departments.some((d) => d.id === departmentId)) {
      errs.departmentId = 'Please select a valid department.';
    }

    if (!isEditMode) {
      const pwError = validatePassword(password, { name, usn: userId });
      if (pwError) errs.password = pwError;

      if (password !== confirmPassword) {
        errs.confirmPassword = 'Password and confirmation do not match.';
      }
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setServerError(null);
    setSuccessMessage(null);

    if (!validate()) return;

    const selectedDept = departments.find(d => d.id === departmentId);
    if (!selectedDept) {
      setErrors((prev) => ({ ...prev, departmentId: 'Please select a valid department.' }));
      return;
    }
    const deptName = selectedDept.name;

    setSubmitting(true);
    try {
      const trimmedName = name.trim();
      const trimmedUserId = userId.trim() ? normalizeUSN(userId) : '';
      const trimmedEmail = normalizeEmail(email);
      setUserId(trimmedUserId);

      if (isEditMode && id) {
        await updateUser(id, {
          role,
          name: trimmedName,
          userId: trimmedUserId,
          email: trimmedEmail,
          departmentId,
          departmentName: deptName,
          designation: (role === 'FACULTY' || role === 'HOD') ? (designation.trim() || undefined) : undefined,
          status: existingStatus
        });
        setSuccessMessage('User profile updated successfully.');
      } else {
        await createUser({
          role,
          name: trimmedName,
          userId: trimmedUserId,
          email: trimmedEmail,
          password,
          departmentId,
          departmentName: deptName,
          designation: (role === 'FACULTY' || role === 'HOD') ? (designation.trim() || undefined) : undefined,
          status: 'Active'
        });
        setSuccessMessage('User account created successfully.');
      }

      setTimeout(() => {
        navigate('/admin/users');
      }, 1200);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to provision user account.';
      if (msg === USN_DUPLICATE_ERROR) {
        setErrors((prev) => ({ ...prev, userId: msg }));
      }
      setServerError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <AdminAppShell>
        <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--brand-dark-grey)' }}>
          Loading Form...
        </div>
      </AdminAppShell>
    );
  }

  return (
    <AdminAppShell>
      {/* Header Banner */}
      <div style={{ marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
        <button onClick={() => navigate('/admin/users')} className="btn btn-secondary" style={{ padding: '0.4rem 0.6rem' }}>
          <ArrowLeft size={16} />
        </button>
        <div>
          <span className="badge badge-active font-mono" style={{ backgroundColor: 'var(--brand-black)', color: '#FFF' }}>
            {isEditMode ? 'EDIT USER ACCOUNT' : 'CREATE USER ACCOUNT'}
          </span>
          <h1 className="font-display" style={{ fontSize: '1.85rem', fontWeight: 800, color: 'var(--brand-black)', marginTop: '0.25rem', marginBottom: 0 }}>
            {isEditMode ? `Edit User: ${name}` : 'Provision New Application User'}
          </h1>
          <p style={{ fontSize: '0.9rem', color: 'var(--brand-dark-grey)', marginTop: '0.1rem' }}>
            {isEditMode ? 'Update user account identity details' : 'Provision authentication identity for Student, Faculty, or HOD'}
          </p>
        </div>
      </div>

      {/* Main Form Container */}
      <div className="dashboard-panel" style={{ maxWidth: '640px', margin: '0 auto' }}>
        {serverError && (
          <div style={{ padding: '0.75rem 1rem', backgroundColor: '#FEE2E2', border: '1px solid #FCA5A5', color: '#991B1B', borderRadius: 'var(--border-radius)', marginBottom: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.875rem' }}>
            <AlertCircle size={18} />
            <span>{serverError}</span>
          </div>
        )}

        {successMessage && (
          <div style={{ padding: '0.75rem 1rem', backgroundColor: '#D1FAE5', border: '1px solid #6EE7B7', color: '#065F46', borderRadius: 'var(--border-radius)', marginBottom: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.875rem' }}>
            <CheckCircle2 size={18} />
            <span>{successMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          
          {/* Role Selector Tabs (STUDENT, FACULTY, HOD ONLY) */}
          <div style={{ marginBottom: '1.5rem' }}>
            <label className="form-label font-sans" style={{ fontWeight: 700, marginBottom: '0.5rem', display: 'block' }}>
              SELECT APPLICATION ROLE *
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.5rem' }}>
              {(['STUDENT', 'FACULTY', 'HOD'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRole(r)}
                  className={`btn ${role === r ? 'btn-primary' : 'btn-secondary'}`}
                  style={{
                    padding: '0.65rem 0.5rem',
                    fontSize: '0.85rem',
                    fontWeight: 700,
                    justifyContent: 'center',
                    backgroundColor: role === r ? (r === 'HOD' ? '#4C1D95' : r === 'FACULTY' ? 'var(--brand-blue)' : 'var(--brand-orange)') : undefined
                  }}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          {/* Form Fields Stack */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', marginBottom: '1.5rem' }}>
            
            {/* Full Name */}
            <div>
              <label className="form-label font-sans" style={{ fontWeight: 600 }}>Full Name *</label>
              <input 
                type="text"
                placeholder="e.g. John Smith"
                className="form-input font-sans"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              {errors.name && <span style={{ color: 'var(--color-error)', fontSize: '0.75rem', marginTop: '0.2rem', display: 'block' }}>{errors.name}</span>}
            </div>

            {/* USN / Employee ID */}
            <div>
              <label className="form-label font-sans" style={{ fontWeight: 600 }}>
                {isEditMode && existingStatus !== 'Active'
                  ? (role === 'STUDENT' ? 'USN / Student ID (Optional for non-active account)' : 'Employee ID (Optional for non-active account)')
                  : (role === 'STUDENT' ? 'USN / Student ID *' : 'Employee ID *')}
              </label>
              <input 
                type="text"
                placeholder={role === 'STUDENT' ? 'e.g. 4AI21DS001' : 'e.g. EMP-DS-05'}
                className="form-input font-sans font-mono"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
              />
              {errors.userId && <span style={{ color: 'var(--color-error)', fontSize: '0.75rem', marginTop: '0.2rem', display: 'block' }}>{errors.userId}</span>}
              {isEditMode && (
                <span style={{ fontSize: '0.75rem', color: 'var(--brand-dark-grey)', marginTop: '0.25rem', display: 'block' }}>
                  Account status: <strong>{existingStatus}</strong> (preserved when saving changes).
                </span>
              )}
            </div>

            {/* Email Address */}
            <div>
              <label className="form-label font-sans" style={{ fontWeight: 600 }}>Email Address *</label>
              <input 
                type="email"
                placeholder="user@example.test"
                className="form-input font-sans"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              {errors.email && <span style={{ color: 'var(--color-error)', fontSize: '0.75rem', marginTop: '0.2rem', display: 'block' }}>{errors.email}</span>}
            </div>

            {/* Department Selection Dropdown */}
            <div>
              <label className="form-label font-sans" style={{ fontWeight: 600 }}>Department *</label>
              <select
                className="form-input font-sans"
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                disabled={departmentsLoading || departments.length === 0}
                style={{ backgroundColor: 'var(--brand-white)', cursor: 'pointer' }}
              >
                <option value="">
                  {departmentsLoading ? 'Loading departments...' : 'Select Department'}
                </option>
                {departments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name} {dept.code ? `(${dept.code})` : ''}
                  </option>
                ))}
              </select>
              {departments.length === 0 && !departmentsLoading && (
                <span style={{ color: 'var(--color-error)', fontSize: '0.75rem', marginTop: '0.2rem', display: 'block' }}>
                  No active departments available.
                </span>
              )}
              {errors.departmentId && <span style={{ color: 'var(--color-error)', fontSize: '0.75rem', marginTop: '0.2rem', display: 'block' }}>{errors.departmentId}</span>}
            </div>

            {/* Academic Designation (Faculty & HOD only) */}
            {(role === 'FACULTY' || role === 'HOD') && (
              <div>
                <label className="form-label font-sans" style={{ fontWeight: 600 }}>
                  Academic Designation (Optional)
                </label>
                <input 
                  type="text"
                  placeholder={role === 'HOD' ? 'e.g. Professor & HOD' : 'e.g. Assistant Professor, Associate Professor, Professor'}
                  className="form-input font-sans"
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                />
                <span style={{ fontSize: '0.75rem', color: 'var(--brand-dark-grey)', marginTop: '0.2rem', display: 'block' }}>
                  Official institutional title displayed on academic profile and documents.
                </span>
              </div>
            )}

            {/* Password Fields for New User Provisioning */}
            {!isEditMode && (
              <>
                <div>
                  <label className="form-label font-sans" style={{ fontWeight: 600 }}>Password *</label>
                  <div style={{ position: 'relative' }}>
                    <input 
                      type={showPassword ? 'text' : 'password'}
                      placeholder="••••••••"
                      className="form-input font-sans"
                      style={{ paddingRight: '2.5rem' }}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      style={{
                        position: 'absolute',
                        right: '0.75rem',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'none',
                        border: 'none',
                        color: 'var(--brand-dark-grey)',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center'
                      }}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  {errors.password && <span style={{ color: 'var(--color-error)', fontSize: '0.75rem', marginTop: '0.2rem', display: 'block' }}>{errors.password}</span>}
                  {(() => {
                    const checks = getPasswordChecklist(password, { name, usn: userId });
                    const items = [
                      { ok: checks.minLength, label: '12+ characters' },
                      { ok: checks.hasUppercase, label: 'Uppercase letter' },
                      { ok: checks.hasLowercase, label: 'Lowercase letter' },
                      { ok: checks.hasDigit, label: 'Number' },
                      { ok: checks.hasSpecial, label: 'Special character' },
                      { ok: checks.noIdentitySimilarity, label: 'No name/USN similarity' },
                    ];
                    return (
                      <div style={{ marginTop: '0.4rem', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.2rem 0.75rem', fontSize: '0.72rem' }}>
                        {items.map((item) => (
                          <span key={item.label} style={{ color: item.ok ? 'var(--color-success, #16a34a)' : 'var(--brand-dark-grey)' }}>
                            {item.ok ? '✓' : '○'} {item.label}
                          </span>
                        ))}
                      </div>
                    );
                  })()}
                </div>

                <div>
                  <label className="form-label font-sans" style={{ fontWeight: 600 }}>Confirm Password *</label>
                  <div style={{ position: 'relative' }}>
                    <input 
                      type={showConfirmPassword ? 'text' : 'password'}
                      placeholder="••••••••"
                      className="form-input font-sans"
                      style={{ paddingRight: '2.5rem' }}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      style={{
                        position: 'absolute',
                        right: '0.75rem',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'none',
                        border: 'none',
                        color: 'var(--brand-dark-grey)',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center'
                      }}
                      aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                    >
                      {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  {errors.confirmPassword && <span style={{ color: 'var(--color-error)', fontSize: '0.75rem', marginTop: '0.2rem', display: 'block' }}>{errors.confirmPassword}</span>}
                </div>
              </>
            )}

          </div>

          {/* Action Buttons */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', borderTop: '1px solid rgba(156, 163, 175, 0.2)', paddingTop: '1.25rem' }}>
            <button 
              type="button" 
              onClick={() => navigate('/admin/users')} 
              className="btn btn-secondary font-sans"
            >
              Cancel
            </button>
            <button 
              type="submit" 
              className="btn btn-primary font-sans"
              disabled={submitting}
            >
              <Save size={16} />
              <span>{submitting ? 'Processing...' : (isEditMode ? 'Save Changes' : 'Create User Account')}</span>
            </button>
          </div>

        </form>
      </div>
    </AdminAppShell>
  );
};

export default UserForm;

