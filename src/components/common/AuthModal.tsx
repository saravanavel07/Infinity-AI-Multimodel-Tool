import React, { useState } from 'react';
import { X } from 'lucide-react';
import { InfinityLogo } from './InfinityLogo';
import { infinityApi } from '../../services/api';
import type { AuthStatus, AuthUser } from '../../types/infinity';

interface AuthModalProps {
  open: boolean;
  authStatus: AuthStatus | null;
  onClose: () => void;
  onAuthenticated: (user: AuthUser) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  authStatus,
  onClose,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'register' | 'claim'>(
    authStatus?.requiresFirstRunClaim ? 'claim' : 'login',
  );
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      let user: AuthUser;
      if (mode === 'claim') {
        user = await infinityApi.claimAdmin(email || 'admin@infinity.local', password);
      } else if (mode === 'register') {
        user = await infinityApi.register(name, email, password);
      } else {
        user = await infinityApi.login(email, password);
      }
      onAuthenticated(user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#080B12]/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-lg border border-[#25344A] bg-[#0B1930] p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <InfinityLogo size={36} />
            <div>
              <h2 className="text-base font-semibold text-[#F4F6FA]">INFINITY AI</h2>
              <p className="text-xs text-[#A6B2C5]">Intelligence Without Boundaries</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[#A6B2C5] transition-colors hover:bg-[#101A2B] hover:text-[#F4F6FA]"
            aria-label="Close sign in dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 flex items-center gap-1 rounded-md border border-[#25344A] bg-[#080B12] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              mode === 'login' ? 'bg-[#101A2B] text-[#F4F6FA]' : 'text-[#A6B2C5] hover:text-[#F4F6FA]'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              mode === 'register' ? 'bg-[#101A2B] text-[#F4F6FA]' : 'text-[#A6B2C5] hover:text-[#F4F6FA]'
            }`}
          >
            Create Account
          </button>
          {authStatus?.requiresFirstRunClaim && (
            <button
              type="button"
              onClick={() => {
                setMode('claim');
                setError(null);
              }}
              className={`flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'claim' ? 'bg-[#101A2B] text-[#F4F6FA]' : 'text-[#A6B2C5] hover:text-[#F4F6FA]'
              }`}
            >
              Claim Admin
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {mode === 'register' && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#A6B2C5]">Full Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Alex Morgan"
                className="w-full rounded-md border border-[#25344A] bg-[#080B12] px-3 py-2 text-sm text-[#F4F6FA] placeholder-[#A6B2C5]/50 focus:border-[#397BFF] focus:outline-none"
                required
              />
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#A6B2C5]">
              {mode === 'claim' ? 'Administrator Email' : 'Email Address'}
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={mode === 'claim' ? 'admin@infinity.local' : 'user@company.com'}
              className="w-full rounded-md border border-[#25344A] bg-[#080B12] px-3 py-2 text-sm text-[#F4F6FA] placeholder-[#A6B2C5]/50 focus:border-[#397BFF] focus:outline-none"
              required={mode !== 'login'}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#A6B2C5]">
              {mode === 'claim' ? 'Set Workspace Admin Passcode (min 8 chars)' : 'Password / Passcode'}
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              minLength={mode === 'login' ? 1 : 8}
              className="w-full rounded-md border border-[#25344A] bg-[#080B12] px-3 py-2 text-sm text-[#F4F6FA] placeholder-[#A6B2C5]/50 focus:border-[#397BFF] focus:outline-none"
              required
            />
          </div>

          {error && (
            <p className="rounded-md border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-md bg-[#397BFF] px-4 py-2 text-sm font-medium text-[#F4F6FA] transition-colors hover:bg-[#2F6CE5] disabled:opacity-60"
          >
            {loading
              ? 'Verifying...'
              : mode === 'claim'
                ? 'Claim Workspace Admin'
                : mode === 'register'
                  ? 'Create Workspace Account'
                  : 'Sign In to Workspace'}
          </button>
        </form>
      </div>
    </div>
  );
};
