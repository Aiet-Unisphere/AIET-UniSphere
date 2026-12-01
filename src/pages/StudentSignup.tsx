import React, { useState } from 'react';
import {
  INSTITUTIONAL_EMAIL_ERROR,
  isValidInstitutionalEmail,
  isValidPersonName,
  isValidUSN,
  normalizeEmail,
  normalizeUSN,
  USN_DUPLICATE_ERROR,
  validatePassword,
} from '../shared/utils/validation';
import { Link, useNavigate } from 'react-router-dom';
import { AuthLayout } from '../components/AuthLayout';
import { FormField } from '../components/FormField';
import { PasswordField } from '../components/PasswordField';
import { PrimaryButton } from '../components/PrimaryButton';
import { FormMessage } from '../components/FormMessage';
import { useAuth } from '../app/context/AuthContext';

export const StudentSignup: React.FC = () => {
  const navigate = useNavigate();
  const { signUp } = useAuth();

  // Form states
  const [fullName, setFullName] = useState('');
  const [usn, setUsn] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Validation/feedback states
  const [errors, setErrors] = useState<{
    fullName?: string;
    usn?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
  }>({});
  const [status, setStatus] = useState<{ type: 'error' | 'success' | null; message: string | null }>({
    type: null,
    message: null,
  });
  const [isLoading, setIsLoading] = useState(false);

  const validateForm = () => {
    const tempErrors: typeof errors = {};
    let isValid = true;

    if (!isValidPersonName(fullName)) {
      tempErrors.fullName = "Please enter a valid name using letters only.";
      isValid = false;
    }

    if (!usn.trim()) {
      tempErrors.usn = "Please enter your Student ID / USN.";
      isValid = false;
    } else if (!isValidUSN(usn)) {
      tempErrors.usn = "USN must be 6-20 alphanumeric characters with no spaces or symbols.";
      isValid = false;
    }

    if (!email.trim()) {
      tempErrors.email = "Please enter your email address.";
      isValid = false;
    } else if (!isValidInstitutionalEmail(email)) {
      tempErrors.email = INSTITUTIONAL_EMAIL_ERROR;
      isValid = false;
    }

    const pwError = validatePassword(password, { name: fullName, usn });
    if (pwError) {
      tempErrors.password = pwError;
      isValid = false;
    }

    if (!confirmPassword) {
      tempErrors.confirmPassword = "Please confirm your password.";
      isValid = false;
    } else if (password !== confirmPassword) {
      tempErrors.confirmPassword = "Passwords do not match.";
      isValid = false;
    }

    setErrors(tempErrors);
    return isValid;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setStatus({ type: null, message: null });

    if (!validateForm()) {
      setStatus({ type: 'error', message: "Please resolve the errors highlighted below." });
      return;
    }

    setIsLoading(true);

    try {
      const normalizedUsn = normalizeUSN(usn);
      setUsn(normalizedUsn);
      await signUp({
        fullName: fullName.trim(),
        usn: normalizedUsn,
        email: normalizeEmail(email),
        password,
      });
      setStatus({ 
        type: 'success', 
        message: "Account created successfully! Please check your email to verify your account or sign in." 
      });
      
      setTimeout(() => {
        navigate('/login/student');
      }, 1500);
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : 'Signup failed. Please try again.';
      if (errorMessage === USN_DUPLICATE_ERROR) {
        setErrors((prev) => ({ ...prev, usn: errorMessage }));
      }
      setStatus({ type: 'error', message: errorMessage });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout 
      title="Create your account" 
      subtitle="Join the AIET-UniSphere Digital Campus" 
      theme="student"
    >
      <form onSubmit={handleSubmit} className="auth-form" noValidate>
        <FormMessage type={status.type} message={status.message} />

        <FormField
          label="Full Name"
          id="student-name"
          placeholder="e.g. John Doe"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          error={errors.fullName}
          disabled={isLoading}
          required
        />

        <FormField
          label="Student ID / USN"
          id="student-usn"
          placeholder="e.g. 1AB20CS001"
          value={usn}
          onChange={(e) => setUsn(e.target.value)}
          error={errors.usn}
          disabled={isLoading}
          required
        />

        <FormField
          label="Email Address"
          id="student-email"
          type="email"
          placeholder="e.g. johndoe@aiet.edu"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
          disabled={isLoading}
          required
        />

        <PasswordField
          label="Password"
          id="student-password"
          placeholder="••••••••"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          disabled={isLoading}
          required
        />

        <PasswordField
          label="Confirm Password"
          id="student-confirm-password"
          placeholder="••••••••"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          error={errors.confirmPassword}
          disabled={isLoading}
          required
        />

        <PrimaryButton 
          type="submit" 
          isLoading={isLoading}
          id="student-signup-btn"
          style={{ marginTop: '0.5rem' }}
        >
          Create Account
        </PrimaryButton>
      </form>

      <div style={{ textAlign: 'center', fontSize: '0.875rem', marginTop: '0.5rem', color: 'var(--brand-dark-grey)' }}>
        Already have an account?{' '}
        <Link to="/login/student" style={{ fontWeight: 600, color: 'var(--brand-orange)' }}>
          Sign in
        </Link>
      </div>
    </AuthLayout>
  );
};
