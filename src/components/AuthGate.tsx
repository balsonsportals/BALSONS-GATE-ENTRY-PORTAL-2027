import React, { useEffect, useState } from 'react';
import { AlertCircle, KeyRound, ShieldCheck, UserCheck } from 'lucide-react';
import { api, setSessionToken } from '../lib/api.ts';
import type { AuthStatusResponse, AuthUser, UserRole } from '../types.ts';
import { BalsonsLogo } from './BalsonsLogo.tsx';

interface AuthGateProps {
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // First-run setup fields
  const [adminPasscode, setAdminPasscode] = useState('');
  const [supervisorPasscode, setSupervisorPasscode] = useState('');
  const [adminName, setAdminName] = useState('BALSONS Portal Admin');
  const [supervisorName, setSupervisorName] = useState('JTRWF Gate Supervisor');

  // Login fields
  const [role, setRole] = useState<UserRole>('GATE_SUPERVISOR');
  const [operatorName, setOperatorName] = useState('');
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let mounted = true;
    api
      .getAuthStatus()
      .then((res) => {
        if (mounted) {
          setStatus(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Unable to reach Gate Portal server.');
          setLoading(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  async function handleBootstrap(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.bootstrapCredentials({
        adminPasscode,
        supervisorPasscode,
        adminName,
        supervisorName,
      });
      setSessionToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.login({ role, passcode, operatorName: operatorName.trim() || undefined });
      setSessionToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-sky-50/70 via-slate-50 to-slate-100 flex flex-col justify-between p-4 sm:p-8">
      <div className="max-w-md w-full mx-auto my-auto bg-white border border-slate-200 rounded-2xl shadow-sm p-6 sm:p-8">
        <div className="flex items-center justify-between pb-6 border-b border-slate-100">
          <BalsonsLogo variant="light-bg" showSubtitle />
          <span className="text-xs font-mono text-[#008AA8] font-semibold">JTRWF</span>
        </div>

        {loading ? (
          <div className="py-12 text-center text-sm text-slate-500">Checking portal security configuration…</div>
        ) : status && !status.initialized ? (
          <form onSubmit={handleBootstrap} className="mt-6 space-y-4">
            <div>
              <h1 className="text-xl font-semibold text-slate-900">Initial Portal Credential Setup</h1>
              <p className="text-sm text-slate-600 mt-1">
                Configure access passcodes for the two authorized BALSONS JTRWF Gate roles before starting operations.
              </p>
            </div>

            {error && (
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Admin Display Name</label>
                <input
                  type="text"
                  required
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Admin Passcode (min 6 characters)</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={adminPasscode}
                  onChange={(e) => setAdminPasscode(e.target.value)}
                  placeholder="Set Admin passcode"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                />
              </div>
              <div className="pt-2 border-t border-slate-100">
                <label className="block text-xs font-medium text-slate-700 mb-1">Gate Supervisor Display Name</label>
                <input
                  type="text"
                  required
                  value={supervisorName}
                  onChange={(e) => setSupervisorName(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Gate Supervisor Passcode (min 6 characters)</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={supervisorPasscode}
                  onChange={(e) => setSupervisorPasscode(e.target.value)}
                  placeholder="Set Gate Supervisor passcode"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-lg bg-[#0B3B44] hover:bg-[#072930] text-white font-medium text-sm transition-colors disabled:opacity-60"
            >
              {submitting ? 'Saving Credentials…' : 'Save Credentials & Open Admin Portal'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="mt-6 space-y-5">
            <div>
              <h1 className="text-xl font-semibold text-slate-900">Gate Operations Sign In</h1>
              <p className="text-sm text-slate-600 mt-1">
                Select your assigned operational role. Fixed daily JTRWF Gate operation.
              </p>
            </div>

            {error && (
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-2">Role</label>
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => setRole('GATE_SUPERVISOR')}
                  className={`h-11 px-3 rounded-lg text-sm font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                    role === 'GATE_SUPERVISOR'
                      ? 'bg-[#0B3B44] text-white'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  <UserCheck className="w-4 h-4 shrink-0" />
                  <span>Gate Supervisor</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRole('ADMIN')}
                  className={`h-11 px-3 rounded-lg text-sm font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                    role === 'ADMIN'
                      ? 'bg-[#0B3B44] text-white'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Admin</span>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Operator Name (optional override)
              </label>
              <input
                type="text"
                value={operatorName}
                onChange={(e) => setOperatorName(e.target.value)}
                placeholder={role === 'ADMIN' ? 'BALSONS Portal Admin' : 'JTRWF Gate Supervisor'}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Passcode</label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter role passcode"
                  className="w-full h-11 pl-9 pr-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A8E8]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-lg bg-[#00A8E8] hover:bg-[#0284C7] text-white font-semibold text-sm transition-colors disabled:opacity-60"
            >
              {submitting ? 'Verifying…' : `Sign In as ${role === 'ADMIN' ? 'Admin' : 'Gate Supervisor'}`}
            </button>
          </form>
        )}
      </div>

      <footer className="text-center text-xs text-slate-500 mt-6">
        BALSONS JTRWF Internal Operations · Restricted Gate Access Portal
      </footer>
    </div>
  );
}
